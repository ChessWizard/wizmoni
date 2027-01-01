import type { Percentiles } from '../metrics/percentiles';
import type { RedisPlatform } from '../resources/kinds';
import type { InfoSections } from './info';
import { anyField, infoNumber, pairs } from './info';
import type { ManagedRedis, ProviderRedisMetrics } from './managed';
import type { PlatformInfo } from '../workers/derive';

/** What one collection read from a Redis server. */
export interface RedisSnapshot {
  at: number;
  address: string;
  /** Round trip of a PING from wizmoni, in milliseconds. */
  latencyMs: number;
  info: InfoSections;
  slowlogLen: number | null;
  /**
   * Commands wizmoni itself sends per reading (AUTH, PING, INFO, SLOWLOG LEN), and the one
   * connection it opens: Redis counts them like any client's, so they come off the rates.
   */
  own?: { commands: number; connections: number };
}

/** Cumulative counters kept between collections to turn them into rates. */
export interface RedisCounters {
  at: number;
  /** Counters from INFO can be differenced; a provider-only reading carries only the uptime. */
  source: 'direct' | 'provider';
  uptime: number;
  commands: number;
  hits: number;
  misses: number;
  evicted: number;
  expired: number;
  rejected: number;
  errors: number;
  oom: number;
  netIn: number;
  netOut: number;
  cpu: number;
  connections: number;
}

export interface RedisCommandStat {
  name: string;
  calls: number;
  /** Calls per second, where the provider reports a rate instead of a running total. */
  callsRate: number | null;
  usecPerCall: number | null;
  failed: number;
  rejected: number;
  /** Server-side percentiles in microseconds, from `latencystats` (Redis 7 and later). */
  p50: number | null;
  p99: number | null;
  p999: number | null;
}

export interface RedisReplica {
  address: string;
  state: string;
  lagSec: number | null;
  offsetLag: number | null;
}

export interface RedisDerived {
  kind: 'redis';
  at: number;
  /** Where it runs, when wizmoni can ask that place: its container, pod or machine. */
  platformInfo?: PlatformInfo | null;
  platform: RedisPlatform;
  /** Where the figures came from: INFO over a direct connection, the provider, or both. */
  source: { direct: boolean; directError: string | null; provider: boolean; providerError: string | null };
  managed: ManagedRedis | null;
  /** Memory the whole node uses against its machine, which a managed service watches to fail over. */
  systemMemoryRatio: number | null;
  address: string;
  version: string | null;
  mode: string | null;
  uptimeSec: number | null;
  restarted: boolean;
  latencyMs: number | null;
  /** Round-trip percentiles over the recent collections, measured from wizmoni. */
  rtt: Percentiles;
  memory: {
    used: number | null;
    rss: number | null;
    peak: number | null;
    max: number | null;
    usedPct: number | null;
    policy: string | null;
    fragmentation: number | null;
  };
  clients: { connected: number | null; blocked: number | null; max: number | null; usedPct: number | null };
  rates: {
    ops: number | null;
    hits: number | null;
    misses: number | null;
    hitRatio: number | null;
    evicted: number | null;
    expired: number | null;
    rejected: number | null;
    errors: number | null;
    oom: number | null;
    netIn: number | null;
    netOut: number | null;
    connections: number | null;
    cpuPct: number | null;
  };
  lifetimeHitRatio: number | null;
  keyspace: { keys: number; expires: number; dbs: { db: string; keys: number; expires: number; avgTtlMs: number | null }[] };
  persistence: {
    loading: boolean;
    rdbStatus: string | null;
    rdbChangesSinceSave: number | null;
    rdbLastSaveAgeSec: number | null;
    aofEnabled: boolean;
    aofStatus: string | null;
  };
  replication: {
    role: string | null;
    connectedReplicas: number;
    linkStatus: string | null;
    lastIoSec: number | null;
    replicas: RedisReplica[];
  };
  commands: RedisCommandStat[];
  errors: { type: string; count: number }[];
  slowlogLen: number | null;
}

const TOP_COMMANDS = 12;

/**
 * Whether reaching maxmemory is how this Redis is meant to work: with an `allkeys-*`
 * policy a full cache evicts its oldest keys and carries on, so memory near the limit is
 * no alarm on its own (evictions and the hit ratio say whether it is too small).
 */
export function evictsWhenFull(policy: string | null): boolean {
  return Boolean(policy?.startsWith('allkeys-'));
}

function sum(...values: (number | null)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

function countersOf(at: number, info: InfoSections): RedisCounters {
  const stats = info.stats;
  const errors = info.errorstats ?? {};
  return {
    at,
    source: 'direct',
    uptime: infoNumber(info.server, 'uptime_in_seconds') ?? 0,
    commands: infoNumber(stats, 'total_commands_processed') ?? 0,
    hits: infoNumber(stats, 'keyspace_hits') ?? 0,
    misses: infoNumber(stats, 'keyspace_misses') ?? 0,
    evicted: infoNumber(stats, 'evicted_keys') ?? 0,
    expired: infoNumber(stats, 'expired_keys') ?? 0,
    rejected: infoNumber(stats, 'rejected_connections') ?? 0,
    errors: infoNumber(stats, 'total_error_replies') ?? 0,
    oom: Number(pairs(errors.errorstat_OOM).count ?? 0) || 0,
    netIn: infoNumber(stats, 'total_net_input_bytes') ?? 0,
    netOut: infoNumber(stats, 'total_net_output_bytes') ?? 0,
    cpu: sum(infoNumber(info.cpu, 'used_cpu_sys'), infoNumber(info.cpu, 'used_cpu_user')),
    connections: infoNumber(stats, 'total_connections_received') ?? 0,
  };
}

function rate(now: number, before: number, seconds: number): number | null {
  if (seconds <= 0 || now < before) return null;
  return (now - before) / seconds;
}

function commandStats(info: InfoSections): RedisCommandStat[] {
  const latency = info.latencystats ?? {};
  const stats: RedisCommandStat[] = [];
  for (const [field, value] of Object.entries(info.commandstats ?? {})) {
    if (!field.startsWith('cmdstat_')) continue;
    const name = field.slice('cmdstat_'.length);
    const fields = pairs(value);
    const percentiles = pairs(latency[`latency_percentiles_usec_${name}`]);
    const read = (raw: string | undefined) => (raw === undefined || raw === '' || !Number.isFinite(Number(raw)) ? null : Number(raw));
    stats.push({
      name,
      calls: read(fields.calls) ?? 0,
      callsRate: null,
      usecPerCall: read(fields.usec_per_call),
      failed: read(fields.failed_calls) ?? 0,
      rejected: read(fields.rejected_calls) ?? 0,
      p50: read(percentiles.p50),
      p99: read(percentiles.p99),
      p999: read(percentiles['p99.9']),
    });
  }
  return stats.sort((a, b) => b.calls - a.calls).slice(0, TOP_COMMANDS);
}

function replicasOf(info: InfoSections, masterOffset: number | null): RedisReplica[] {
  const replicas: RedisReplica[] = [];
  for (const [field, value] of Object.entries(info.replication ?? {})) {
    if (!/^slave\d+$/.test(field)) continue;
    const fields = pairs(value);
    const offset = Number(fields.offset);
    replicas.push({
      address: `${fields.ip ?? '?'}:${fields.port ?? '?'}`,
      state: fields.state ?? 'unknown',
      lagSec: fields.lag !== undefined && Number.isFinite(Number(fields.lag)) ? Number(fields.lag) : null,
      offsetLag: masterOffset !== null && Number.isFinite(offset) ? Math.max(0, masterOffset - offset) : null,
    });
  }
  return replicas;
}

interface Sources {
  platform: RedisPlatform;
  managed: ManagedRedis | null;
  provider: ProviderRedisMetrics | null;
  directError: string | null;
  providerError: string | null;
}

/**
 * Turn one reading into what the screens and rules use: sizes as they are, counters as
 * rates over the time since the last reading. INFO from a direct connection is the full
 * picture; without it, a managed service's own metrics fill what they can and the rest
 * stays unknown. A restart (uptime going backwards) makes the counters start again, so no
 * rate is given for that collection.
 */
export function deriveRedis(input: { snapshot: RedisSnapshot | null; previous: RedisCounters | null; rtt: Percentiles; at?: number; address?: string } & Partial<Sources>): {
  derived: RedisDerived;
  counters: RedisCounters;
} {
  const sources: Sources = {
    platform: input.platform ?? 'self_managed',
    managed: input.managed ?? null,
    provider: input.provider ?? null,
    directError: input.directError ?? null,
    providerError: input.providerError ?? null,
  };
  if (input.snapshot) return fromInfo(input.snapshot, input.previous, input.rtt, sources);
  if (!sources.provider) throw new Error('A Redis reading needs INFO or the provider\'s metrics.');
  return fromProvider(sources.provider, input.previous, input.address ?? sources.managed?.host ?? '', sources);
}

/** A per-second rate less what wizmoni's own reading added to the counter over the same interval. */
function withoutOwn(perSecond: number | null, ownPerReading: number, seconds: number): number | null {
  if (perSecond === null || seconds <= 0) return perSecond;
  return Math.max(0, perSecond - ownPerReading / seconds);
}

function sourceOf(sources: Sources, direct: boolean): RedisDerived['source'] {
  return { direct, directError: sources.directError, provider: sources.provider !== null || sources.managed !== null, providerError: sources.providerError };
}

function fromInfo(snapshot: RedisSnapshot, previous: RedisCounters | null, rtt: Percentiles, sources: Sources): { derived: RedisDerived; counters: RedisCounters } {
  const info = snapshot.info;
  const counters = countersOf(snapshot.at, info);
  const restarted = previous !== null && counters.uptime < previous.uptime;
  const comparable = previous !== null && previous.source === 'direct' && !restarted;
  const seconds = comparable ? (snapshot.at - (previous as RedisCounters).at) / 1000 : 0;
  const delta = (pick: (value: RedisCounters) => number) => (comparable ? rate(pick(counters), pick(previous as RedisCounters), seconds) : null);

  const hits = delta((value) => value.hits);
  const misses = delta((value) => value.misses);
  const lookups = hits !== null && misses !== null ? hits + misses : null;
  const lifetimeLookups = counters.hits + counters.misses;

  const used = infoNumber(info.memory, 'used_memory');
  const max = infoNumber(info.memory, 'maxmemory');
  const connected = infoNumber(info.clients, 'connected_clients');
  const maxClients = infoNumber(info.clients, 'maxclients') ?? (anyField(info, 'maxclients') ? Number(anyField(info, 'maxclients')) : null);
  const cpu = delta((value) => value.cpu);

  const dbs = Object.entries(info.keyspace ?? {})
    .filter(([field]) => /^db\d+$/.test(field))
    .map(([db, value]) => {
      const fields = pairs(value);
      const avg = Number(fields.avg_ttl);
      return { db, keys: Number(fields.keys) || 0, expires: Number(fields.expires) || 0, avgTtlMs: Number.isFinite(avg) && avg > 0 ? avg : null };
    });

  const lastSave = infoNumber(info.persistence, 'rdb_last_save_time');
  const masterOffset = infoNumber(info.replication, 'master_repl_offset');

  const derived: RedisDerived = {
    kind: 'redis',
    at: snapshot.at,
    platform: sources.platform,
    source: sourceOf(sources, true),
    managed: sources.managed,
    systemMemoryRatio: sources.provider?.systemMemoryRatio ?? null,
    address: snapshot.address,
    version: info.server?.redis_version ?? sources.managed?.version ?? null,
    mode: info.server?.redis_mode ?? null,
    uptimeSec: infoNumber(info.server, 'uptime_in_seconds'),
    restarted,
    latencyMs: snapshot.latencyMs,
    rtt,
    memory: {
      used,
      rss: infoNumber(info.memory, 'used_memory_rss'),
      peak: infoNumber(info.memory, 'used_memory_peak'),
      max: max && max > 0 ? max : null,
      usedPct: used !== null && max && max > 0 ? used / max : null,
      policy: info.memory?.maxmemory_policy ?? sources.managed?.policy ?? null,
      fragmentation: infoNumber(info.memory, 'mem_fragmentation_ratio'),
    },
    clients: {
      connected,
      blocked: infoNumber(info.clients, 'blocked_clients'),
      max: maxClients && maxClients > 0 ? maxClients : null,
      usedPct: connected !== null && maxClients && maxClients > 0 ? connected / maxClients : null,
    },
    rates: {
      ops: withoutOwn(delta((value) => value.commands), snapshot.own?.commands ?? 0, seconds),
      hits,
      misses,
      hitRatio: lookups !== null && lookups > 0 && hits !== null ? hits / lookups : null,
      evicted: delta((value) => value.evicted),
      expired: delta((value) => value.expired),
      rejected: delta((value) => value.rejected),
      errors: delta((value) => value.errors),
      oom: delta((value) => value.oom),
      netIn: delta((value) => value.netIn),
      netOut: delta((value) => value.netOut),
      connections: withoutOwn(delta((value) => value.connections), snapshot.own?.connections ?? 0, seconds),
      cpuPct: cpu === null ? null : cpu * 100,
    },
    lifetimeHitRatio: lifetimeLookups > 0 ? counters.hits / lifetimeLookups : null,
    keyspace: { keys: dbs.reduce((total, db) => total + db.keys, 0), expires: dbs.reduce((total, db) => total + db.expires, 0), dbs },
    persistence: {
      loading: info.persistence?.loading === '1',
      rdbStatus: info.persistence?.rdb_last_bgsave_status ?? null,
      rdbChangesSinceSave: infoNumber(info.persistence, 'rdb_changes_since_last_save'),
      rdbLastSaveAgeSec: lastSave !== null && lastSave > 0 ? Math.max(0, Math.round(snapshot.at / 1000 - lastSave)) : null,
      aofEnabled: info.persistence?.aof_enabled === '1',
      aofStatus: info.persistence?.aof_last_write_status ?? null,
    },
    replication: {
      role: info.replication?.role ?? null,
      connectedReplicas: infoNumber(info.replication, 'connected_slaves') ?? 0,
      linkStatus: info.replication?.master_link_status ?? null,
      lastIoSec: infoNumber(info.replication, 'master_last_io_seconds_ago'),
      replicas: replicasOf(info, masterOffset),
    },
    commands: commandStats(info),
    errors: Object.entries(info.errorstats ?? {})
      .filter(([field]) => field.startsWith('errorstat_'))
      .map(([field, value]) => ({ type: field.slice('errorstat_'.length), count: Number(pairs(value).count) || 0 }))
      .sort((a, b) => b.count - a.count),
    slowlogLen: snapshot.slowlogLen,
  };
  return { derived, counters };
}

/** What the provider measured, laid into the same shape; what only INFO knows stays unknown. */
function fromProvider(metrics: ProviderRedisMetrics, previous: RedisCounters | null, address: string, sources: Sources): { derived: RedisDerived; counters: RedisCounters } {
  const uptime = metrics.uptimeSec ?? 0;
  const restarted = previous !== null && metrics.uptimeSec !== null && uptime < previous.uptime;
  const counters: RedisCounters = { at: metrics.at, source: 'provider', uptime, commands: 0, hits: 0, misses: 0, evicted: 0, expired: 0, rejected: 0, errors: 0, oom: 0, netIn: 0, netOut: 0, cpu: 0, connections: 0 };
  const lookups = metrics.hitsRate !== null && metrics.missesRate !== null ? metrics.hitsRate + metrics.missesRate : null;
  const managed = sources.managed;
  const max = metrics.maxmemory && metrics.maxmemory > 0 ? metrics.maxmemory : null;
  const derived: RedisDerived = {
    kind: 'redis',
    at: metrics.at,
    platform: sources.platform,
    source: sourceOf(sources, false),
    managed,
    systemMemoryRatio: metrics.systemMemoryRatio,
    address: managed?.host ? `${managed.host}:${managed.port ?? 6379}` : address,
    version: managed?.version ?? null,
    mode: 'standalone',
    uptimeSec: metrics.uptimeSec,
    restarted,
    latencyMs: null,
    rtt: { p50: null, p95: null, p99: null, samples: 0 },
    memory: {
      used: metrics.memoryUsed,
      rss: null,
      peak: null,
      max,
      usedPct: metrics.memoryUsed !== null && max ? metrics.memoryUsed / max : null,
      policy: managed?.policy ?? null,
      fragmentation: null,
    },
    clients: { connected: metrics.clients, blocked: metrics.blocked, max: null, usedPct: null },
    rates: {
      ops: metrics.opsRate,
      hits: metrics.hitsRate,
      misses: metrics.missesRate,
      hitRatio: lookups !== null && lookups > 0 && metrics.hitsRate !== null ? metrics.hitsRate / lookups : null,
      evicted: metrics.evictedRate,
      expired: metrics.expiredRate,
      rejected: metrics.rejectedRate,
      errors: null,
      oom: null,
      netIn: null,
      netOut: null,
      connections: null,
      cpuPct: metrics.cpuPct,
    },
    lifetimeHitRatio: null,
    keyspace: { keys: metrics.keys ?? 0, expires: metrics.keysWithTtl ?? 0, dbs: [] },
    persistence: {
      loading: false,
      rdbStatus: metrics.rdbOk === null ? null : metrics.rdbOk ? 'ok' : 'err',
      rdbChangesSinceSave: null,
      rdbLastSaveAgeSec: metrics.rdbLastSuccessAgeSec,
      aofEnabled: false,
      aofStatus: null,
    },
    replication: {
      role: 'master',
      connectedReplicas: managed?.replicaCount ?? 0,
      linkStatus: null,
      lastIoSec: null,
      replicas: metrics.replicaLagSec !== null ? [{ address: 'replicas', state: 'online', lagSec: metrics.replicaLagSec, offsetLag: null }] : [],
    },
    commands: metrics.commands.map((command) => ({ name: command.name, calls: 0, callsRate: command.rate, usecPerCall: command.usecPerCall, failed: 0, rejected: 0, p50: null, p99: null, p999: null })),
    errors: [],
    slowlogLen: null,
  };
  return { derived, counters };
}
