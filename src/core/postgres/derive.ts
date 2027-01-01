import type { PlatformInfo } from '../workers/derive';

export interface PostgresStandby {
  name: string;
  address: string | null;
  state: string;
  syncState: string;
  lagBytes: number | null;
  replayLagSec: number | null;
}

export interface PostgresSlot {
  name: string;
  type: string;
  active: boolean;
  retainedBytes: number | null;
  walStatus: string | null;
}

export interface PostgresTable {
  database: string;
  schema: string;
  name: string;
  liveRows: number;
  deadRows: number;
  bytes: number;
  seqScan: number;
  idxScan: number;
  lastAutovacuum: string | null;
  lastAutoanalyze: string | null;
}

export interface PostgresStatement {
  query: string;
  calls: number;
  totalMs: number;
  meanMs: number;
  rows: number;
}

export interface PostgresDatabase {
  name: string;
  bytes: number;
  backends: number;
  frozenAge: number;
}

export interface PostgresSlowPart {
  at: number;
  databases: PostgresDatabase[];
  tables: PostgresTable[];
  statements: PostgresStatement[] | null;
  settings: Record<string, string>;
}

export interface PostgresCounterSet {
  commits: number;
  rollbacks: number;
  blocksRead: number;
  blocksHit: number;
  rowsReturned: number;
  rowsFetched: number;
  rowsInserted: number;
  rowsUpdated: number;
  rowsDeleted: number;
  conflicts: number;
  deadlocks: number;
  tempBytes: number;
  tempFiles: number;
  walBytes: number | null;
  checkpointsTimed: number | null;
  checkpointsRequested: number | null;
}

export interface PostgresSnapshot {
  at: number;
  latencyMs: number;
  version: string;
  versionNum: number;
  uptimeSec: number;
  inRecovery: boolean;
  database: string;
  maxConnections: number;
  reservedConnections: number;
  counters: PostgresCounterSet;
  sessions: {
    total: number;
    active: number;
    idle: number;
    idleInTransaction: number;
    idleInTransactionAborted: number;
    waitingOnLocks: number;
    longestQuerySec: number | null;
    longestTransactionSec: number | null;
    oldestIdleInTransactionSec: number | null;
  };
  standbys: PostgresStandby[];
  slots: PostgresSlot[];
  receiver: { status: string; senderHost: string | null } | null;
  replayDelaySec: number | null;
  replayLagBytes: number | null;
  maxFrozenAge: number;
  slow: PostgresSlowPart | null;
  own: { atRead: number; total: number };
}

export interface PostgresCounters {
  at: number;
  uptimeSec: number;
  counters: PostgresCounterSet;
  ownAtRead: number;
  ownTotal: number;
}

export interface PostgresDerived {
  kind: 'postgres';
  at: number;
  /** Where it runs, when wizmoni can ask that place: its container, pod or machine. */
  platformInfo?: PlatformInfo | null;
  intervalSec: number | null;
  server: {
    version: string;
    versionNum: number;
    major: number;
    uptimeSec: number;
    restarted: boolean;
    latencyMs: number;
    role: 'primary' | 'standby';
    database: string;
  };
  load: {
    tps: number | null;
    commitRate: number | null;
    rollbackRate: number | null;
    rollbackShare: number | null;
    rowsReadRate: number | null;
    rowsWrittenRate: number | null;
    insertRate: number | null;
    updateRate: number | null;
    deleteRate: number | null;
    cacheHit: number | null;
    blocksReadRate: number | null;
    tempBytesRate: number | null;
    walBytesRate: number | null;
    deadlocksNew: number | null;
    conflictsNew: number | null;
    checkpointsRequestedShare: number | null;
  };
  connections: {
    total: number;
    active: number;
    idle: number;
    idleInTransaction: number;
    idleInTransactionAborted: number;
    waitingOnLocks: number;
    max: number;
    usable: number;
    share: number | null;
  };
  activity: {
    longestQuerySec: number | null;
    longestTransactionSec: number | null;
    oldestIdleInTransactionSec: number | null;
  };
  replication: {
    standbys: PostgresStandby[];
    slots: PostgresSlot[];
    receiver: { status: string; senderHost: string | null } | null;
    replayDelaySec: number | null;
    replayLagBytes: number | null;
    maxLagBytes: number | null;
    maxLagSec: number | null;
  };
  wraparound: { maxAge: number; share: number };
  databases: PostgresDatabase[];
  tables: (PostgresTable & { deadShare: number | null })[];
  statements: PostgresStatement[] | null;
  settings: Record<string, string>;
  storage: { bytes: number | null; databases: number | null };
  slowAt: number | null;
}

export const XID_LIMIT = 2 ** 31;

function delta(current: number | null, previous: number | null, restarted: boolean): number | null {
  if (current === null || previous === null) return null;
  if (restarted) return null;
  const value = current - previous;
  return value >= 0 ? value : null;
}

function rate(value: number | null, seconds: number | null): number | null {
  return value === null || !seconds || seconds <= 0 ? null : value / seconds;
}

function maxOf(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null && Number.isFinite(value));
  return known.length ? Math.max(...known) : null;
}

export function derivePostgres(snapshot: PostgresSnapshot, previous: PostgresCounters | null): { derived: PostgresDerived; counters: PostgresCounters } {
  const restarted = previous !== null && snapshot.uptimeSec + 1 < previous.uptimeSec;
  const seconds = previous ? (snapshot.at - previous.at) / 1000 : null;
  const now = snapshot.counters;
  const before = previous?.counters ?? null;
  const d = (key: keyof PostgresCounterSet) => delta(now[key], before ? before[key] : null, restarted);
  const ownTransactions = previous ? Math.max(0, previous.ownTotal - previous.ownAtRead) : 0;
  const commitsRaw = d('commits');
  const commits = commitsRaw === null ? null : Math.max(0, commitsRaw - ownTransactions);
  const rollbacks = d('rollbacks');
  const transactions = commits === null || rollbacks === null ? null : commits + rollbacks;
  const hits = d('blocksHit');
  const reads = d('blocksRead');
  const blocks = hits === null || reads === null ? null : hits + reads;
  const returned = d('rowsReturned');
  const fetched = d('rowsFetched');
  const inserted = d('rowsInserted');
  const updated = d('rowsUpdated');
  const deleted = d('rowsDeleted');
  const timed = d('checkpointsTimed');
  const requested = d('checkpointsRequested');
  const checkpoints = timed === null || requested === null ? null : timed + requested;

  const usable = Math.max(1, snapshot.maxConnections - snapshot.reservedConnections);
  const lagBytes = snapshot.inRecovery ? [snapshot.replayLagBytes] : snapshot.standbys.map((standby) => standby.lagBytes);
  const lagSec = snapshot.inRecovery ? [snapshot.replayDelaySec] : snapshot.standbys.map((standby) => standby.replayLagSec);
  const slow = snapshot.slow;

  const derived: PostgresDerived = {
    kind: 'postgres',
    at: snapshot.at,
    intervalSec: seconds,
    server: {
      version: snapshot.version,
      versionNum: snapshot.versionNum,
      major: Math.floor(snapshot.versionNum / 10_000),
      uptimeSec: snapshot.uptimeSec,
      restarted,
      latencyMs: snapshot.latencyMs,
      role: snapshot.inRecovery ? 'standby' : 'primary',
      database: snapshot.database,
    },
    load: {
      tps: rate(transactions, seconds),
      commitRate: rate(commits, seconds),
      rollbackRate: rate(rollbacks, seconds),
      rollbackShare: transactions ? (rollbacks ?? 0) / transactions : null,
      rowsReadRate: returned === null || fetched === null ? null : rate(returned + fetched, seconds),
      rowsWrittenRate: inserted === null || updated === null || deleted === null ? null : rate(inserted + updated + deleted, seconds),
      insertRate: rate(inserted, seconds),
      updateRate: rate(updated, seconds),
      deleteRate: rate(deleted, seconds),
      cacheHit: blocks ? (hits ?? 0) / blocks : null,
      blocksReadRate: rate(reads, seconds),
      tempBytesRate: rate(d('tempBytes'), seconds),
      walBytesRate: rate(d('walBytes'), seconds),
      deadlocksNew: d('deadlocks'),
      conflictsNew: d('conflicts'),
      checkpointsRequestedShare: checkpoints ? (requested ?? 0) / checkpoints : null,
    },
    connections: {
      total: snapshot.sessions.total,
      active: snapshot.sessions.active,
      idle: snapshot.sessions.idle,
      idleInTransaction: snapshot.sessions.idleInTransaction,
      idleInTransactionAborted: snapshot.sessions.idleInTransactionAborted,
      waitingOnLocks: snapshot.sessions.waitingOnLocks,
      max: snapshot.maxConnections,
      usable,
      share: snapshot.sessions.total / usable,
    },
    activity: {
      longestQuerySec: snapshot.sessions.longestQuerySec,
      longestTransactionSec: snapshot.sessions.longestTransactionSec,
      oldestIdleInTransactionSec: snapshot.sessions.oldestIdleInTransactionSec,
    },
    replication: {
      standbys: snapshot.standbys,
      slots: snapshot.slots,
      receiver: snapshot.receiver,
      replayDelaySec: snapshot.replayDelaySec,
      replayLagBytes: snapshot.replayLagBytes,
      maxLagBytes: maxOf(lagBytes),
      maxLagSec: maxOf(lagSec),
    },
    wraparound: { maxAge: snapshot.maxFrozenAge, share: snapshot.maxFrozenAge / XID_LIMIT },
    databases: slow?.databases ?? [],
    tables: (slow?.tables ?? []).map((table) => ({ ...table, deadShare: table.liveRows + table.deadRows > 0 ? table.deadRows / (table.liveRows + table.deadRows) : null })),
    statements: slow?.statements ?? null,
    settings: slow?.settings ?? {},
    storage: { bytes: slow ? slow.databases.reduce((sum, database) => sum + database.bytes, 0) : null, databases: slow ? slow.databases.length : null },
    slowAt: slow?.at ?? null,
  };
  return { derived, counters: { at: snapshot.at, uptimeSec: snapshot.uptimeSec, counters: snapshot.counters, ownAtRead: snapshot.own.atRead, ownTotal: snapshot.own.total } };
}
