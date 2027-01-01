import { mean } from '../metrics/flatten';
import type { RedisDerived } from '../redis/derive';
import { evictsWhenFull } from '../redis/derive';
import { hasNoReplica } from '../redis/managed';
import type { ForecastParams } from './forecast';
import { FORECAST_DEFAULTS, forecastTo, trendEvidence } from './forecast';
import { CONFIRM_REPEAT, CONFIRM_STATE } from '../insights/confirm';
import { describesRemote } from '../remote/model';
import { downRule, unreadableRule } from './failure';
import type { RuleDefinition, RuleHit } from './types';
import { lastValues, sustainedMin } from './types';

function redis(derived: unknown): RedisDerived | null {
  return derived && (derived as { kind?: string }).kind === 'redis' ? (derived as RedisDerived) : null;
}

const MB = 1024 * 1024;

function mb(bytes: number | null): string | number {
  return bytes === null ? '—' : Math.round(bytes / MB);
}

function versionAtLeast(version: string, minimum: string): boolean {
  const left = version.split('.').map(Number);
  const right = minimum.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/** The server does not answer: refused, unreachable, timed out or the login was refused. */
export const redisDown: RuleDefinition<{ _: boolean }> = downRule('redis', 3);

export const redisUnreadable = unreadableRule('redis', 3);

/** Memory close to `maxmemory`: past it, Redis evicts keys or, with `noeviction`, refuses writes. */
export const redisMemoryHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'redis.memory.high',
  appliesTo: 'redis',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.memory.max === null || evictsWhenFull(current.memory.policy)) return [];
    const lowest = sustainedMin(history, 'redis.mem_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'memory',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), used: mb(current.memory.used), max: mb(current.memory.max), policy: current.memory.policy ?? '—' },
        evidence: { memory: current.memory },
      },
    ];
  },
};

/** At the rate of the recent past used memory reaches maxmemory soon; with a policy that does not evict, writes then fail with OOM. */
export const redisMemoryForecast: RuleDefinition<ForecastParams> = {
  key: 'redis.memory.forecast',
  appliesTo: 'redis',
  category: 'capacity',
  defaults: FORECAST_DEFAULTS,
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || !current.memory.max || evictsWhenFull(current.memory.policy)) return [];
    const forecast = forecastTo(history, 'redis.mem_used', current.memory.max, params);
    if (!forecast) return [];
    return [
      {
        subject: 'memory',
        severity: forecast.hours <= params.critHours ? 'CRIT' : 'WARN',
        params: {
          hours: Math.round(forecast.hours * 10) / 10,
          rate: mb(forecast.trend.slope * 3600),
          used: mb(current.memory.used),
          max: mb(current.memory.max),
          policy: current.memory.policy ?? '—',
          window: Math.round(forecast.trend.spanSec / 60),
        },
        evidence: { memory: current.memory, trend: trendEvidence(forecast.trend) },
      },
    ];
  },
};

/** No `maxmemory`: Redis grows until the machine runs out and the kernel kills it. */
export const redisMaxmemoryUnset: RuleDefinition<{ _: boolean }> = {
  key: 'redis.maxmemory.unset',
  appliesTo: 'redis',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || !current.source.direct || current.memory.max !== null || current.memory.used === null) return [];
    return [{ subject: 'memory', severity: 'WARN', params: { used: mb(current.memory.used) }, evidence: { rss: current.memory.rss } }];
  },
};

/** Keys evicted for memory, collection after collection. */
export const redisEvictions: RuleDefinition<{ minPerSec: number; windowFrames: number }> = {
  key: 'redis.evictions',
  appliesTo: 'redis',
  category: 'capacity',
  defaults: { minPerSec: 1, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'redis.evicted_rate', params.windowFrames);
    if (lowest === null || lowest < params.minPerSec) return [];
    return [
      {
        subject: 'memory',
        severity: 'WARN',
        params: { rate: Math.round(lowest * 10) / 10, policy: current.memory.policy ?? '—', pct: current.memory.usedPct === null ? '—' : Math.round(current.memory.usedPct * 100) },
        evidence: { evicted: current.rates.evicted, hitRatio: current.rates.hitRatio },
      },
    ];
  },
};

/** Writes refused with OOM: the application is getting errors right now. */
export const redisOom: RuleDefinition<{ _: boolean }> = {
  key: 'redis.oom',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || current.rates.oom === null || current.rates.oom <= 0) return [];
    return [
      {
        subject: 'memory',
        severity: 'CRIT',
        params: { rate: Math.round(current.rates.oom * 100) / 100, policy: current.memory.policy ?? '—', max: mb(current.memory.max) },
        evidence: { memory: current.memory },
      },
    ];
  },
};

/** Most lookups miss: a cache that does not cache, or keys that expire before they are read. */
export const redisHitRatioLow: RuleDefinition<{ warnPct: number; windowFrames: number; minLookups: number }> = {
  key: 'redis.hit_ratio.low',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { warnPct: 80, windowFrames: 10, minLookups: 5 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current) return [];
    const hits = lastValues(history, 'redis.hits_rate', params.windowFrames);
    const misses = lastValues(history, 'redis.misses_rate', params.windowFrames);
    if (hits.length < params.windowFrames || misses.length < params.windowFrames) return [];
    const lookups = (mean(hits) ?? 0) + (mean(misses) ?? 0);
    if (lookups < params.minLookups) return [];
    const pct = ((mean(hits) ?? 0) / lookups) * 100;
    if (pct >= params.warnPct) return [];
    return [
      {
        subject: 'keyspace',
        severity: 'WARN',
        params: { pct: Math.round(pct), threshold: params.warnPct, lookups: Math.round(lookups * 10) / 10 },
        evidence: { lifetimeHitRatio: current.lifetimeHitRatio, expires: current.keyspace.expires, keys: current.keyspace.keys },
      },
    ];
  },
};

/** Memory the process holds but cannot use (high ratio), or memory swapped out (ratio under 1). */
export const redisFragmentation: RuleDefinition<{ highRatio: number; lowRatio: number; minUsedMb: number; windowFrames: number }> = {
  key: 'redis.fragmentation',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { highRatio: 1.5, lowRatio: 0.9, minUsedMb: 100, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.memory.used === null || current.memory.used < params.minUsedMb * MB) return [];
    const recent = lastValues(history, 'redis.frag', params.windowFrames);
    if (recent.length < params.windowFrames) return [];
    if (Math.min(...recent) >= params.highRatio) {
      return [{ subject: 'fragmentation', severity: 'WARN', params: { ratio: Math.round(Math.min(...recent) * 100) / 100, rss: mb(current.memory.rss), used: mb(current.memory.used) }, evidence: { memory: current.memory } }];
    }
    if (Math.max(...recent) <= params.lowRatio) {
      return [{ subject: 'swap', severity: 'WARN', params: { ratio: Math.round(Math.max(...recent) * 100) / 100, rss: mb(current.memory.rss), used: mb(current.memory.used) }, evidence: { memory: current.memory } }];
    }
    return [];
  },
};

export const redisClientsHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'redis.clients.high',
  appliesTo: 'redis',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.clients.max === null) return [];
    const lowest = sustainedMin(history, 'redis.clients_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'clients',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { connected: current.clients.connected ?? '—', max: current.clients.max, pct: Math.round(lowest) },
        evidence: { clients: current.clients },
      },
    ];
  },
};

export const redisRejected: RuleDefinition<{ _: boolean }> = {
  key: 'redis.rejected_connections',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || current.rates.rejected === null || current.rates.rejected <= 0) return [];
    return [{ subject: 'clients', severity: 'CRIT', params: { rate: Math.round(current.rates.rejected * 100) / 100, max: current.clients.max ?? '—' }, evidence: { clients: current.clients } }];
  },
};

export const redisLinkDown: RuleDefinition<{ forFrames: number }> = {
  key: 'redis.replication.link_down',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { forFrames: 2 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.replication.role !== 'slave' || current.replication.linkStatus === 'up') return [];
    const recent = lastValues(history, 'redis.link_up', params.forFrames);
    if (recent.length < params.forFrames || recent.some((value) => value > 0)) return [];
    return [{ subject: 'replication', severity: 'CRIT', params: { lastIo: current.replication.lastIoSec ?? '—' }, evidence: { replication: current.replication } }];
  },
};

export const redisReplicationLag: RuleDefinition<{ warnSec: number; critSec: number; windowFrames: number }> = {
  key: 'redis.replication.lag',
  appliesTo: 'redis',
  category: 'durability',
  defaults: { warnSec: 10, critSec: 60, windowFrames: 3 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'redis.repl_lag', params.windowFrames);
    if (lowest === null || lowest < params.warnSec) return [];
    return [
      {
        subject: 'replication',
        severity: lowest >= params.critSec ? 'CRIT' : 'WARN',
        params: { lag: Math.round(lowest), role: current.replication.role ?? '—' },
        evidence: { replicas: current.replication.replicas },
      },
    ];
  },
};

export const redisPersistenceFailed: RuleDefinition<{ _: boolean }> = {
  key: 'redis.persistence.failed',
  appliesTo: 'redis',
  category: 'durability',
  defaults: { _: true },
  fixes: 3,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    if (current.persistence.rdbStatus === 'err') hits.push({ subject: 'rdb', severity: 'CRIT', params: { kind: 'RDB', changes: current.persistence.rdbChangesSinceSave ?? '—' }, evidence: { persistence: current.persistence } });
    if (current.persistence.aofEnabled && current.persistence.aofStatus === 'err') hits.push({ subject: 'aof', severity: 'CRIT', params: { kind: 'AOF', changes: current.persistence.rdbChangesSinceSave ?? '—' }, evidence: { persistence: current.persistence } });
    return hits;
  },
};

/** The round trip from wizmoni stays high: the server is busy, swapping, or the network is slow. */
export const redisLatencyHigh: RuleDefinition<{ warnMs: number; critMs: number; windowFrames: number }> = {
  key: 'redis.latency.high',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { warnMs: 20, critMs: 100, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params, resource }) {
    const current = redis(derived);
    if (!current || describesRemote(resource.config)) return [];
    const lowest = sustainedMin(history, 'redis.latency_ms', params.windowFrames);
    if (lowest === null || lowest < params.warnMs) return [];
    return [
      {
        subject: 'latency',
        severity: lowest >= params.critMs ? 'CRIT' : 'WARN',
        params: { latency: Math.round(lowest), threshold: params.warnMs, p95: current.rtt.p95 === null ? '—' : Math.round(current.rtt.p95) },
        evidence: { rtt: current.rtt },
      },
    ];
  },
};

/** A command that matters (a fair share of the calls) is slow on the server itself. */
export const redisSlowCommands: RuleDefinition<{ p99Usec: number; minShare: number }> = {
  key: 'redis.commands.slow',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { p99Usec: 10_000, minShare: 0.05 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = redis(derived);
    if (!current) return [];
    const total = current.commands.reduce((sum, command) => sum + command.calls, 0);
    if (total <= 0) return [];
    return current.commands
      .filter((command) => command.p99 !== null && command.p99 >= params.p99Usec && command.calls / total >= params.minShare)
      .map((command) => ({
        subject: `command:${command.name}`,
        severity: 'WARN' as const,
        params: { command: command.name, p99: Math.round((command.p99 ?? 0) / 1000), share: Math.round((command.calls / total) * 100) },
        evidence: { command },
      }));
  },
};

export const redisCpuHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'redis.cpu.high',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'redis.cpu', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'cpu', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), ops: current.rates.ops === null ? '—' : Math.round(current.rates.ops) }, evidence: { rates: current.rates } }];
  },
};

export const redisRestarted: RuleDefinition<{ _: boolean }> = {
  key: 'redis.restarted',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || !current.restarted) return [];
    return [{ subject: 'server', severity: 'WARN', params: { keys: current.keyspace.keys, uptime: current.uptimeSec ?? '—' }, evidence: { persistence: current.persistence } }];
  },
};

/** A `volatile-*` policy with no key that has a TTL: nothing can be evicted, so writes fail at the limit. */
export const redisPolicyNoTtl: RuleDefinition<{ _: boolean }> = {
  key: 'redis.policy.no_ttl',
  appliesTo: 'redis',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || !current.memory.policy?.startsWith('volatile-') || current.keyspace.keys === 0 || current.keyspace.expires > 0) return [];
    return [{ subject: 'memory', severity: 'WARN', params: { policy: current.memory.policy, keys: current.keyspace.keys }, evidence: { keyspace: current.keyspace } }];
  },
};

export const redisErrors: RuleDefinition<{ minPerSec: number; windowFrames: number }> = {
  key: 'redis.errors',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { minPerSec: 1, windowFrames: 6 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'redis.error_rate', params.windowFrames);
    if (lowest === null || lowest < params.minPerSec) return [];
    const top = current.errors[0];
    return [{ subject: 'errors', severity: 'WARN', params: { rate: Math.round(lowest * 10) / 10, type: top?.type ?? '—' }, evidence: { errors: current.errors.slice(0, 5) } }];
  },
};

export const redisSlowlogGrowing: RuleDefinition<{ windowFrames: number }> = {
  key: 'redis.slowlog.growing',
  appliesTo: 'redis',
  category: 'performance',
  defaults: { windowFrames: 30 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.slowlogLen === null) return [];
    const recent = lastValues(history, 'redis.slowlog_len', params.windowFrames);
    if (recent.length < 2) return [];
    const added = recent[recent.length - 1] - recent[0];
    if (added <= 0) return [];
    return [{ subject: 'slowlog', severity: 'INFO', params: { added, length: current.slowlogLen }, evidence: { commands: current.commands.slice(0, 5) } }];
  },
};

export const redisVersionMin: RuleDefinition<{ minVersion: string }> = {
  key: 'redis.version.min',
  appliesTo: 'redis',
  category: 'configuration',
  defaults: { minVersion: '7.0.0' },
  fixes: 1,
  evaluate({ derived, params }) {
    const current = redis(derived);
    if (!current?.version || versionAtLeast(current.version, params.minVersion)) return [];
    return [{ subject: 'server', severity: 'INFO', params: { version: current.version, minVersion: params.minVersion }, evidence: {} }];
  },
};

const STATE_SEVERITY: Record<string, 'INFO' | 'WARN' | 'CRIT'> = {
  CREATING: 'INFO',
  UPDATING: 'INFO',
  IMPORTING: 'INFO',
  MAINTENANCE: 'INFO',
  FAILING_OVER: 'WARN',
  REPAIRING: 'WARN',
};

/** The managed service says the instance is not ready: being repaired, failing over, in maintenance. */
export const redisInstanceState: RuleDefinition<{ _: boolean }> = {
  key: 'redis.instance.state',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const state = redis(derived)?.managed?.state;
    if (!state || state === 'READY') return [];
    return [{ subject: 'instance', severity: STATE_SEVERITY[state] ?? 'CRIT', params: { state, message: redis(derived)?.managed?.statusMessage ?? '—' }, evidence: { managed: redis(derived)?.managed } }];
  },
};

/** Maintenance the provider has scheduled: a failover on a highly available tier, a short outage on a basic one. */
export const redisMaintenance: RuleDefinition<{ noticeHours: number; warnHours: number }> = {
  key: 'redis.maintenance.upcoming',
  appliesTo: 'redis',
  category: 'availability',
  defaults: { noticeHours: 168, warnHours: 24 },
  fixes: 2,
  evaluate({ derived, now, params }) {
    const current = redis(derived);
    const maintenance = current?.managed?.maintenance;
    if (!current || !maintenance) return [];
    const hours = (maintenance.start - now) / 3_600_000;
    if (hours < -6 || hours > params.noticeHours) return [];
    return [
      {
        subject: 'maintenance',
        severity: hours <= params.warnHours ? 'WARN' : 'INFO',
        params: { start: new Date(maintenance.start).toISOString().replace('T', ' ').slice(0, 16), hours: Math.max(0, Math.round(hours)), tier: current.managed?.tier ?? '—' },
        evidence: { maintenance },
      },
    ];
  },
};

/** The node as a whole is short of memory; Memorystore fails over or refuses writes past it. */
export const redisSystemMemory: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'redis.system_memory.high',
  appliesTo: 'redis',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 90, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = redis(derived);
    if (!current || current.systemMemoryRatio === null) return [];
    const lowest = sustainedMin(history, 'redis.system_mem_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'system-memory', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), size: current.managed?.memorySizeGb ?? '—' }, evidence: { memory: current.memory } }];
  },
};

/** A basic tier has no replica: a failure or maintenance takes the cache offline and empties it. */
export const redisNoReplica: RuleDefinition<{ _: boolean }> = {
  key: 'redis.ha.none',
  appliesTo: 'redis',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const managed = redis(derived)?.managed;
    if (!managed || !hasNoReplica(managed)) return [];
    return [{ subject: 'instance', severity: 'INFO', params: { tier: managed.tier ?? '—' }, evidence: { replicaCount: managed.replicaCount } }];
  },
};

export const redisAuthOff: RuleDefinition<{ _: boolean }> = {
  key: 'redis.auth.off',
  appliesTo: 'redis',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const managed = redis(derived)?.managed;
    if (!managed || managed.authEnabled !== false) return [];
    return [{ subject: 'auth', severity: 'WARN', params: {}, evidence: {} }];
  },
};

export const redisTransitPlain: RuleDefinition<{ _: boolean }> = {
  key: 'redis.transit.plaintext',
  appliesTo: 'redis',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const managed = redis(derived)?.managed;
    if (!managed || managed.transitEncryption !== false) return [];
    return [{ subject: 'transit', severity: 'INFO', params: {}, evidence: {} }];
  },
};

/** A managed instance read only through the provider: fine, but INFO-level detail is missing. */
export const redisDirectUnreachable: RuleDefinition<{ _: boolean }> = {
  key: 'redis.direct.unreachable',
  appliesTo: 'redis',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = redis(derived);
    if (!current || current.source.direct || !current.source.directError) return [];
    return [{ subject: 'connection', severity: 'INFO', params: { error: current.source.directError }, evidence: {} }];
  },
};

export const REDIS_RULES = [
  redisDown,
  redisUnreadable,
  redisMemoryHigh,
  redisMemoryForecast,
  redisMaxmemoryUnset,
  redisEvictions,
  redisOom,
  redisHitRatioLow,
  redisFragmentation,
  redisClientsHigh,
  redisRejected,
  redisLinkDown,
  redisReplicationLag,
  redisPersistenceFailed,
  redisLatencyHigh,
  redisSlowCommands,
  redisCpuHigh,
  redisRestarted,
  redisPolicyNoTtl,
  redisErrors,
  redisSlowlogGrowing,
  redisVersionMin,
  redisInstanceState,
  redisMaintenance,
  redisSystemMemory,
  redisNoReplica,
  redisAuthOff,
  redisTransitPlain,
  redisDirectUnreachable,
];
