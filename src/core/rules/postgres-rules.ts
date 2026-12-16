import type { PostgresDerived } from '../postgres/derive';
import { CONFIRM_REPEAT, CONFIRM_STATE } from '../insights/confirm';
import { downRule, unreadableRule } from './failure';
import type { RuleDefinition, RuleHit } from './types';
import { lastValues, sustainedMin } from './types';

function postgres(derived: unknown): PostgresDerived | null {
  return derived && (derived as { kind?: string }).kind === 'postgres' ? (derived as PostgresDerived) : null;
}

const MB = 1024 ** 2;
const GB = 1024 ** 3;

function gb(bytes: number | null): string | number {
  return bytes === null ? '—' : Math.round((bytes / GB) * 100) / 100;
}

export const postgresDown: RuleDefinition<{ _: boolean }> = downRule('postgres', 3);

export const postgresUnreadable = unreadableRule('postgres', 3);

export const postgresRestarted: RuleDefinition<{ _: boolean }> = {
  key: 'postgres.restarted',
  appliesTo: 'postgres',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_REPEAT,
  evaluate({ derived }) {
    const current = postgres(derived);
    if (!current?.server.restarted) return [];
    return [{ subject: 'server', severity: 'WARN', params: { uptime: Math.round(current.server.uptimeSec) }, evidence: { uptimeSec: current.server.uptimeSec } }];
  },
};

export const postgresConnectionsHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'postgres.connections.high',
  appliesTo: 'postgres',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'pg.connections_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'connections',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), total: current.connections.total, usable: current.connections.usable, idle: current.connections.idle, idleTx: current.connections.idleInTransaction },
        evidence: { connections: current.connections },
      },
    ];
  },
};

export const postgresQueriesLong: RuleDefinition<{ warnSec: number; windowFrames: number }> = {
  key: 'postgres.queries.long',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnSec: 300, windowFrames: 2 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current || current.activity.longestQuerySec === null) return [];
    const recent = lastValues(history, 'pg.longest_query_sec', params.windowFrames);
    if (recent.length < params.windowFrames || Math.min(...recent) < params.warnSec) return [];
    return [{ subject: 'queries', severity: 'WARN', params: { minutes: Math.round(current.activity.longestQuerySec / 60), active: current.connections.active }, evidence: { activity: current.activity } }];
  },
};

export const postgresIdleInTransaction: RuleDefinition<{ warnSec: number; critSec: number; windowFrames: number }> = {
  key: 'postgres.transactions.idle',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnSec: 300, critSec: 3600, windowFrames: 2 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current || current.activity.oldestIdleInTransactionSec === null) return [];
    const lowest = sustainedMin(history, 'pg.idle_tx_sec', params.windowFrames);
    if (lowest === null || lowest < params.warnSec) return [];
    const idle = current.connections.idleInTransaction + current.connections.idleInTransactionAborted;
    return [
      {
        subject: 'transactions',
        severity: lowest >= params.critSec ? 'CRIT' : 'WARN',
        params: { minutes: Math.round(current.activity.oldestIdleInTransactionSec / 60), count: idle },
        evidence: { activity: current.activity, connections: current.connections },
      },
    ];
  },
};

export const postgresLockWaits: RuleDefinition<{ warnWaiting: number; windowFrames: number }> = {
  key: 'postgres.locks.waiting',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnWaiting: 3, windowFrames: 3 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'pg.lock_waits', params.windowFrames);
    if (lowest === null || lowest < params.warnWaiting) return [];
    return [{ subject: 'locks', severity: 'WARN', params: { count: current.connections.waitingOnLocks }, evidence: { connections: current.connections, activity: current.activity } }];
  },
};

export const postgresDeadlocks: RuleDefinition<{ _: boolean }> = {
  key: 'postgres.deadlocks',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = postgres(derived);
    if (!current || !current.load.deadlocksNew) return [];
    return [{ subject: 'deadlocks', severity: 'WARN', params: { count: current.load.deadlocksNew }, evidence: { deadlocks: current.load.deadlocksNew } }];
  },
};

export const postgresCacheLow: RuleDefinition<{ warnPct: number; critPct: number; minReadsPerSec: number; windowFrames: number }> = {
  key: 'postgres.cache.low',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnPct: 95, critPct: 90, minReadsPerSec: 100, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const hits = lastValues(history, 'pg.cache_hit_pct', params.windowFrames);
    const reads = lastValues(history, 'pg.blocks_read_rate', params.windowFrames);
    if (hits.length < params.windowFrames || reads.length < params.windowFrames) return [];
    if (Math.min(...reads) < params.minReadsPerSec) return [];
    const highest = Math.max(...hits);
    if (highest >= params.warnPct) return [];
    return [
      {
        subject: 'cache',
        severity: highest < params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(highest * 10) / 10, reads: Math.round(current.load.blocksReadRate ?? 0), sharedBuffers: current.settings.shared_buffers ?? '—' },
        evidence: { load: current.load, sharedBuffers: current.settings.shared_buffers ?? null },
      },
    ];
  },
};

export const postgresWraparound: RuleDefinition<{ warnPct: number; critPct: number }> = {
  key: 'postgres.wraparound',
  appliesTo: 'postgres',
  category: 'durability',
  defaults: { warnPct: 25, critPct: 50 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const pct = current.wraparound.share * 100;
    if (pct < params.warnPct) return [];
    const oldest = [...current.databases].sort((a, b) => b.frozenAge - a.frozenAge)[0];
    return [
      {
        subject: 'xid',
        severity: pct >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(pct), age: current.wraparound.maxAge, database: oldest?.name ?? '—' },
        evidence: { wraparound: current.wraparound, databases: current.databases },
      },
    ];
  },
};

export const postgresReplicationLag: RuleDefinition<{ warnSec: number; critSec: number; warnMb: number; windowFrames: number }> = {
  key: 'postgres.replication.lag',
  appliesTo: 'postgres',
  category: 'durability',
  defaults: { warnSec: 60, critSec: 600, warnMb: 1024, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const seconds = sustainedMin(history, 'pg.replication_lag_sec', params.windowFrames);
    const bytes = sustainedMin(history, 'pg.replication_lag_bytes', params.windowFrames);
    const slowBySeconds = seconds !== null && seconds >= params.warnSec;
    const slowByBytes = bytes !== null && bytes >= params.warnMb * MB;
    if (!slowBySeconds && !slowByBytes) return [];
    return [
      {
        subject: 'replication',
        severity: seconds !== null && seconds >= params.critSec ? 'CRIT' : 'WARN',
        params: { seconds: seconds === null ? '—' : Math.round(seconds), gb: gb(bytes), role: current.server.role },
        evidence: { replication: current.replication },
      },
    ];
  },
};

export const postgresReplicationBroken: RuleDefinition<{ _: boolean }> = {
  key: 'postgres.replication.broken',
  appliesTo: 'postgres',
  category: 'durability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = postgres(derived);
    if (!current) return [];
    if (current.server.role === 'standby') {
      const receiver = current.replication.receiver;
      if (receiver && receiver.status === 'streaming') return [];
      return [{ subject: 'receiver', severity: 'CRIT', params: { who: 'WAL receiver', state: receiver?.status ?? 'stopped' }, evidence: { receiver } }];
    }
    const hits: RuleHit[] = [];
    for (const standby of current.replication.standbys) {
      if (standby.state === 'streaming') continue;
      hits.push({ subject: `standby:${standby.name}`, severity: 'WARN', params: { who: standby.name, state: standby.state || '—' }, evidence: { standby } });
    }
    return hits;
  },
};

export const postgresSlotsRetaining: RuleDefinition<{ warnGb: number; critGb: number }> = {
  key: 'postgres.slots.retaining',
  appliesTo: 'postgres',
  category: 'durability',
  defaults: { warnGb: 5, critGb: 20 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const slot of current.replication.slots) {
      const lost = slot.walStatus === 'lost';
      const retained = slot.retainedBytes ?? 0;
      if (!lost && (slot.active || retained < params.warnGb * GB)) continue;
      hits.push({
        subject: `slot:${slot.name}`,
        severity: lost || retained >= params.critGb * GB ? 'CRIT' : 'WARN',
        params: { slot: slot.name, gb: gb(slot.retainedBytes), status: slot.walStatus ?? (slot.active ? 'active' : 'inactive') },
        evidence: { slot },
      });
    }
    return hits;
  },
};

export const postgresRollbacksHigh: RuleDefinition<{ warnPct: number; minTps: number; windowFrames: number }> = {
  key: 'postgres.rollbacks.high',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnPct: 10, minTps: 1, windowFrames: 3 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'pg.rollback_pct', params.windowFrames);
    const busy = sustainedMin(history, 'pg.tps', params.windowFrames);
    if (lowest === null || busy === null || busy < params.minTps || lowest < params.warnPct) return [];
    return [{ subject: 'rollbacks', severity: 'WARN', params: { pct: Math.round(lowest), rate: Math.round((current.load.rollbackRate ?? 0) * 10) / 10 }, evidence: { load: current.load } }];
  },
};

export const postgresTempFiles: RuleDefinition<{ warnMbPerSec: number; windowFrames: number }> = {
  key: 'postgres.temp.high',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnMbPerSec: 20, windowFrames: 3 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'pg.temp_bytes_rate', params.windowFrames);
    if (lowest === null || lowest < params.warnMbPerSec * MB) return [];
    return [{ subject: 'temp', severity: 'WARN', params: { mb: Math.round(lowest / MB), workMem: current.settings.work_mem ?? '—' }, evidence: { load: current.load, workMem: current.settings.work_mem ?? null } }];
  },
};

export const postgresDeadTuples: RuleDefinition<{ warnPct: number; minDeadRows: number }> = {
  key: 'postgres.tables.bloat',
  appliesTo: 'postgres',
  category: 'performance',
  defaults: { warnPct: 20, minDeadRows: 100_000 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = postgres(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const table of current.tables) {
      if (table.deadShare === null || table.deadShare * 100 < params.warnPct || table.deadRows < params.minDeadRows) continue;
      hits.push({
        subject: `table:${table.schema}.${table.name}`,
        severity: 'WARN',
        params: { table: `${table.schema}.${table.name}`, pct: Math.round(table.deadShare * 100), dead: table.deadRows, vacuumed: table.lastAutovacuum ?? '—' },
        evidence: { table },
      });
    }
    return hits;
  },
};

export const POSTGRES_RULES = [
  postgresDown,
  postgresUnreadable,
  postgresRestarted,
  postgresConnectionsHigh,
  postgresQueriesLong,
  postgresIdleInTransaction,
  postgresLockWaits,
  postgresDeadlocks,
  postgresCacheLow,
  postgresWraparound,
  postgresReplicationLag,
  postgresReplicationBroken,
  postgresSlotsRetaining,
  postgresRollbacksHigh,
  postgresTempFiles,
  postgresDeadTuples,
];
