import type { PlatformInfo } from '../workers/derive';

/**
 * A ClickHouse server as its system tables describe it. The collector reads `system.metrics`,
 * `system.events`, `system.asynchronous_metrics`, `system.disks` and a few others over HTTP;
 * this module turns two readings into rates and keeps wizmoni's own queries out of them, so
 * the numbers are the load clients put on the server.
 */
export interface ClickHouseSnapshot {
  at: number;
  latencyMs: number;
  version: string;
  uptimeSec: number;
  hostName: string;
  timezone: string;
  metrics: Record<string, number>;
  events: Record<string, number>;
  asynchronous: Record<string, number>;
  disks: { name: string; path: string; free: number; total: number; keepFree: number }[];
  settings: Record<string, string>;
  processes: { running: number; longestSec: number; memoryBytes: number };
  errors: { name: string; count: number; lastAt: string }[];
  /** Read every few minutes, carried between readings; null until read once. */
  slow: ClickHouseSlowPart | null;
  /** What wizmoni's own reading cost the server: its queries, failed queries, rows and bytes read. */
  own: { queries: number; failed: number; readRows: number; readBytes: number };
}

export interface ClickHouseSlowPart {
  at: number;
  tables: { database: string; table: string; engine: string; rows: number; bytes: number; parts: number }[];
  /** Without `active_replicas`/`total_replicas`: those ask ZooKeeper for every table and hang while it is down. */
  replicas: { database: string; table: string; readonly: boolean; sessionExpired: boolean; delaySec: number; queue: number; leader: boolean }[];
  mutations: { database: string; table: string; id: string; createdAt: string; partsToDo: number; failed: boolean; failCode: string }[];
  mergeTreeSettings: Record<string, number>;
}

export interface ClickHouseCounters {
  at: number;
  uptimeSec: number;
  events: Record<string, number>;
  errors: Record<string, number>;
}

export interface ClickHouseDerived {
  kind: 'clickhouse';
  at: number;
  /** Where it runs, when wizmoni can ask that place: its container, pod or machine. */
  platformInfo?: PlatformInfo | null;
  intervalSec: number | null;
  server: {
    version: string;
    hostName: string;
    timezone: string;
    uptimeSec: number;
    restarted: boolean;
    latencyMs: number;
    cores: number | null;
  };
  /** Per second, wizmoni's own queries taken out. */
  load: {
    queryRate: number | null;
    selectRate: number | null;
    insertRate: number | null;
    failedRate: number | null;
    failedShare: number | null;
    insertedRowsRate: number | null;
    insertedBytesRate: number | null;
    readRowsRate: number | null;
    readBytesRate: number | null;
    meanQueryMs: number | null;
    ownQueriesPerCollection: number;
  };
  queries: { running: number; longestSec: number; memoryBytes: number };
  connections: { tcp: number; http: number; interserver: number; mysql: number; postgres: number; total: number; max: number | null };
  memory: { tracked: number | null; limit: number | null; share: number | null; resident: number | null; osTotal: number | null; osAvailable: number | null };
  cpu: { share: number | null };
  disks: { name: string; path: string; free: number; total: number; usedShare: number | null }[];
  merges: { running: number; mutationsRunning: number; poolUsed: number | null; poolSize: number | null };
  parts: {
    maxPerPartition: number | null;
    delayAt: number | null;
    throwAt: number | null;
    total: number | null;
    delayedNow: number;
    delayedRate: number | null;
    rejectedRate: number | null;
  };
  replication: {
    replicatedTables: number | null;
    readonly: number;
    sessionExpired: number | null;
    maxDelaySec: number | null;
    maxQueue: number | null;
    sumQueue: number | null;
    keeperSession: boolean | null;
    failedFetchesRate: number | null;
  };
  distributed: { pendingFiles: number; brokenFiles: number };
  mutations: { pending: number; oldestAgeSec: number | null; failing: { database: string; table: string; id: string; ageSec: number | null; code: string }[] };
  tables: { database: string; table: string; engine: string; rows: number; bytes: number; parts: number }[];
  storage: { rows: number | null; bytes: number | null; databases: number | null; tables: number | null };
  errors: { newPerMin: number | null; recent: { name: string; count: number; lastAt: string }[] };
  slowAt: number | null;
}

const EVENT_KEYS = [
  'Query',
  'SelectQuery',
  'InsertQuery',
  'FailedQuery',
  'FailedSelectQuery',
  'FailedInsertQuery',
  'InsertedRows',
  'InsertedBytes',
  'SelectedRows',
  'SelectedBytes',
  'RejectedInserts',
  'DelayedInserts',
  'ReplicatedPartFailedFetches',
  'QueryTimeMicroseconds',
] as const;

export const CLICKHOUSE_EVENTS: readonly string[] = EVENT_KEYS;

export const CLICKHOUSE_METRICS: readonly string[] = [
  'Query',
  'Merge',
  'PartMutation',
  'TCPConnection',
  'HTTPConnection',
  'InterserverConnection',
  'MySQLConnection',
  'PostgreSQLConnection',
  'ReadonlyReplica',
  'MemoryTracking',
  'DelayedInserts',
  'ZooKeeperSession',
  'BackgroundMergesAndMutationsPoolTask',
  'BackgroundMergesAndMutationsPoolSize',
  'DistributedFilesToInsert',
  'BrokenDistributedFilesToInsert',
];

export const CLICKHOUSE_ASYNC: readonly string[] = [
  'MaxPartCountForPartition',
  'ReplicasMaxAbsoluteDelay',
  'ReplicasMaxQueueSize',
  'ReplicasSumQueueSize',
  'OSMemoryTotal',
  'OSMemoryAvailable',
  'MemoryResident',
  'NumberOfDatabases',
  'NumberOfTables',
  'TotalPartsOfMergeTreeTables',
  'TotalRowsOfMergeTreeTables',
  'TotalBytesOfMergeTreeTables',
  'OSUserTimeNormalized',
  'OSSystemTimeNormalized',
  'NumberOfPhysicalCPUCores',
  'CGroupMaxCPU',
];

function delta(previous: Record<string, number> | undefined, current: Record<string, number>, key: string): number | null {
  if (!previous || previous[key] === undefined || current[key] === undefined) return null;
  const difference = current[key] - previous[key];
  return difference < 0 ? null : difference;
}

function ageSec(text: string, now: number): number | null {
  const parsed = Date.parse(text.includes('T') ? text : `${text.replace(' ', 'T')}Z`);
  return Number.isNaN(parsed) ? null : Math.max(0, (now - parsed) / 1000);
}

function finite(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function deriveClickHouse(snapshot: ClickHouseSnapshot, previous: ClickHouseCounters | null): { derived: ClickHouseDerived; counters: ClickHouseCounters } {
  const restarted = previous !== null && snapshot.uptimeSec < previous.uptimeSec;
  const prev = previous && !restarted ? previous : null;
  const seconds = prev ? (snapshot.at - prev.at) / 1000 : 0;
  const perSecond = (value: number | null) => (value === null || seconds <= 0 ? null : value / seconds);
  const own = snapshot.own;

  const queries = delta(prev?.events, snapshot.events, 'Query');
  const selects = delta(prev?.events, snapshot.events, 'SelectQuery');
  const failed = delta(prev?.events, snapshot.events, 'FailedQuery');
  const clientQueries = queries === null ? null : Math.max(0, queries - own.queries);
  const clientSelects = selects === null ? null : Math.max(0, selects - own.queries);
  const clientFailed = failed === null ? null : Math.max(0, failed - own.failed);
  const readRows = delta(prev?.events, snapshot.events, 'SelectedRows');
  const readBytes = delta(prev?.events, snapshot.events, 'SelectedBytes');
  const queryMicros = delta(prev?.events, snapshot.events, 'QueryTimeMicroseconds');

  const metric = (key: string) => snapshot.metrics[key] ?? 0;
  const asynchronous = (key: string) => finite(snapshot.asynchronous[key]);
  const setting = (key: string) => {
    const value = Number(snapshot.settings[key]);
    return Number.isFinite(value) ? value : null;
  };

  const osTotal = asynchronous('OSMemoryTotal');
  const limitSetting = setting('max_server_memory_usage');
  const ratio = setting('max_server_memory_usage_to_ram_ratio');
  const limit = serverMemoryLimit(limitSetting, ratio, osTotal);
  const tracked = snapshot.metrics.MemoryTracking ?? null;
  const userCpu = asynchronous('OSUserTimeNormalized');
  const systemCpu = asynchronous('OSSystemTimeNormalized');
  const tcp = metric('TCPConnection');
  const http = metric('HTTPConnection');
  const mysql = metric('MySQLConnection');
  const postgres = metric('PostgreSQLConnection');
  const maxConnections = setting('max_connections');

  const slow = snapshot.slow;
  const errorCounts = Object.fromEntries(snapshot.errors.map((error) => [error.name, error.count]));
  const newErrors = prev ? snapshot.errors.reduce((sum, error) => sum + Math.max(0, error.count - (prev.errors[error.name] ?? 0)), 0) : null;
  const pendingMutations = slow?.mutations ?? [];
  const oldest = pendingMutations.map((mutation) => ageSec(mutation.createdAt, snapshot.at)).filter((value): value is number => value !== null);
  const pool = snapshot.metrics.BackgroundMergesAndMutationsPoolSize;

  const derived: ClickHouseDerived = {
    kind: 'clickhouse',
    at: snapshot.at,
    intervalSec: prev ? seconds : null,
    server: {
      version: snapshot.version,
      hostName: snapshot.hostName,
      timezone: snapshot.timezone,
      uptimeSec: snapshot.uptimeSec,
      restarted,
      latencyMs: snapshot.latencyMs,
      cores: asynchronous('CGroupMaxCPU') || asynchronous('NumberOfPhysicalCPUCores') || asynchronous('LogicalCPUs'),
    },
    load: {
      queryRate: perSecond(clientQueries),
      selectRate: perSecond(clientSelects),
      insertRate: perSecond(delta(prev?.events, snapshot.events, 'InsertQuery')),
      failedRate: perSecond(clientFailed),
      failedShare: clientQueries && clientFailed !== null ? clientFailed / clientQueries : clientQueries === 0 ? 0 : null,
      insertedRowsRate: perSecond(delta(prev?.events, snapshot.events, 'InsertedRows')),
      insertedBytesRate: perSecond(delta(prev?.events, snapshot.events, 'InsertedBytes')),
      readRowsRate: perSecond(readRows === null ? null : Math.max(0, readRows - own.readRows)),
      readBytesRate: perSecond(readBytes === null ? null : Math.max(0, readBytes - own.readBytes)),
      meanQueryMs: queryMicros !== null && queries ? queryMicros / queries / 1000 : null,
      ownQueriesPerCollection: own.queries,
    },
    queries: snapshot.processes,
    connections: { tcp, http, interserver: metric('InterserverConnection'), mysql, postgres, total: tcp + http + mysql + postgres, max: maxConnections },
    memory: {
      tracked,
      limit,
      share: tracked !== null && limit ? tracked / limit : null,
      resident: asynchronous('MemoryResident'),
      osTotal,
      osAvailable: asynchronous('OSMemoryAvailable'),
    },
    cpu: { share: userCpu !== null && systemCpu !== null ? userCpu + systemCpu : null },
    disks: snapshot.disks.map((disk) => ({
      name: disk.name,
      path: disk.path,
      free: disk.free,
      total: disk.total,
      usedShare: disk.total > 0 ? 1 - disk.free / disk.total : null,
    })),
    merges: {
      running: metric('Merge'),
      mutationsRunning: metric('PartMutation'),
      poolUsed: snapshot.metrics.BackgroundMergesAndMutationsPoolTask ?? null,
      poolSize: pool && pool > 0 ? pool : null,
    },
    parts: {
      maxPerPartition: asynchronous('MaxPartCountForPartition'),
      delayAt: slow?.mergeTreeSettings.parts_to_delay_insert ?? null,
      throwAt: slow?.mergeTreeSettings.parts_to_throw_insert ?? null,
      total: asynchronous('TotalPartsOfMergeTreeTables'),
      delayedNow: metric('DelayedInserts'),
      delayedRate: perSecond(delta(prev?.events, snapshot.events, 'DelayedInserts')),
      rejectedRate: perSecond(delta(prev?.events, snapshot.events, 'RejectedInserts')),
    },
    replication: {
      replicatedTables: slow ? slow.replicas.length : null,
      readonly: metric('ReadonlyReplica'),
      sessionExpired: slow ? slow.replicas.filter((replica) => replica.sessionExpired).length : null,
      maxDelaySec: asynchronous('ReplicasMaxAbsoluteDelay'),
      maxQueue: asynchronous('ReplicasMaxQueueSize'),
      sumQueue: asynchronous('ReplicasSumQueueSize'),
      keeperSession: slow && slow.replicas.length > 0 ? metric('ZooKeeperSession') > 0 : snapshot.metrics.ZooKeeperSession !== undefined && metric('ZooKeeperSession') > 0 ? true : null,
      failedFetchesRate: perSecond(delta(prev?.events, snapshot.events, 'ReplicatedPartFailedFetches')),
    },
    distributed: { pendingFiles: metric('DistributedFilesToInsert'), brokenFiles: metric('BrokenDistributedFilesToInsert') },
    mutations: {
      pending: pendingMutations.length,
      oldestAgeSec: oldest.length ? Math.max(...oldest) : null,
      failing: pendingMutations
        .filter((mutation) => mutation.failed)
        .map((mutation) => ({ database: mutation.database, table: mutation.table, id: mutation.id, ageSec: ageSec(mutation.createdAt, snapshot.at), code: mutation.failCode })),
    },
    tables: slow?.tables ?? [],
    storage: {
      rows: asynchronous('TotalRowsOfMergeTreeTables'),
      bytes: asynchronous('TotalBytesOfMergeTreeTables'),
      databases: asynchronous('NumberOfDatabases'),
      tables: asynchronous('NumberOfTables'),
    },
    errors: { newPerMin: newErrors === null || seconds <= 0 ? null : (newErrors / seconds) * 60, recent: snapshot.errors.slice(0, 20) },
    slowAt: slow?.at ?? null,
  };

  return { derived, counters: { at: snapshot.at, uptimeSec: snapshot.uptimeSec, events: { ...snapshot.events }, errors: errorCounts } };
}

export function serverMemoryLimit(fixed: number | null, ratio: number | null, osTotal: number | null): number | null {
  if (fixed !== null && fixed > 0) return fixed;
  return ratio !== null && ratio > 0 && osTotal !== null && osTotal > 0 ? ratio * osTotal : null;
}
