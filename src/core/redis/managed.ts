import type { MonitoringSeriesList } from '../metrics/monitoring-series';
import { maxNewest, newestByLabel, newestLabel, sumNewest } from '../metrics/monitoring-series';
import type { RedisPlatform } from '../resources/kinds';

/** What a managed service says about the instance: its plan, its state and what it is about to do to it. */
export interface ManagedRedis {
  provider: Exclude<RedisPlatform, 'self_managed'>;
  name: string;
  state: string | null;
  statusMessage: string | null;
  tier: string | null;
  memorySizeGb: number | null;
  version: string | null;
  host: string | null;
  port: number | null;
  replicaCount: number | null;
  readReplicas: boolean;
  authEnabled: boolean | null;
  transitEncryption: boolean | null;
  persistenceMode: string | null;
  policy: string | null;
  maintenance: { start: number; end: number | null; canReschedule: boolean | null } | null;
  /** The weekly time in which the provider may work on it, as the provider writes it. */
  window?: string | null;
  /** Whether another node takes over by itself when the main one fails. */
  failover?: boolean | null;
}

export function hasNoReplica(managed: Pick<ManagedRedis, 'tier' | 'failover' | 'replicaCount'>): boolean {
  return managed.tier === 'BASIC' || (managed.failover === false && !managed.replicaCount);
}

/** The provider's own measurements of the instance, for when wizmoni cannot read INFO itself. */
export interface ProviderRedisMetrics {
  at: number;
  memoryUsed: number | null;
  maxmemory: number | null;
  systemMemoryRatio: number | null;
  clients: number | null;
  blocked: number | null;
  opsRate: number | null;
  hitsRate: number | null;
  missesRate: number | null;
  evictedRate: number | null;
  expiredRate: number | null;
  rejectedRate: number | null;
  cpuPct: number | null;
  keys: number | null;
  keysWithTtl: number | null;
  uptimeSec: number | null;
  replicaLagSec: number | null;
  rdbOk: boolean | null;
  rdbMessage: string | null;
  rdbLastSuccessAgeSec: number | null;
  commands: { name: string; rate: number; usecPerCall: number | null }[];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function number(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

/** `REDIS_7_2` → `7.2`. */
export function memorystoreVersion(value: string | null): string | null {
  if (!value) return null;
  const match = /^REDIS_(\d+)(?:_(\d+))?/.exec(value);
  return match ? `${match[1]}.${match[2] ?? '0'}` : value;
}

/** A Memorystore for Redis instance as the Admin API (`redis.googleapis.com/v1`) returns it. */
export function memorystoreFrom(raw: unknown): ManagedRedis {
  const instance = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const schedule = (instance.maintenanceSchedule ?? null) as Record<string, unknown> | null;
  const persistence = (instance.persistenceConfig ?? {}) as Record<string, unknown>;
  const configs = (instance.redisConfigs ?? {}) as Record<string, unknown>;
  const start = schedule ? Date.parse(String(schedule.startTime ?? '')) : NaN;
  const end = schedule ? Date.parse(String(schedule.endTime ?? '')) : NaN;
  return {
    provider: 'gcp_memorystore',
    name: text(instance.name)?.split('/').pop() ?? '',
    state: text(instance.state),
    statusMessage: text(instance.statusMessage),
    tier: text(instance.tier),
    memorySizeGb: number(instance.memorySizeGb),
    version: memorystoreVersion(text(instance.redisVersion)),
    host: text(instance.host),
    port: number(instance.port),
    replicaCount: number(instance.replicaCount),
    readReplicas: instance.readReplicasMode === 'READ_REPLICAS_ENABLED',
    authEnabled: typeof instance.authEnabled === 'boolean' ? instance.authEnabled : null,
    transitEncryption: typeof instance.transitEncryptionMode === 'string' ? instance.transitEncryptionMode === 'SERVER_AUTHENTICATION' : null,
    persistenceMode: text(persistence.persistenceMode),
    policy: text(configs['maxmemory-policy']) ?? 'volatile-lru',
    maintenance: Number.isFinite(start) ? { start, end: Number.isFinite(end) ? end : null, canReschedule: typeof schedule?.canReschedule === 'boolean' ? schedule.canReschedule : null } : null,
  };
}

/** The Memorystore metrics this module asks Cloud Monitoring for, by short name. */
export const MEMORYSTORE_METRICS = {
  memoryUsed: { type: 'stats/memory/usage', aligner: 'ALIGN_MEAN' },
  maxmemory: { type: 'stats/memory/maxmemory', aligner: 'ALIGN_MEAN' },
  systemMemoryRatio: { type: 'stats/memory/system_memory_usage_ratio', aligner: 'ALIGN_MAX', reducer: 'REDUCE_MAX' },
  clients: { type: 'clients/connected', aligner: 'ALIGN_MEAN' },
  blocked: { type: 'clients/blocked', aligner: 'ALIGN_MEAN' },
  calls: { type: 'commands/calls', aligner: 'ALIGN_RATE', groupBy: 'cmd' },
  usecPerCall: { type: 'commands/usec_per_call', aligner: 'ALIGN_MEAN', groupBy: 'cmd' },
  hits: { type: 'stats/keyspace_hits', aligner: 'ALIGN_RATE' },
  misses: { type: 'stats/keyspace_misses', aligner: 'ALIGN_RATE' },
  evicted: { type: 'stats/evicted_keys', aligner: 'ALIGN_RATE' },
  expired: { type: 'stats/expired_keys', aligner: 'ALIGN_RATE' },
  rejected: { type: 'stats/reject_connections_count', aligner: 'ALIGN_RATE' },
  cpu: { type: 'stats/cpu_utilization_main_thread', aligner: 'ALIGN_RATE' },
  keys: { type: 'keyspace/keys', aligner: 'ALIGN_MEAN' },
  keysWithTtl: { type: 'keyspace/keys_with_expiration', aligner: 'ALIGN_MEAN' },
  uptime: { type: 'server/uptime', aligner: 'ALIGN_MAX', reducer: 'REDUCE_MAX' },
  replicaLag: { type: 'replication/master/slaves/lag', aligner: 'ALIGN_MAX', reducer: 'REDUCE_MAX' },
  rdbStatus: { type: 'rdb/snapshot/last_status', aligner: 'ALIGN_NEXT_OLDER', reducer: 'REDUCE_MAX', groupBy: 'message' },
  rdbAge: { type: 'rdb/snapshot/last_success_age', aligner: 'ALIGN_MAX', reducer: 'REDUCE_MAX' },
} as const satisfies Record<string, { type: string; aligner: string; reducer?: string; groupBy?: string }>;
export type MemorystoreMetric = keyof typeof MEMORYSTORE_METRICS;

/** What the primary node reported in the newest minute, read from the lists Cloud Monitoring returned. */
export function providerMetricsFrom(at: number, lists: Partial<Record<MemorystoreMetric, MonitoringSeriesList>>): ProviderRedisMetrics {
  const value = (name: MemorystoreMetric) => (lists[name] ? sumNewest(lists[name] as MonitoringSeriesList) : null);
  const calls = lists.calls ? newestByLabel(lists.calls, 'cmd') : {};
  const usec = lists.usecPerCall ? newestByLabel(lists.usecPerCall, 'cmd') : {};
  const commands = Object.entries(calls)
    .map(([name, rate]) => ({ name, rate, usecPerCall: usec[name] ?? null }))
    .sort((a, b) => b.rate - a.rate)
    .slice(0, 12);
  const rdbStatus = value('rdbStatus');
  const cpu = value('cpu');
  return {
    at,
    memoryUsed: value('memoryUsed'),
    maxmemory: value('maxmemory'),
    systemMemoryRatio: lists.systemMemoryRatio ? maxNewest(lists.systemMemoryRatio) : null,
    clients: value('clients'),
    blocked: value('blocked'),
    opsRate: Object.keys(calls).length ? Object.values(calls).reduce((total, rate) => total + rate, 0) : null,
    hitsRate: value('hits'),
    missesRate: value('misses'),
    evictedRate: value('evicted'),
    expiredRate: value('expired'),
    rejectedRate: value('rejected'),
    cpuPct: cpu === null ? null : cpu * 100,
    keys: value('keys'),
    keysWithTtl: value('keysWithTtl'),
    uptimeSec: lists.uptime ? maxNewest(lists.uptime) : null,
    replicaLagSec: lists.replicaLag ? maxNewest(lists.replicaLag) : null,
    rdbOk: rdbStatus === null ? null : rdbStatus === 0,
    rdbMessage: lists.rdbStatus ? newestLabel(lists.rdbStatus, 'message') : null,
    rdbLastSuccessAgeSec: lists.rdbAge ? maxNewest(lists.rdbAge) : null,
    commands,
  };
}

export const NO_REDIS_METRICS: Omit<ProviderRedisMetrics, 'at'> = {
  memoryUsed: null,
  maxmemory: null,
  systemMemoryRatio: null,
  clients: null,
  blocked: null,
  opsRate: null,
  hitsRate: null,
  missesRate: null,
  evictedRate: null,
  expiredRate: null,
  rejectedRate: null,
  cpuPct: null,
  keys: null,
  keysWithTtl: null,
  uptimeSec: null,
  replicaLagSec: null,
  rdbOk: null,
  rdbMessage: null,
  rdbLastSuccessAgeSec: null,
  commands: [],
};
