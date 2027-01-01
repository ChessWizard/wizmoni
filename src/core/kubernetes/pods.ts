import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';
import { cpuCores, memoryBytes } from '../workers/quantity';

export interface ContainerStateLike {
  reason?: string;
  message?: string;
  startedAt?: string;
  exitCode?: number;
}

export interface ContainerStatusLike {
  name: string;
  ready?: boolean;
  restartCount?: number;
  image?: string;
  state?: Record<string, ContainerStateLike>;
  lastState?: Record<string, ContainerStateLike & { finishedAt?: string }>;
}

export interface PodLike {
  metadata: { name: string; uid?: string; creationTimestamp?: string; deletionTimestamp?: string; labels?: Record<string, string>; ownerReferences?: { kind: string; name: string }[] };
  spec?: { nodeName?: string; containers?: { name: string; image?: string; resources?: { limits?: Record<string, string>; requests?: Record<string, string> } }[] };
  status?: {
    phase?: string;
    podIP?: string;
    startTime?: string;
    reason?: string;
    message?: string;
    conditions?: { type: string; status: string; reason?: string; message?: string }[];
    containerStatuses?: ContainerStatusLike[];
  };
}

interface SelectorLike {
  matchLabels?: Record<string, string>;
  matchExpressions?: { key: string; operator: string; values?: string[] }[];
}

/** A workload's selector as the API takes it in `labelSelector`, expressions included. */
export function selectorText(selector: SelectorLike | undefined): string {
  const labels = Object.entries(selector?.matchLabels ?? {}).map(([key, value]) => `${key}=${value}`);
  const expressions = (selector?.matchExpressions ?? []).flatMap(({ key, operator, values = [] }) => {
    if (operator === 'In') return [`${key} in (${values.join(',')})`];
    if (operator === 'NotIn') return [`${key} notin (${values.join(',')})`];
    if (operator === 'Exists') return [key];
    return operator === 'DoesNotExist' ? [`!${key}`] : [];
  });
  return [...labels, ...expressions].join(',');
}

const STARTING_MS = 2 * 60_000;

function stateOf(pod: PodLike, status: ContainerStatusLike | undefined, now: number): { state: InstanceState; detail: string } {
  if (pod.metadata.deletionTimestamp) return { state: 'stopping', detail: '' };
  const phase = pod.status?.phase ?? '';
  const waiting = status?.state?.waiting;
  const ended = status?.state?.terminated;
  if (waiting?.reason === 'CrashLoopBackOff') return { state: 'restarting', detail: status?.lastState?.terminated?.reason ?? waiting.reason };
  if (phase === 'Succeeded') return { state: 'finished', detail: '' };
  if (phase === 'Failed') return { state: 'failed', detail: pod.status?.reason ?? ended?.reason ?? '' };
  if (phase === 'Pending' || waiting) {
    const blocked = pod.status?.conditions?.find((condition) => condition.type === 'PodScheduled' && condition.status === 'False');
    return { state: 'waiting', detail: blocked ? [blocked.reason, blocked.message].filter(Boolean).join(': ').slice(0, 300) : (waiting?.reason ?? '') };
  }
  if (ended) return { state: 'failed', detail: ended.reason ?? '' };
  if (phase === 'Unknown') return { state: 'unknown', detail: pod.status?.reason ?? '' };
  if (status?.ready === false) {
    const started = Date.parse(status.state?.running?.startedAt ?? pod.status?.startTime ?? '');
    return { state: now - started < STARTING_MS ? 'starting' : 'unhealthy', detail: '' };
  }
  return { state: 'running', detail: '' };
}

/** One pod as an instance, with the usage metrics-server gives and the limits of the container that is watched. */
export function podInstance(pod: PodLike, container: string, usage: { cpu?: string; memory?: string } | null, now: number): PlatformInstance {
  const statuses = pod.status?.containerStatuses ?? [];
  const status = (container ? statuses.find((item) => item.name === container) : undefined) ?? statuses[0];
  const spec = (container ? pod.spec?.containers?.find((item) => item.name === container) : undefined) ?? pod.spec?.containers?.[0];
  const cpuLimit = cpuCores(spec?.resources?.limits?.cpu);
  const memoryLimit = memoryBytes(spec?.resources?.limits?.memory);
  const cores = usage ? cpuCores(usage.cpu) : null;
  const memory = usage ? memoryBytes(usage.memory) : null;
  const last = status?.lastState?.terminated ?? status?.state?.terminated;
  const started = Date.parse(status?.state?.running?.startedAt ?? pod.status?.startTime ?? pod.metadata.creationTimestamp ?? '');
  const { state, detail } = stateOf(pod, status, now);
  return {
    ...EMPTY_INSTANCE,
    id: pod.metadata.uid ?? pod.metadata.name,
    name: pod.metadata.name,
    state,
    detail,
    startedAt: Number.isFinite(started) ? started : null,
    restarts: statuses.length ? statuses.reduce((sum, item) => sum + (item.restartCount ?? 0), 0) : null,
    exitCode: state === 'running' || state === 'starting' ? null : (last?.exitCode ?? null),
    oom: state !== 'running' && last?.reason === 'OOMKilled',
    cores,
    cpuLimit,
    cpuShare: shareOf(cores, cpuLimit ?? cpuCores(spec?.resources?.requests?.cpu)),
    memory,
    memoryLimit,
    memoryShare: shareOf(memory, memoryLimit ?? memoryBytes(spec?.resources?.requests?.memory)),
    image: status?.image ?? spec?.image ?? '',
    address: pod.status?.podIP ?? '',
    node: pod.spec?.nodeName ?? '',
  };
}
