import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { PlatformNote } from '../workers/instances';
import { coresText } from '../workers/instances';

export interface LambdaConfiguration {
  FunctionName?: string;
  FunctionArn?: string;
  Runtime?: string;
  Role?: string;
  Handler?: string;
  Description?: string;
  Timeout?: number;
  MemorySize?: number;
  LastModified?: string;
  CodeSize?: number;
  CodeSha256?: string;
  Version?: string;
  RevisionId?: string;
  State?: string;
  StateReason?: string;
  StateReasonCode?: string;
  LastUpdateStatus?: string;
  LastUpdateStatusReason?: string;
  PackageType?: string;
  Architectures?: string[];
  Environment?: { Variables?: Record<string, string>; Error?: { Message?: string } };
  LoggingConfig?: { LogGroup?: string; LogFormat?: string };
  VpcConfig?: { VpcId?: string };
  [field: string]: unknown;
}

export interface LambdaFunction {
  Configuration?: LambdaConfiguration;
  Code?: { ImageUri?: string; ResolvedImageUri?: string };
  Concurrency?: { ReservedConcurrentExecutions?: number };
}

/** `orders:live` names the function and the alias or version it is read at. */
export function lambdaName(value: string): { name: string; qualifier: string | null } {
  const plain = value.startsWith('arn:') ? value.split(':').slice(6).join(':') : value;
  const [name, qualifier] = plain.split(':');
  return { name: name ?? '', qualifier: qualifier || null };
}

/** A function has one vCPU at 1,769 MB and its share grows with the memory. */
const MB_PER_VCPU = 1769;

export function lambdaCores(memoryMb: number | undefined): number | null {
  return memoryMb ? memoryMb / MB_PER_VCPU : null;
}

function lambdaNote(config: LambdaConfiguration): PlatformNote | null {
  if (config.State === 'Failed' || config.State === 'Deactivated') return { code: 'stopped', detail: config.StateReason ?? config.StateReasonCode ?? '' };
  if (config.LastUpdateStatus === 'Failed') return { code: 'partly', detail: config.LastUpdateStatusReason ?? '' };
  if (config.State === 'Pending') return { code: 'starting', detail: config.StateReason ?? '' };
  return null;
}

/** A function in the figures every platform is shown with: its instances are the runs that are going on at once. */
export function lambdaPlatform(input: { function: LambdaFunction; provisioned: number | null; concurrent: number | null; url: string | null }): PlatformInfo {
  const config = input.function.Configuration ?? {};
  const note = lambdaNote(config);
  return {
    ...EMPTY_PLATFORM,
    reachable: true,
    instances: input.concurrent,
    minInstances: input.provisioned ?? 0,
    maxInstances: input.function.Concurrency?.ReservedConcurrentExecutions ?? null,
    scalingMode: 'AUTOMATIC',
    ready: note ? (note.code === 'starting' ? null : false) : true,
    revision: config.Version && config.Version !== '$LATEST' ? config.Version : (config.CodeSha256 ?? '').slice(0, 12) || null,
    image: input.function.Code?.ImageUri ?? config.Runtime ?? null,
    cpuLimit: coresText(lambdaCores(config.MemorySize)),
    memoryLimit: config.MemorySize ? `${config.MemorySize}Mi` : null,
    concurrencyLimit: 1,
    url: input.url,
    note,
  };
}

const SETTINGS = ['FunctionName', 'Role', 'Handler', 'Description', 'Timeout', 'MemorySize', 'Runtime', 'DeadLetterConfig', 'KMSKeyArn', 'TracingConfig', 'FileSystemConfigs', 'EphemeralStorage', 'LoggingConfig'] as const;

/** The settings of a function the way `UpdateFunctionConfiguration` takes them, without what Lambda keeps for itself. */
export function lambdaSettings(configuration: LambdaConfiguration): Record<string, unknown> {
  const { Environment, VpcConfig, Layers, ImageConfigResponse, SnapStart } = configuration as LambdaConfiguration & {
    VpcConfig?: { SubnetIds?: string[]; SecurityGroupIds?: string[] };
    Layers?: { Arn?: string }[];
    ImageConfigResponse?: { ImageConfig?: object };
    SnapStart?: { ApplyOn?: string };
  };
  return {
    ...Object.fromEntries(SETTINGS.filter((name) => configuration[name] !== undefined && configuration[name] !== null).map((name) => [name, configuration[name]])),
    ...(Environment?.Variables ? { Environment: { Variables: Environment.Variables } } : {}),
    ...(VpcConfig?.SubnetIds?.length ? { VpcConfig: { SubnetIds: VpcConfig.SubnetIds, SecurityGroupIds: VpcConfig.SecurityGroupIds ?? [] } } : {}),
    ...(Layers?.length ? { Layers: Layers.flatMap((layer) => layer.Arn ?? []) } : {}),
    ...(ImageConfigResponse?.ImageConfig ? { ImageConfig: ImageConfigResponse.ImageConfig } : {}),
    ...(SnapStart?.ApplyOn && SnapStart.ApplyOn !== 'None' ? { SnapStart: { ApplyOn: SnapStart.ApplyOn } } : {}),
  };
}
