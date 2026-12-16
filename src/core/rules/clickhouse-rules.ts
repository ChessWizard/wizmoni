import type { ClickHouseDerived } from '../clickhouse/derive';
import type { ForecastParams } from './forecast';
import { FORECAST_DEFAULTS, forecastTo, trendEvidence } from './forecast';
import { CONFIRM_REPEAT, CONFIRM_STATE } from '../insights/confirm';
import { downRule, unreadableRule } from './failure';
import type { RuleDefinition, RuleHit } from './types';
import { lastValues, sustainedMin } from './types';

function clickhouse(derived: unknown): ClickHouseDerived | null {
  return derived && (derived as { kind?: string }).kind === 'clickhouse' ? (derived as ClickHouseDerived) : null;
}

const GB = 1024 ** 3;

function gb(bytes: number | null): string | number {
  return bytes === null ? '—' : Math.round((bytes / GB) * 10) / 10;
}

/** The server does not answer over HTTP, or refuses the login. */
export const clickhouseDown: RuleDefinition<{ _: boolean }> = downRule('clickhouse', 3);

export const clickhouseUnreadable = unreadableRule('clickhouse', 3);

/** The server started again: queries in flight failed and caches are cold. */
export const clickhouseRestarted: RuleDefinition<{ _: boolean }> = {
  key: 'clickhouse.restarted',
  appliesTo: 'clickhouse',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = clickhouse(derived);
    if (!current?.server.restarted) return [];
    return [{ subject: 'server', severity: 'WARN', params: { uptime: Math.round(current.server.uptimeSec) }, evidence: { uptimeSec: current.server.uptimeSec } }];
  },
};

/** A disk fills up: merges need free space, and a full disk stops inserts. */
export const clickhouseDiskUsage: RuleDefinition<{ warnPct: number; critPct: number }> = {
  key: 'clickhouse.disk.usage',
  appliesTo: 'clickhouse',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 90 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = clickhouse(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const disk of current.disks) {
      if (disk.usedShare === null) continue;
      const pct = disk.usedShare * 100;
      if (pct < params.warnPct) continue;
      hits.push({
        subject: `disk:${disk.name}`,
        severity: pct >= params.critPct ? 'CRIT' : 'WARN',
        params: { disk: disk.name, pct: Math.round(pct), free: gb(disk.free), total: gb(disk.total) },
        evidence: { disk },
      });
    }
    return hits;
  },
};

/** At the rate of the recent past a disk runs out of free space soon, whatever its level today. */
export const clickhouseDiskForecast: RuleDefinition<ForecastParams> = {
  key: 'clickhouse.disk.forecast',
  appliesTo: 'clickhouse',
  category: 'capacity',
  defaults: FORECAST_DEFAULTS,
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const disk of current.disks) {
      const forecast = forecastTo(history, `ch.disk.${disk.name}.free`, 0, params);
      if (!forecast) continue;
      hits.push({
        subject: `disk:${disk.name}`,
        severity: forecast.hours <= params.critHours ? 'CRIT' : 'WARN',
        params: {
          disk: disk.name,
          hours: Math.round(forecast.hours * 10) / 10,
          rate: Math.round((-forecast.trend.slope * 3600 * 100) / GB) / 100,
          free: gb(disk.free),
          window: Math.round(forecast.trend.spanSec / 60),
        },
        evidence: { disk, trend: trendEvidence(forecast.trend) },
      });
    }
    return hits;
  },
};

/** Memory the server tracks close to its limit: queries start failing with MEMORY_LIMIT_EXCEEDED. */
export const clickhouseMemoryHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'clickhouse.memory.high',
  appliesTo: 'clickhouse',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 90, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.memory.limit === null) return [];
    const lowest = sustainedMin(history, 'ch.memory_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'memory',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), used: gb(current.memory.tracked), limit: gb(current.memory.limit) },
        evidence: { memory: current.memory },
      },
    ];
  },
};

/** A partition with many parts: inserts are too small or too frequent, and past the server's limit they are delayed and then refused. */
export const clickhousePartsTooMany: RuleDefinition<{ warnShare: number; windowFrames: number }> = {
  key: 'clickhouse.parts.too_many',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { warnShare: 50, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.parts.maxPerPartition === null || !current.parts.delayAt) return [];
    const lowest = sustainedMin(history, 'ch.max_parts', params.windowFrames);
    if (lowest === null) return [];
    const share = (lowest / current.parts.delayAt) * 100;
    if (share < params.warnShare) return [];
    return [
      {
        subject: 'parts',
        severity: lowest >= current.parts.delayAt ? 'CRIT' : 'WARN',
        params: { parts: Math.round(lowest), delayAt: current.parts.delayAt, throwAt: current.parts.throwAt ?? '—' },
        evidence: { parts: current.parts },
      },
    ];
  },
};

/** Inserts are being slowed down because a partition has too many parts. */
export const clickhouseInsertsDelayed: RuleDefinition<{ _: boolean }> = {
  key: 'clickhouse.inserts.delayed',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = clickhouse(derived);
    if (!current || ((current.parts.delayedRate ?? 0) <= 0 && current.parts.delayedNow <= 0)) return [];
    return [{ subject: 'inserts', severity: 'WARN', params: { now: current.parts.delayedNow, perSec: Math.round((current.parts.delayedRate ?? 0) * 100) / 100 }, evidence: { parts: current.parts } }];
  },
};

/** Inserts were refused with TOO_MANY_PARTS: data the clients sent did not land. */
export const clickhouseInsertsRejected: RuleDefinition<{ _: boolean }> = {
  key: 'clickhouse.inserts.rejected',
  appliesTo: 'clickhouse',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = clickhouse(derived);
    if (!current || (current.parts.rejectedRate ?? 0) <= 0) return [];
    return [{ subject: 'inserts', severity: 'CRIT', params: { perMin: Math.round((current.parts.rejectedRate ?? 0) * 60 * 10) / 10 }, evidence: { parts: current.parts } }];
  },
};

/** Replicated tables in read-only mode: usually the Keeper/ZooKeeper session is gone, and inserts into them fail. */
export const clickhouseReplicaReadonly: RuleDefinition<{ _: boolean }> = {
  key: 'clickhouse.replica.readonly',
  appliesTo: 'clickhouse',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = clickhouse(derived);
    if (!current || current.replication.readonly <= 0) return [];
    return [{ subject: 'replicas', severity: 'CRIT', params: { count: current.replication.readonly }, evidence: { replication: current.replication } }];
  },
};

/** A replica far behind its peers: reads from it return old data. */
export const clickhouseReplicaDelay: RuleDefinition<{ warnSec: number; critSec: number; windowFrames: number }> = {
  key: 'clickhouse.replica.delay',
  appliesTo: 'clickhouse',
  category: 'durability',
  defaults: { warnSec: 300, critSec: 1800, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.replication.maxDelaySec === null) return [];
    const lowest = sustainedMin(history, 'ch.replica_delay', params.windowFrames);
    if (lowest === null || lowest < params.warnSec) return [];
    return [{ subject: 'replication', severity: lowest >= params.critSec ? 'CRIT' : 'WARN', params: { delay: Math.round(lowest) }, evidence: { replication: current.replication } }];
  },
};

/** The replication queue keeps growing: fetches or merges cannot keep up. */
export const clickhouseReplicationQueue: RuleDefinition<{ warnSize: number; windowFrames: number }> = {
  key: 'clickhouse.replication.queue',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { warnSize: 100, windowFrames: 20 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.replication.maxQueue === null) return [];
    const lowest = sustainedMin(history, 'ch.replica_queue', params.windowFrames);
    if (lowest === null || lowest < params.warnSize) return [];
    return [{ subject: 'replication', severity: 'WARN', params: { size: Math.round(lowest) }, evidence: { replication: current.replication } }];
  },
};

/** Replicated tables but no Keeper/ZooKeeper session: replication stops and the tables turn read-only. */
export const clickhouseKeeperSession: RuleDefinition<{ _: boolean }> = {
  key: 'clickhouse.keeper.session',
  appliesTo: 'clickhouse',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = clickhouse(derived);
    if (!current || current.replication.keeperSession !== false || !current.replication.replicatedTables) return [];
    return [{ subject: 'keeper', severity: 'CRIT', params: { tables: current.replication.replicatedTables }, evidence: { replication: current.replication } }];
  },
};

/** A mutation (ALTER UPDATE/DELETE) failing or running for long: it keeps rewriting parts and blocks later mutations. */
export const clickhouseMutationsStuck: RuleDefinition<{ maxAgeSec: number }> = {
  key: 'clickhouse.mutations.stuck',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { maxAgeSec: 3600 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = clickhouse(derived);
    if (!current) return [];
    const hits: RuleHit[] = current.mutations.failing.map((mutation) => ({
      subject: `mutation:${mutation.database}.${mutation.table}/${mutation.id}`,
      severity: 'CRIT',
      params: { table: `${mutation.database}.${mutation.table}`, id: mutation.id, code: mutation.code || '—', age: Math.round((mutation.ageSec ?? 0) / 60) },
      evidence: { mutation },
    }));
    if (!hits.length && current.mutations.oldestAgeSec !== null && current.mutations.oldestAgeSec >= params.maxAgeSec) {
      hits.push({
        subject: 'mutations',
        severity: 'WARN',
        params: { table: '—', id: '—', code: '—', age: Math.round(current.mutations.oldestAgeSec / 60) },
        evidence: { pending: current.mutations.pending, oldestAgeSec: current.mutations.oldestAgeSec },
      });
    }
    return hits;
  },
};

/** A share of client queries fails, held over several readings. */
export const clickhouseQueriesFailing: RuleDefinition<{ warnPct: number; minPerMin: number; windowFrames: number }> = {
  key: 'clickhouse.queries.failing',
  appliesTo: 'clickhouse',
  category: 'availability',
  defaults: { warnPct: 5, minPerMin: 10, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.load.queryRate === null || current.load.queryRate * 60 < params.minPerMin) return [];
    const lowest = sustainedMin(history, 'ch.failed_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'queries', severity: lowest >= params.warnPct * 4 ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest * 10) / 10, perMin: Math.round(current.load.queryRate * 60) }, evidence: { load: current.load, errors: current.errors.recent.slice(0, 5) } }];
  },
};

/** A query has been running for long: it holds memory and threads, and may be stuck. */
export const clickhouseQueriesLong: RuleDefinition<{ warnSec: number; windowFrames: number }> = {
  key: 'clickhouse.queries.long',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { warnSec: 600, windowFrames: 2 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current) return [];
    const recent = lastValues(history, 'ch.longest_query_sec', params.windowFrames);
    if (recent.length < params.windowFrames || Math.min(...recent) < params.warnSec) return [];
    return [{ subject: 'queries', severity: 'WARN', params: { minutes: Math.round(current.queries.longestSec / 60), running: current.queries.running }, evidence: { queries: current.queries } }];
  },
};

/** Connections close to `max_connections`: new clients get refused. */
export const clickhouseConnectionsHigh: RuleDefinition<{ warnPct: number; windowFrames: number }> = {
  key: 'clickhouse.connections.high',
  appliesTo: 'clickhouse',
  category: 'capacity',
  defaults: { warnPct: 80, windowFrames: 3 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || !current.connections.max) return [];
    const lowest = sustainedMin(history, 'ch.connections', params.windowFrames);
    if (lowest === null) return [];
    const pct = (lowest / current.connections.max) * 100;
    if (pct < params.warnPct) return [];
    return [{ subject: 'connections', severity: 'WARN', params: { count: Math.round(lowest), max: current.connections.max }, evidence: { connections: current.connections } }];
  },
};

/** The background pool is busy all the time: merges fall behind and parts pile up. */
export const clickhouseMergesSaturated: RuleDefinition<{ warnPct: number; windowFrames: number }> = {
  key: 'clickhouse.merges.saturated',
  appliesTo: 'clickhouse',
  category: 'performance',
  defaults: { warnPct: 90, windowFrames: 20 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current || current.merges.poolSize === null) return [];
    const lowest = sustainedMin(history, 'ch.merge_pool_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'merges', severity: 'WARN', params: { pct: Math.round(lowest), size: current.merges.poolSize }, evidence: { merges: current.merges } }];
  },
};

/** Distributed inserts waiting to be sent to their shards, or broken ones that will never be. */
export const clickhouseDistributedPending: RuleDefinition<{ warnFiles: number; windowFrames: number }> = {
  key: 'clickhouse.distributed.pending',
  appliesTo: 'clickhouse',
  category: 'durability',
  defaults: { warnFiles: 1000, windowFrames: 10 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = clickhouse(derived);
    if (!current) return [];
    if (current.distributed.brokenFiles > 0) {
      return [{ subject: 'distributed', severity: 'CRIT', params: { pending: current.distributed.pendingFiles, broken: current.distributed.brokenFiles }, evidence: { distributed: current.distributed } }];
    }
    const lowest = sustainedMin(history, 'ch.distributed_pending', params.windowFrames);
    if (lowest === null || lowest < params.warnFiles) return [];
    return [{ subject: 'distributed', severity: 'WARN', params: { pending: Math.round(lowest), broken: 0 }, evidence: { distributed: current.distributed } }];
  },
};

export const CLICKHOUSE_RULES = [
  clickhouseDown,
  clickhouseUnreadable,
  clickhouseRestarted,
  clickhouseDiskUsage,
  clickhouseDiskForecast,
  clickhouseMemoryHigh,
  clickhousePartsTooMany,
  clickhouseInsertsDelayed,
  clickhouseInsertsRejected,
  clickhouseReplicaReadonly,
  clickhouseReplicaDelay,
  clickhouseReplicationQueue,
  clickhouseKeeperSession,
  clickhouseMutationsStuck,
  clickhouseQueriesFailing,
  clickhouseQueriesLong,
  clickhouseConnectionsHigh,
  clickhouseMergesSaturated,
  clickhouseDistributedPending,
];
