import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { InstanceState, PlatformInstance, PlatformNote } from '../workers/instances';
import { coresText, EMPTY_INSTANCE, memoryText, summarizeInstances } from '../workers/instances';
import { arnName } from './places';

export interface EcsPair {
  name?: string;
  value?: string;
}

export interface EcsSecret {
  name: string;
  valueFrom: string;
}

export interface EcsContainerDefinition {
  name?: string;
  image?: string;
  cpu?: number;
  memory?: number;
  memoryReservation?: number;
  essential?: boolean;
  portMappings?: { containerPort?: number; hostPort?: number; protocol?: string }[];
  environment?: EcsPair[];
  secrets?: EcsSecret[];
  command?: string[];
  entryPoint?: string[];
  healthCheck?: { command?: string[] };
  logConfiguration?: { logDriver?: string; options?: Record<string, string> };
  privileged?: boolean;
  readonlyRootFilesystem?: boolean;
  user?: string;
  [field: string]: unknown;
}

export interface EcsTaskDefinition {
  taskDefinitionArn?: string;
  family?: string;
  revision?: number;
  status?: string;
  cpu?: string;
  memory?: string;
  networkMode?: string;
  containerDefinitions?: EcsContainerDefinition[];
  taskRoleArn?: string;
  executionRoleArn?: string;
  registeredAt?: number;
  registeredBy?: string;
  [field: string]: unknown;
}

export interface EcsNetwork {
  awsvpcConfiguration?: { subnets?: string[]; securityGroups?: string[]; assignPublicIp?: string };
}

export interface EcsDeployment {
  id?: string;
  status?: string;
  taskDefinition?: string;
  desiredCount?: number;
  pendingCount?: number;
  runningCount?: number;
  failedTasks?: number;
  createdAt?: number;
  updatedAt?: number;
  rolloutState?: string;
  rolloutStateReason?: string;
}

export interface EcsService {
  serviceArn?: string;
  serviceName?: string;
  clusterArn?: string;
  status?: string;
  desiredCount?: number;
  runningCount?: number;
  pendingCount?: number;
  launchType?: string;
  capacityProviderStrategy?: { capacityProvider?: string; weight?: number; base?: number }[];
  platformVersion?: string;
  taskDefinition?: string;
  loadBalancers?: { targetGroupArn?: string; containerName?: string; containerPort?: number }[];
  deployments?: EcsDeployment[];
  events?: { createdAt?: number; message?: string }[];
  networkConfiguration?: EcsNetwork;
  deploymentController?: { type?: string };
  createdAt?: number;
}

export interface EcsTask {
  taskArn?: string;
  taskDefinitionArn?: string;
  group?: string;
  lastStatus?: string;
  desiredStatus?: string;
  healthStatus?: string;
  cpu?: string;
  memory?: string;
  availabilityZone?: string;
  launchType?: string;
  capacityProviderName?: string;
  createdAt?: number;
  startedAt?: number;
  stoppedAt?: number;
  startedBy?: string;
  stopCode?: string;
  stoppedReason?: string;
  attachments?: { type?: string; details?: EcsPair[] }[];
  containers?: {
    name?: string;
    image?: string;
    lastStatus?: string;
    exitCode?: number;
    reason?: string;
    healthStatus?: string;
    networkBindings?: { containerPort?: number; hostPort?: number }[];
    networkInterfaces?: { privateIpv4Address?: string }[];
  }[];
}

const MIB = 1024 ** 2;
export const millis = (seconds: number | null | undefined): number | null => (typeof seconds === 'number' && Number.isFinite(seconds) ? Math.round(seconds * 1000) : null);

/** The container a task is about: an essential one, first the one that takes requests; side cars come after it. */
export function mainContainer(definition: EcsTaskDefinition | null): EcsContainerDefinition | null {
  const list = definition?.containerDefinitions ?? [];
  const essential = list.filter((item) => item.essential !== false);
  return essential.find((item) => item.portMappings?.length) ?? essential[0] ?? list[0] ?? null;
}

const units = (value: string | undefined): number | null => {
  const parsed = Number(value);
  return value && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const total = (values: (number | undefined)[]): number | null => {
  const known = values.filter((value): value is number => typeof value === 'number' && value > 0);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
};

/** What one task may use: the size of the task, or what its containers ask for where the task itself has none. */
export function ecsLimits(definition: EcsTaskDefinition | null): { cores: number | null; memory: number | null } {
  const containers = definition?.containerDefinitions ?? [];
  const cpu = units(definition?.cpu) ?? total(containers.map((item) => item.cpu));
  const memory = units(definition?.memory) ?? total(containers.map((item) => item.memory ?? item.memoryReservation));
  return { cores: cpu === null ? null : cpu / 1024, memory: memory === null ? null : memory * MIB };
}

const FARGATE: readonly (readonly [cpu: number, from: number, to: number, step: number])[] = [
  [256, 512, 2_048, 512],
  [512, 1_024, 4_096, 1_024],
  [1_024, 2_048, 8_192, 1_024],
  [2_048, 4_096, 16_384, 1_024],
  [4_096, 8_192, 30_720, 1_024],
  [8_192, 16_384, 61_440, 4_096],
  [16_384, 32_768, 122_880, 8_192],
];

/** The smallest size Fargate offers that is not below what is asked for; null where it offers none that big. */
export function fargateSize(cores: number, bytes: number): { cpu: number; memory: number } | null {
  const cpu = Math.ceil(cores * 1024 - 1e-6);
  const memory = Math.ceil(bytes / MIB);
  for (const [size, from, to, step] of FARGATE) {
    if (size < cpu || memory > to) continue;
    if (memory <= from) return { cpu: size, memory: from };
    const next = Math.ceil(memory / step) * step;
    return { cpu: size, memory: size === 256 && next === 1_536 ? 2_048 : next };
  }
  return null;
}

const REGISTERED = ['family', 'taskRoleArn', 'executionRoleArn', 'networkMode', 'containerDefinitions', 'volumes', 'placementConstraints', 'requiresCompatibilities', 'cpu', 'memory', 'pidMode', 'ipcMode', 'proxyConfiguration', 'inferenceAccelerators', 'ephemeralStorage', 'runtimePlatform', 'enableFaultInjection', 'trustedExecutionConfiguration'] as const;

/** A task definition as it can be registered again: what AWS adds to one is left out. */
export function registrable(definition: EcsTaskDefinition, tags?: { key?: string; value?: string }[]): EcsTaskDefinition {
  const kept = REGISTERED.filter((field) => definition[field] !== undefined && definition[field] !== null).map((field) => [field, structuredClone(definition[field])]);
  return { ...(Object.fromEntries(kept) as EcsTaskDefinition), ...(tags?.length ? { tags } : {}) };
}

export function onFargate(definition: EcsTaskDefinition, service?: Pick<EcsService, 'launchType' | 'capacityProviderStrategy'>): boolean {
  if (service?.launchType) return service.launchType === 'FARGATE';
  if (service?.capacityProviderStrategy?.length) return service.capacityProviderStrategy.some((item) => item.capacityProvider?.startsWith('FARGATE'));
  return (definition.requiresCompatibilities as string[] | undefined)?.includes('FARGATE') === true;
}

/** The same task with another size; a container that had all of the task, or more than it has now, follows it. */
export function resizedDefinition(definition: EcsTaskDefinition, size: { cores: number; memory: number }, fargate: boolean): EcsTaskDefinition {
  const fitting = fargate ? fargateSize(size.cores, size.memory) : { cpu: Math.round(size.cores * 1024), memory: Math.round(size.memory / MIB) };
  if (!fitting) throw new Error('Fargate has no task size that big: the largest has 16 vCPUs and 120 GB of memory.');
  const out = registrable(definition);
  const before = { cpu: units(definition.cpu), memory: units(definition.memory) };
  const main = mainContainer(out);
  const taskSized = fargate || before.cpu !== null || before.memory !== null;
  if (taskSized) {
    out.cpu = String(fitting.cpu);
    out.memory = String(fitting.memory);
  }
  for (const container of out.containerDefinitions ?? []) {
    if (!taskSized) {
      if (container !== main) continue;
      container.cpu = fitting.cpu;
      container.memory = fitting.memory;
      if ((container.memoryReservation ?? 0) > fitting.memory) container.memoryReservation = fitting.memory;
      continue;
    }
    if (container.cpu && (container.cpu === before.cpu || container.cpu > fitting.cpu)) container.cpu = fitting.cpu;
    if (container.memory && (container.memory === before.memory || container.memory > fitting.memory)) container.memory = fitting.memory;
    if (container.memoryReservation && (container.memoryReservation === before.memory || container.memoryReservation > fitting.memory)) container.memoryReservation = fitting.memory;
  }
  return out;
}

const STARTING = new Set(['PROVISIONING', 'PENDING', 'ACTIVATING']);
const ENDING = new Set(['DEACTIVATING', 'STOPPING', 'DEPROVISIONING']);
const ASKED = new Set(['UserInitiated', 'ServiceSchedulerInitiated']);

function stateOf(task: EcsTask, exitCode: number | null, job: boolean): InstanceState {
  const status = task.lastStatus ?? '';
  if (status === 'RUNNING') return task.healthStatus === 'UNHEALTHY' ? 'unhealthy' : 'running';
  if (STARTING.has(status)) return 'starting';
  if (ENDING.has(status)) return 'stopping';
  if (status !== 'STOPPED' && status !== 'DELETED') return 'unknown';
  if (exitCode === 0) return job ? 'finished' : 'stopped';
  return ASKED.has(task.stopCode ?? '') && !exitCode ? 'stopped' : 'failed';
}

function addressOf(task: EcsTask): string {
  const attached = task.attachments?.flatMap((item) => item.details ?? []).find((item) => item.name === 'privateIPv4Address')?.value;
  return attached ?? task.containers?.flatMap((item) => item.networkInterfaces ?? []).find((item) => item.privateIpv4Address)?.privateIpv4Address ?? '';
}

export interface TaskUsage {
  cpu: number | null;
  memory: number | null;
}

export function ecsInstance(task: EcsTask, limits: { cores: number | null; memory: number | null }, options: { main?: string; job?: boolean; usage?: TaskUsage } = {}): PlatformInstance {
  const containers = task.containers ?? [];
  const main = containers.find((item) => item.name === options.main) ?? containers[0];
  const failed = containers.find((item) => (item.exitCode ?? 0) !== 0 || item.reason);
  const exitCode = main?.exitCode ?? failed?.exitCode ?? null;
  const cores = units(task.cpu);
  const memory = units(task.memory);
  const cpuLimit = cores === null ? limits.cores : cores / 1024;
  const memoryLimit = memory === null ? limits.memory : memory * MIB;
  const cpuShare = options.usage?.cpu ?? null;
  const memoryShare = options.usage?.memory ?? null;
  const reasons = [failed?.reason, task.stoppedReason].filter(Boolean) as string[];
  const id = arnName(task.taskArn);
  return {
    ...EMPTY_INSTANCE,
    id,
    name: id.slice(0, 12) || (task.group ?? ''),
    state: stateOf(task, exitCode, options.job === true),
    detail: [...new Set(reasons)].join(' — '),
    startedAt: millis(task.startedAt ?? task.createdAt),
    exitCode,
    oom: /OutOfMemory/i.test(reasons.join(' ')),
    cores: cpuShare === null || cpuLimit === null ? null : cpuShare * cpuLimit,
    cpuLimit,
    cpuShare,
    memory: memoryShare === null || memoryLimit === null ? null : memoryShare * memoryLimit,
    memoryLimit,
    memoryShare,
    image: main?.image ?? '',
    address: addressOf(task),
    ports: containers.flatMap((item) => item.networkBindings ?? []).map((item) => (item.hostPort && item.hostPort !== item.containerPort ? `${item.hostPort}→${item.containerPort}` : String(item.containerPort ?? ''))).filter(Boolean).join(', '),
    node: [task.capacityProviderName ?? task.launchType, task.availabilityZone].filter(Boolean).join(' · '),
  };
}

export function ecsRevision(arn: string | undefined): string | null {
  return arnName(arn) || null;
}

export interface EcsReading {
  service: EcsService;
  tasks: EcsTask[];
  definition: EcsTaskDefinition | null;
  scaling: { min: number | null; max: number | null } | null;
  usage: TaskUsage | null;
  perTask?: Map<string, TaskUsage>;
  url: string | null;
}

function ecsNote(service: EcsService, fallback: PlatformNote | null, primary: EcsDeployment | undefined): PlatformNote | null {
  const wanted = service.desiredCount ?? 0;
  const running = service.runningCount ?? 0;
  if (wanted === 0) return { code: 'zero', detail: '' };
  if (primary?.rolloutState === 'FAILED') return { code: running ? 'partly' : 'stopped', detail: primary.rolloutStateReason ?? '' };
  if (running >= wanted) return fallback?.code === 'unhealthy' ? fallback : null;
  if (running > 0) return { code: 'partly', detail: `${running}/${wanted}` };
  if (fallback && fallback.code !== 'missing') return fallback;
  return { code: 'waiting', detail: service.events?.[0]?.message ?? '' };
}

/** A service of ECS in the figures every platform is shown with. */
export function ecsPlatform({ service, tasks, definition, scaling, usage, perTask, url }: EcsReading): PlatformInfo {
  const main = mainContainer(definition);
  const limits = ecsLimits(definition);
  const list = tasks.map((task) => ecsInstance(task, limits, { main: main?.name, usage: perTask?.get(arnName(task.taskArn)) }));
  const summary = summarizeInstances(list);
  const primary = service.deployments?.find((item) => item.status === 'PRIMARY');
  const note = ecsNote(service, summary.note, primary);
  const running = service.runningCount ?? summary.instances;
  const wanted = service.desiredCount ?? null;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    reachable: true,
    instances: running,
    minInstances: scaling?.min ?? wanted,
    maxInstances: scaling?.max ?? wanted,
    manualInstances: wanted,
    scalingMode: scaling ? 'AUTOMATIC' : 'MANUAL',
    cpuUtilization: usage?.cpu ?? summary.cpuUtilization,
    memoryUtilization: usage?.memory ?? summary.memoryUtilization,
    ready: note?.code === 'zero' ? null : note ? note.code === 'starting' ? null : false : true,
    restarts: null,
    revision: ecsRevision(service.taskDefinition),
    image: main?.image ?? null,
    cpuLimit: coresText(limits.cores),
    memoryLimit: memoryText(limits.memory),
    url,
    note,
  };
}

/** Percent from CloudWatch as a share. */
export function shareFromPct(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value / 100 : null;
}
