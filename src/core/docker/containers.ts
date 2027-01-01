import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';

/** The parts of the Docker Engine API's answers wizmoni reads; Podman gives the same ones. */
export interface EnginePort {
  PrivatePort: number;
  PublicPort?: number;
  Type: string;
  IP?: string;
}

export interface EngineContainer {
  Id: string;
  Names: string[] | null;
  Image: string;
  ImageID?: string;
  State: string;
  Status: string;
  Created: number;
  Ports?: EnginePort[] | null;
  Labels?: Record<string, string> | null;
}

export interface EngineInspect {
  RestartCount?: number;
  State?: { Running?: boolean; StartedAt?: string | null; ExitCode?: number; OOMKilled?: boolean; Error?: string; Health?: { Status?: string } | null };
  HostConfig?: { NanoCpus?: number; CpuQuota?: number; CpuPeriod?: number; CpusetCpus?: string; Memory?: number; NetworkMode?: string; RestartPolicy?: { Name?: string } | null };
  NetworkSettings?: { Networks?: Record<string, { IPAddress?: string; GlobalIPv6Address?: string } | null> | null };
}

interface CpuReading {
  cpu_usage?: { total_usage?: number; percpu_usage?: number[] | null };
  system_cpu_usage?: number;
  online_cpus?: number;
}

export interface EngineStats {
  read?: string;
  cpu_stats?: CpuReading | null;
  precpu_stats?: CpuReading | null;
  memory_stats?: { usage?: number; limit?: number; stats?: Record<string, number> | null } | null;
}

export interface CpuSample {
  at: number;
  used: number;
  system: number | null;
}

const KEEPS_RUNNING = new Set(['always', 'unless-stopped']);
const ENDED_BY_SIGNAL = new Set([130, 137, 143]);
const NEVER = '0001-01-01T00:00:00Z';
const PERIOD_US = 100_000;

export const LABELS = {
  project: 'com.docker.compose.project',
  service: 'com.docker.compose.service',
  oneOff: 'com.docker.compose.oneoff',
  swarmService: 'com.docker.swarm.service.name',
  swarmTask: 'com.docker.swarm.task.name',
  stack: 'com.docker.stack.namespace',
} as const;

export function nameOf(container: Pick<EngineContainer, 'Id' | 'Names'>): string {
  return (container.Names?.[0] ?? '').replace(/^\//, '') || container.Id.slice(0, 12);
}

/** Published ports once each: an engine lists the same port for IPv4 and for IPv6. */
export function portsText(ports: readonly EnginePort[] | null | undefined): string {
  const shown = (ports ?? []).map((port) => `${port.PublicPort ? `${port.PublicPort}→` : ''}${port.PrivatePort}/${port.Type}`);
  return [...new Set(shown)].join(', ');
}

/** How many processors a set such as `0-3,7` names. */
export function processorsIn(set: string | undefined): number | null {
  const parts = (set ?? '').split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  let count = 0;
  for (const part of parts) {
    const [, from, to = from] = /^(\d+)(?:-(\d+))?$/.exec(part) ?? [];
    if (from === undefined || Number(to) < Number(from)) return null;
    count += Number(to) - Number(from) + 1;
  }
  return count;
}

/** The CPU and memory a container may use; null where nothing limits it. */
export function limitsOf(inspect: EngineInspect | null): { cores: number | null; memory: number | null } {
  const host = inspect?.HostConfig;
  const quota = host?.NanoCpus ? host.NanoCpus / 1e9 : host?.CpuQuota && host.CpuQuota > 0 ? host.CpuQuota / (host.CpuPeriod || PERIOD_US) : null;
  const pinned = processorsIn(host?.CpusetCpus);
  const cores = quota === null ? pinned : pinned === null ? quota : Math.min(quota, pinned);
  return { cores, memory: host?.Memory && host.Memory > 0 ? host.Memory : null };
}

export function hostCores(stats: EngineStats | null): number | null {
  const reading = stats?.cpu_stats;
  return reading?.online_cpus || reading?.cpu_usage?.percpu_usage?.length || null;
}

export function sampleOf(stats: EngineStats | null, now: number): CpuSample | null {
  const used = stats?.cpu_stats?.cpu_usage?.total_usage;
  if (typeof used !== 'number') return null;
  return { at: Date.parse(stats?.read ?? '') || now, used, system: stats?.cpu_stats?.system_cpu_usage ?? null };
}

/** Cores in use between two readings of the same container, by the engine's own clock where it gives one. */
export function coresBetween(before: CpuSample | null, now: CpuSample | null, processors: number | null): number | null {
  if (!before || !now || now.used < before.used) return null;
  if (before.system !== null && now.system !== null && now.system > before.system && processors) return ((now.used - before.used) / (now.system - before.system)) * processors;
  return now.at > before.at ? (now.used - before.used) / 1e6 / (now.at - before.at) : null;
}

export function earlierSample(stats: EngineStats | null): CpuSample | null {
  const reading = stats?.precpu_stats;
  const used = reading?.cpu_usage?.total_usage;
  return typeof used === 'number' && reading?.system_cpu_usage ? { at: 0, used, system: reading.system_cpu_usage } : null;
}

/** Memory in use without the page cache, which the kernel gives back when it is needed: what `docker stats` shows. */
export function memoryInUse(stats: EngineStats | null): number | null {
  const memory = stats?.memory_stats;
  if (typeof memory?.usage !== 'number') return null;
  const cache = memory.stats?.total_inactive_file ?? memory.stats?.inactive_file ?? 0;
  return cache < memory.usage ? memory.usage - cache : memory.usage;
}

/** The state of a container in words every platform shares, from its state, its health check and how it ended. */
export function stateOf(state: string, health: string | undefined, end: { exitCode: number | null; restart: string; oom?: boolean }): InstanceState {
  switch (state) {
    case 'running':
      return health === 'unhealthy' ? 'unhealthy' : health === 'starting' ? 'starting' : 'running';
    case 'restarting':
    case 'paused':
    case 'created':
      return state;
    case 'removing':
    case 'stopping':
      return 'stopping';
    case 'exited':
    case 'stopped':
    case 'dead':
      if (end.oom) return 'failed';
      if (end.exitCode) return ENDED_BY_SIGNAL.has(end.exitCode) ? 'stopped' : 'failed';
      return KEEPS_RUNNING.has(end.restart) ? 'stopped' : 'finished';
    default:
      return 'unknown';
  }
}

function endOf(container: EngineContainer, inspect: EngineInspect | null): { exitCode: number | null; restart: string; oom: boolean } {
  const told = /\((\d+)\)/.exec(container.Status)?.[1];
  return { exitCode: inspect?.State?.ExitCode ?? (told === undefined ? null : Number(told)), restart: inspect?.HostConfig?.RestartPolicy?.Name ?? '', oom: container.State !== 'running' && inspect?.State?.OOMKilled === true };
}

function addressOf(inspect: EngineInspect | null): string {
  if (inspect?.HostConfig?.NetworkMode === 'host') return 'host';
  return Object.values(inspect?.NetworkSettings?.Networks ?? {}).map((network) => network?.IPAddress || network?.GlobalIPv6Address || '').find(Boolean) ?? '';
}

export interface ContainerFacts {
  container: EngineContainer;
  inspect: EngineInspect | null;
  stats: EngineStats | null;
  cores: number | null;
}

/** One container as an instance: usage against its own limit, or against the whole host when it has none. */
export function instanceOf({ container, inspect, stats, cores }: ContainerFacts): PlatformInstance {
  const running = container.State === 'running';
  const end = endOf(container, inspect);
  const limits = limitsOf(inspect);
  const memory = running ? memoryInUse(stats) : null;
  const told = /\((healthy|unhealthy|health: starting)\)/.exec(container.Status)?.[1]?.replace('health: ', '');
  const started = inspect?.State?.StartedAt;
  return {
    ...EMPTY_INSTANCE,
    id: container.Id.slice(0, 12),
    name: nameOf(container),
    state: stateOf(container.State, inspect?.State?.Health?.Status ?? told, end),
    detail: (inspect?.State?.Error ?? '').slice(0, 300),
    startedAt: running && started && started !== NEVER ? Date.parse(started) || null : null,
    restarts: inspect?.RestartCount ?? null,
    exitCode: running || container.State === 'created' ? null : end.exitCode,
    oom: end.oom,
    cores: running ? cores : null,
    cpuLimit: limits.cores,
    cpuShare: running ? shareOf(cores, limits.cores ?? hostCores(stats)) : null,
    memory,
    memoryLimit: limits.memory,
    memoryShare: shareOf(memory, limits.memory ?? stats?.memory_stats?.limit ?? null),
    image: container.Image,
    address: addressOf(inspect),
    ports: portsText(container.Ports),
  };
}

export interface ContainerQuery {
  container: string;
  composeProject: string;
  composeService: string;
}

function slotOf(container: EngineContainer): string {
  const service = container.Labels?.[LABELS.swarmService] ?? '';
  if (!/^[\w.-]+$/.test(service)) return '';
  return (container.Labels?.[LABELS.swarmTask] ?? '').split('.').slice(0, -1).join('.') || service;
}

/** A Swarm keeps the containers of earlier tasks, and `docker compose run` leaves its own behind; neither belongs to the service now. */
export function currentOnes(containers: readonly EngineContainer[]): EngineContainer[] {
  const seen = new Set<string>();
  return [...containers]
    .sort((a, b) => b.Created - a.Created)
    .filter((container) => {
      if (/^true$/i.test(container.Labels?.[LABELS.oneOff] ?? '')) return false;
      const slot = slotOf(container);
      if (!slot) return true;
      const former = seen.has(slot) && container.State !== 'running';
      seen.add(slot);
      return !former;
    });
}

/** The containers a target means, from a list of all of them: by exact name or id, by Compose service, or by Swarm service. */
export function pickContainers(containers: readonly EngineContainer[], query: ContainerQuery): EngineContainer[] {
  const label = (container: EngineContainer, key: string) => container.Labels?.[key] ?? '';
  const ofSwarm = (service: string, stack: string) => containers.filter((container) => {
    const own = label(container, LABELS.swarmService);
    return own !== '' && (own === service || own === `${stack || label(container, LABELS.stack)}_${service}`) && (!stack || label(container, LABELS.stack) === stack);
  });
  const ofCompose = (service: string, project: string) => containers.filter((container) => label(container, LABELS.service) === service && (!project || label(container, LABELS.project) === project));
  if (query.composeService) {
    const found = ofCompose(query.composeService, query.composeProject);
    return currentOnes(found.length ? found : ofSwarm(query.composeService, query.composeProject));
  }
  const wanted = query.container.replace(/^\//, '');
  if (!wanted) return [];
  const named = containers.filter((container) => (container.Names ?? []).some((name) => name.replace(/^\//, '') === wanted) || (/^[a-f0-9]{12,64}$/.test(wanted) && container.Id.startsWith(wanted)));
  if (named.length) return named;
  const service = [...ofCompose(wanted, ''), ...ofSwarm(wanted, '')];
  const places = new Set(service.map((container) => label(container, LABELS.project) || label(container, LABELS.stack)));
  return places.size === 1 ? currentOnes(service) : [];
}

/** Names on the engine that look like the one that was not found, for a hint. */
export function namesLike(containers: readonly EngineContainer[], query: ContainerQuery, limit = 5): string[] {
  const wanted = (query.composeService || query.container).toLowerCase().replace(/^\//, '');
  const words = wanted.split(/[^a-z0-9]+/).filter((word) => word.length > 2);
  const scored = containers.flatMap((container) => {
    const name = nameOf(container);
    const service = container.Labels?.[LABELS.service] ?? '';
    const text = `${name} ${service}`.toLowerCase();
    const score = (text.includes(wanted) ? 10 : 0) + words.filter((word) => text.includes(word)).length;
    return score ? [{ name: query.composeService && service ? service : name, score }] : [];
  });
  return [...new Set(scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).map((item) => item.name))].slice(0, limit);
}
