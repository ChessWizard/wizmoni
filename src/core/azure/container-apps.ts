import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { InstanceState, PlatformInstance, PlatformNote } from '../workers/instances';
import { coresText, EMPTY_INSTANCE, memoryText, shareOf, summarizeInstances } from '../workers/instances';
import { memoryBytes } from '../workers/quantity';

export interface AppContainer {
  name?: string;
  image?: string;
  command?: string[];
  args?: string[];
  env?: { name: string; value?: string; secretRef?: string }[];
  resources?: { cpu?: number; memory?: string };
  probes?: unknown[];
  [field: string]: unknown;
}

export interface AppTemplate {
  revisionSuffix?: string | null;
  containers?: AppContainer[];
  initContainers?: AppContainer[];
  scale?: { minReplicas?: number | null; maxReplicas?: number | null; rules?: unknown[]; [field: string]: unknown };
  [field: string]: unknown;
}

export interface TrafficWeight {
  revisionName?: string;
  weight?: number;
  latestRevision?: boolean;
  label?: string;
}

export interface ContainerApp {
  id?: string;
  name?: string;
  location?: string;
  properties?: {
    provisioningState?: string;
    runningStatus?: string;
    environmentId?: string;
    managedEnvironmentId?: string;
    workloadProfileName?: string | null;
    latestRevisionName?: string;
    latestReadyRevisionName?: string;
    configuration?: {
      activeRevisionsMode?: string;
      secrets?: { name?: string; keyVaultUrl?: string; identity?: string }[];
      ingress?: { fqdn?: string; external?: boolean; targetPort?: number; allowInsecure?: boolean; traffic?: TrafficWeight[]; ipSecurityRestrictions?: { name?: string; description?: string; ipAddressRange?: string; action?: string }[] } | null;
      [field: string]: unknown;
    };
    template?: AppTemplate;
  };
}

export interface AppRevision {
  name?: string;
  properties?: {
    createdTime?: string;
    lastActiveTime?: string;
    fqdn?: string;
    active?: boolean;
    replicas?: number;
    trafficWeight?: number;
    provisioningError?: string;
    provisioningState?: string;
    healthState?: string;
    runningState?: string;
    template?: AppTemplate;
  };
}

export interface AppReplica {
  name?: string;
  properties?: {
    createdTime?: string;
    runningState?: string;
    runningStateDetails?: string;
    containers?: { name?: string; ready?: boolean; started?: boolean; restartCount?: number; runningState?: string; runningStateDetails?: string }[];
  };
}

export interface ReplicaUsage {
  cores: number | null;
  memory: number | null;
}

const LEAST_REPLICAS = 0;
const MOST_REPLICAS = 10;

export function appLimits(template: AppTemplate | undefined): { cores: number | null; memory: number | null } {
  const containers = template?.containers ?? [];
  const sum = (values: (number | null)[]): number | null => (values.length && values.every((value) => value !== null) ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null);
  return { cores: sum(containers.map((item) => item.resources?.cpu ?? null)), memory: sum(containers.map((item) => memoryBytes(item.resources?.memory))) };
}

function replicaState(replica: AppReplica): { state: InstanceState; detail: string } {
  const containers = replica.properties?.containers ?? [];
  const waiting = containers.find((item) => item.runningState && item.runningState !== 'Running');
  const words = waiting?.runningStateDetails || replica.properties?.runningStateDetails || '';
  if (/CrashLoop|BackOff/i.test(words)) return { state: /ImagePull|ErrImage/i.test(words) ? 'waiting' : 'restarting', detail: words };
  if (waiting?.runningState === 'Terminated') return { state: 'failed', detail: words };
  if (waiting) return { state: 'waiting', detail: words };
  if (replica.properties?.runningState === 'NotRunning') return { state: 'waiting', detail: words };
  if (containers.some((item) => item.started === false)) return { state: 'starting', detail: words };
  if (containers.some((item) => item.ready === false)) return { state: 'unhealthy', detail: words };
  return { state: containers.length || replica.properties?.runningState === 'Running' ? 'running' : 'unknown', detail: words };
}

export function appInstance(replica: AppReplica, template: AppTemplate | undefined, usage: ReplicaUsage | undefined, revision: string): PlatformInstance {
  const limits = appLimits(template);
  const created = Date.parse(replica.properties?.createdTime ?? '');
  const { state, detail } = replicaState(replica);
  return {
    ...EMPTY_INSTANCE,
    id: replica.name ?? '',
    name: (replica.name ?? '').replace(`${revision}-`, '') || revision,
    state,
    detail,
    startedAt: Number.isFinite(created) ? created : null,
    restarts: (replica.properties?.containers ?? []).reduce((total, item) => total + (item.restartCount ?? 0), 0),
    cores: usage?.cores ?? null,
    cpuLimit: limits.cores,
    cpuShare: shareOf(usage?.cores ?? null, limits.cores),
    memory: usage?.memory ?? null,
    memoryLimit: limits.memory,
    memoryShare: shareOf(usage?.memory ?? null, limits.memory),
    image: template?.containers?.[0]?.image ?? '',
    node: revision,
  };
}

function appNote(app: ContainerApp, fallback: PlatformNote | null, running: number): PlatformNote | null {
  const properties = app.properties ?? {};
  if (properties.runningStatus === 'Stopped' || properties.runningStatus === 'Suspended') return { code: 'stopped', detail: properties.runningStatus };
  if (!running && (properties.template?.scale?.minReplicas ?? LEAST_REPLICAS) === 0 && (!fallback || fallback.code === 'missing')) return { code: 'zero', detail: '' };
  if (properties.latestRevisionName && properties.latestReadyRevisionName !== properties.latestRevisionName && (!fallback || fallback.code === 'missing')) return { code: running ? 'partly' : 'starting', detail: properties.latestRevisionName };
  if (properties.provisioningState === 'Failed' && !fallback) return { code: 'partly', detail: 'provisioning failed' };
  return fallback;
}

/** A container app in the figures every platform is shown with. */
export function containerAppPlatform(input: { app: ContainerApp; replicas: { revision: string; template: AppTemplate | undefined; list: AppReplica[] }[]; usage: Map<string, ReplicaUsage> }): PlatformInfo {
  const { app } = input;
  const template = app.properties?.template;
  const list = input.replicas.flatMap(({ revision, template: own, list: replicas }) => replicas.map((replica) => appInstance(replica, own ?? template, input.usage.get(replica.name ?? ''), revision)));
  const summary = summarizeInstances(list);
  const note = appNote(app, summary.note, summary.instances);
  const limits = appLimits(template);
  const fqdn = app.properties?.configuration?.ingress?.fqdn;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    reachable: true,
    minInstances: template?.scale?.minReplicas ?? LEAST_REPLICAS,
    maxInstances: template?.scale?.maxReplicas ?? MOST_REPLICAS,
    scalingMode: 'AUTOMATIC',
    ready: note === null ? true : note.code === 'zero' || note.code === 'starting' ? null : false,
    revision: app.properties?.latestReadyRevisionName ?? null,
    image: template?.containers?.[0]?.image ?? null,
    cpuLimit: coresText(limits.cores),
    memoryLimit: memoryText(limits.memory),
    url: fqdn ? `https://${fqdn}` : null,
    note,
  };
}

const STEP_CORES = 0.25;
const MOST_CORES = 4;
const GIB = 1024 ** 3;

/** On the consumption plan memory is twice the processor: a quarter of a core comes with half a GiB, four with eight. */
export function consumptionSize(cores: number, bytes: number): { cpu: number; memory: string } | null {
  const steps = Math.max(1, Math.ceil(Math.max(cores, bytes / GIB / 2) / STEP_CORES - 1e-9));
  const cpu = steps * STEP_CORES;
  return cpu > MOST_CORES ? null : { cpu, memory: `${cpu * 2}Gi` };
}

export function onConsumption(app: ContainerApp): boolean {
  const profile = app.properties?.workloadProfileName;
  return !profile || profile === 'Consumption';
}

export interface AppJob {
  name?: string;
  properties?: {
    provisioningState?: string;
    environmentId?: string;
    workloadProfileName?: string;
    configuration?: {
      triggerType?: string;
      replicaTimeout?: number;
      replicaRetryLimit?: number;
      manualTriggerConfig?: { parallelism?: number; replicaCompletionCount?: number };
      scheduleTriggerConfig?: { cronExpression?: string; parallelism?: number; replicaCompletionCount?: number };
      eventTriggerConfig?: { parallelism?: number; replicaCompletionCount?: number };
      secrets?: { name?: string; keyVaultUrl?: string; identity?: string }[];
    };
    template?: AppTemplate;
  };
}

export interface AppJobExecution {
  name?: string;
  properties?: { status?: string; startTime?: string; endTime?: string; template?: AppTemplate };
}
