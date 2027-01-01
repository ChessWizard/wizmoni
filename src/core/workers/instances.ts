export const INSTANCE_STATES = ['running', 'starting', 'unhealthy', 'restarting', 'waiting', 'paused', 'created', 'stopping', 'finished', 'stopped', 'failed', 'unknown'] as const;
export type InstanceState = (typeof INSTANCE_STATES)[number];

/** One running copy of a service, as the platform names it: a container, a pod, a task, a replica or a machine. */
export interface PlatformInstance {
  id: string;
  name: string;
  state: InstanceState;
  detail: string;
  startedAt: number | null;
  restarts: number | null;
  exitCode: number | null;
  oom: boolean;
  cores: number | null;
  cpuLimit: number | null;
  cpuShare: number | null;
  memory: number | null;
  memoryLimit: number | null;
  memoryShare: number | null;
  image: string;
  address: string;
  ports: string;
  node: string;
}

export const EMPTY_INSTANCE: Omit<PlatformInstance, 'id' | 'name' | 'state'> = {
  detail: '',
  startedAt: null,
  restarts: null,
  exitCode: null,
  oom: false,
  cores: null,
  cpuLimit: null,
  cpuShare: null,
  memory: null,
  memoryLimit: null,
  memoryShare: null,
  image: '',
  address: '',
  ports: '',
  node: '',
};

export const PLATFORM_NOTES = ['missing', 'created', 'stopped', 'finished', 'restarting', 'paused', 'partly', 'unhealthy', 'starting', 'waiting', 'zero'] as const;
export type PlatformNoteCode = (typeof PLATFORM_NOTES)[number];

/** Why a platform shows no instance, or fewer than it should; `detail` is a name or the platform's own words. */
export interface PlatformNote {
  code: PlatformNoteCode;
  detail: string;
}

export const INSTANCES_KEPT = 50;

const UP: ReadonlySet<InstanceState> = new Set(['running', 'starting', 'unhealthy']);
const GONE: ReadonlySet<InstanceState> = new Set(['stopped', 'failed', 'created', 'paused', 'restarting', 'waiting']);
const ORDER: Record<InstanceState, number> = { failed: 0, restarting: 1, stopped: 2, unhealthy: 3, waiting: 4, created: 5, paused: 6, starting: 7, stopping: 8, running: 9, unknown: 10, finished: 11 };

export function isUp(instance: Pick<PlatformInstance, 'state'>): boolean {
  return UP.has(instance.state);
}

export function shareOf(used: number | null, limit: number | null): number | null {
  return used === null || limit === null || limit <= 0 ? null : used / limit;
}

function meanOf(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) / known.length : null;
}

function wordsOf(instance: PlatformInstance): string {
  return instance.detail || (instance.exitCode === null ? '' : `exit ${instance.exitCode}`);
}

export function noteOf(instances: readonly PlatformInstance[]): PlatformNote | null {
  if (!instances.length) return { code: 'missing', detail: '' };
  const up = instances.filter(isUp);
  const down = instances.filter((instance) => GONE.has(instance.state));
  if (!up.length) {
    const [worst] = [...down].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
    if (!worst) return instances.every((instance) => instance.state === 'finished') ? { code: 'finished', detail: '' } : null;
    const code = worst.state === 'failed' ? 'stopped' : (worst.state as PlatformNoteCode);
    return { code, detail: wordsOf(worst) };
  }
  if (down.length) return { code: 'partly', detail: down.map((instance) => instance.name).slice(0, 5).join(', ') };
  const sick = up.filter((instance) => instance.state === 'unhealthy');
  if (sick.length) return { code: 'unhealthy', detail: sick.map((instance) => instance.name).slice(0, 5).join(', ') };
  return up.every((instance) => instance.state === 'starting') ? { code: 'starting', detail: '' } : null;
}

export interface InstanceSummary {
  instances: number;
  cpuUtilization: number | null;
  memoryUtilization: number | null;
  ready: boolean | null;
  restarts: number | null;
  instanceList: PlatformInstance[];
  note: PlatformNote | null;
}

/** The totals a page and the rules read, from the instances themselves: usage is the mean share of what each may use. */
export function summarizeInstances(instances: readonly PlatformInstance[]): InstanceSummary {
  const up = instances.filter(isUp);
  const note = noteOf(instances);
  const restarts = instances.map((instance) => instance.restarts).filter((value): value is number => value !== null);
  let ready: boolean | null = true;
  if (note?.code === 'finished' || note?.code === 'starting') ready = null;
  else if (note) ready = false;
  else if (!up.length) ready = null;
  return {
    instances: up.length,
    cpuUtilization: meanOf(up.map((instance) => instance.cpuShare)),
    memoryUtilization: meanOf(up.map((instance) => instance.memoryShare)),
    ready,
    restarts: restarts.length ? restarts.reduce((total, value) => total + value, 0) : null,
    instanceList: [...instances].sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.name.localeCompare(b.name, 'en', { numeric: true })).slice(0, INSTANCES_KEPT),
    note,
  };
}

const DOWN: ReadonlySet<PlatformNoteCode> = new Set(['missing', 'created', 'stopped', 'restarting', 'paused', 'waiting', 'unhealthy']);

/** The platform answered and nothing of the service runs, though it should: not one scaled to zero, nor a job that is done. */
export function nothingRuns(info: { reachable: boolean; instances: number | null; note?: PlatformNote | null } | null | undefined): boolean {
  return Boolean(info?.reachable && !info.instances && info.note && DOWN.has(info.note.code));
}

/** Something of the service runs, yet not all of it is well: a copy that keeps falling over, or a new version that does not come up. */
export function partlyRuns(info: { reachable: boolean; instances: number | null; ready: boolean | null; note?: PlatformNote | null } | null | undefined): boolean {
  return Boolean(info?.reachable && info.ready === false && !nothingRuns(info));
}

/** Why a service is not ready, as parameters of a finding's text. */
export function readinessReason(info: { revision: string | null; note?: PlatformNote | null }): { revision: string; detail: string } {
  if (!info.note) return { revision: info.revision ?? '—', detail: '' };
  return { revision: `msg:platform.why.${info.note.code}`, detail: info.note.detail && info.note.code !== 'missing' ? `: ${info.note.detail}` : '' };
}

/** Cores as a quantity string, the way Kubernetes and Cloud Run write them: `2`, `0.55`, `0.1`. */
export function coresText(cores: number | null): string | null {
  return cores === null || !(cores > 0) ? null : String(Number(cores.toFixed(3)));
}

const MIB = 1024 ** 2;

/** Bytes as a quantity string with a binary unit: `512Mi`, `2Gi`. */
export function memoryText(bytes: number | null): string | null {
  if (bytes === null || !(bytes > 0)) return null;
  const mib = Math.max(1, Math.round(bytes / MIB));
  return mib >= 1024 && mib % 1024 === 0 ? `${mib / 1024}Gi` : `${mib}Mi`;
}
