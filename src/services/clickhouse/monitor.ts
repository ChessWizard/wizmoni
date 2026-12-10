import type { ClickHouseSlowPart, ClickHouseSnapshot } from '@/core/clickhouse/derive';
import { CLICKHOUSE_ASYNC, CLICKHOUSE_EVENTS, CLICKHOUSE_METRICS } from '@/core/clickhouse/derive';
import type { ClickHouseConfig, ClickHouseSecret } from '@/core/resources/kinds';
import type { ClickHouseAccess } from './client';
import { chQuery, clickhouseAccess } from './client';

/**
 * One reading of a ClickHouse server: a single SELECT whose scalar subqueries read
 * `system.metrics`, `system.events`, `system.asynchronous_metrics`, `system.disks`,
 * `system.server_settings`, `system.processes` and `system.errors`. One statement counts as
 * one query on the server, so wizmoni's own share of the load is known exactly and taken out.
 * Tables, replicas, mutations and MergeTree limits change slowly and cost more to read; they
 * are read every five minutes, before the fast statement so their cost falls in the same interval.
 */
const SLOW_EVERY_MS = 5 * 60_000;

const list = (names: readonly string[]) => names.map((name) => `'${name}'`).join(', ');

const SETTINGS = ['max_server_memory_usage', 'max_server_memory_usage_to_ram_ratio', 'max_connections'];

function fastStatement(withServerSettings: boolean): string {
  return `SELECT
  version() AS version,
  uptime() AS uptime,
  hostName() AS host,
  timezone() AS tz,
  (SELECT groupArray(tuple(metric, toFloat64(value))) FROM system.metrics WHERE metric IN (${list(CLICKHOUSE_METRICS)})) AS metrics,
  (SELECT groupArray(tuple(event, toFloat64(value))) FROM system.events WHERE event IN (${list(CLICKHOUSE_EVENTS)})) AS events,
  (SELECT groupArray(tuple(metric, toFloat64(value))) FROM system.asynchronous_metrics WHERE metric IN (${list(CLICKHOUSE_ASYNC)})) AS async,
  (SELECT count() FROM system.asynchronous_metrics WHERE metric LIKE 'OSUserTimeCPU%') AS cpus,
  (SELECT groupArray(tuple(name, path, toFloat64(free_space), toFloat64(total_space), toFloat64(keep_free_space))) FROM system.disks) AS disks,
  ${withServerSettings ? `(SELECT groupArray(tuple(name, value)) FROM system.server_settings WHERE name IN (${list(SETTINGS)}))` : `CAST([], 'Array(Tuple(String, String))')`} AS settings,
  (SELECT tuple(count(), max(elapsed), sum(memory_usage)) FROM system.processes WHERE query_id != queryID() AND query_id != initialQueryID()) AS processes,
  (SELECT groupArray(tuple(name, toFloat64(value), toString(last_error_time))) FROM (SELECT name, value, last_error_time FROM system.errors WHERE value > 0 ORDER BY last_error_time DESC LIMIT 20)) AS errors`;
}

const SLOW_STATEMENT = `SELECT
  (SELECT groupArray(tuple(database, table, engine, toFloat64(rows), toFloat64(bytes), toFloat64(parts))) FROM (SELECT database, table, any(engine) AS engine, sum(rows) AS rows, sum(bytes_on_disk) AS bytes, count() AS parts FROM system.parts WHERE active GROUP BY database, table ORDER BY bytes DESC LIMIT 50)) AS tables,
  (SELECT groupArray(tuple(database, table, toUInt8(is_readonly), toUInt8(is_session_expired), toFloat64(absolute_delay), toFloat64(queue_size), toUInt8(is_leader))) FROM (SELECT database, table, is_readonly, is_session_expired, absolute_delay, queue_size, is_leader FROM system.replicas LIMIT 500)) AS replicas,
  (SELECT groupArray(tuple(database, table, mutation_id, toString(create_time), toFloat64(parts_to_do), toUInt8(latest_fail_reason != ''), extract(latest_fail_reason, 'Code: (\\\\d+)'))) FROM (SELECT database, table, mutation_id, create_time, parts_to_do, latest_fail_reason FROM system.mutations WHERE is_done = 0 ORDER BY create_time LIMIT 100)) AS mutations,
  (SELECT groupArray(tuple(name, value)) FROM system.merge_tree_settings WHERE name IN ('parts_to_delay_insert', 'parts_to_throw_insert')) AS mts`;

interface FastRow {
  version: string;
  uptime: number | string;
  host: string;
  tz: string;
  metrics: [string, number][];
  events: [string, number][];
  async: [string, number][];
  cpus: number | string;
  disks: [string, string, number, number, number][];
  settings: [string, string][];
  processes: [number | string, number, number | string] | null;
  errors: [string, number, string][];
}

interface SlowRow {
  tables: [string, string, string, number, number, number][];
  replicas: [string, string, number, number, number, number, number][];
  mutations: [string, string, string, string, number, number, string][];
  mts: [string, string][];
}

interface Carry {
  slow: ClickHouseSlowPart | null;
  slowAttemptAt: number;
  noServerSettings: boolean;
}

const store = globalThis as typeof globalThis & { __wizmoniClickHouse?: Map<string, Carry> };
const carries: Map<string, Carry> = store.__wizmoniClickHouse ?? new Map();
store.__wizmoniClickHouse = carries;

function pairs(entries: [string, number][]): Record<string, number> {
  return Object.fromEntries(entries.map(([name, value]) => [name, Number(value)]));
}

async function readSlow(access: ClickHouseAccess, at: number): Promise<{ slow: ClickHouseSlowPart; readRows: number; readBytes: number }> {
  const result = await chQuery<SlowRow>(access, SLOW_STATEMENT);
  const row = result.rows[0];
  return {
    slow: {
      at,
      tables: row.tables.map(([database, table, engine, rows, bytes, parts]) => ({ database, table, engine, rows: Number(rows), bytes: Number(bytes), parts: Number(parts) })),
      replicas: row.replicas.map(([database, table, readonly, expired, delay, queue, leader]) => ({
        database,
        table,
        readonly: Number(readonly) === 1,
        sessionExpired: Number(expired) === 1,
        delaySec: Number(delay),
        queue: Number(queue),
        leader: Number(leader) === 1,
      })),
      mutations: row.mutations.map(([database, table, id, createdAt, partsToDo, failed, failCode]) => ({ database, table, id, createdAt, partsToDo: Number(partsToDo), failed: Number(failed) === 1, failCode })),
      mergeTreeSettings: Object.fromEntries(row.mts.map(([name, value]) => [name, Number(value)])),
    },
    readRows: result.readRows,
    readBytes: result.readBytes,
  };
}

export async function collectClickHouse(resourceId: string, config: ClickHouseConfig, secret: ClickHouseSecret): Promise<ClickHouseSnapshot> {
  const access = clickhouseAccess(config, secret);
  const carry = carries.get(resourceId) ?? { slow: null, slowAttemptAt: 0, noServerSettings: false };
  carries.set(resourceId, carry);
  const own = { queries: 0, failed: 0, readRows: 0, readBytes: 0 };

  const now = Date.now();
  if (now - carry.slowAttemptAt >= SLOW_EVERY_MS) {
    carry.slowAttemptAt = now;
    own.queries += 1;
    try {
      const slow = await readSlow(access, now);
      carry.slow = slow.slow;
      own.readRows += slow.readRows;
      own.readBytes += slow.readBytes;
    } catch {
      own.failed += 1;
    }
  }

  const started = Date.now();
  let result;
  try {
    own.queries += 1;
    result = await chQuery<FastRow>(access, fastStatement(!carry.noServerSettings));
  } catch (error) {
    if (carry.noServerSettings || !/server_settings/i.test(error instanceof Error ? error.message : '')) throw error;
    carry.noServerSettings = true;
    own.failed += 1;
    own.queries += 1;
    result = await chQuery<FastRow>(access, fastStatement(false));
  }
  const latencyMs = Date.now() - started;
  const row = result.rows[0];
  own.readRows += result.readRows;
  own.readBytes += result.readBytes;

  const metrics = pairs(row.metrics);
  if (metrics.Query !== undefined) metrics.Query = Math.max(0, metrics.Query - 1);
  if (metrics.HTTPConnection !== undefined) metrics.HTTPConnection = Math.max(0, metrics.HTTPConnection - 1);
  const events = pairs(row.events);
  for (const name of CLICKHOUSE_EVENTS) events[name] ??= 0;
  const asynchronous = pairs(row.async);
  const cpus = Number(row.cpus);
  if (cpus > 0) asynchronous.LogicalCPUs = cpus;
  const [running, longest, memory] = row.processes ?? [0, 0, 0];

  return {
    at: Date.now(),
    latencyMs,
    version: row.version,
    uptimeSec: Number(row.uptime),
    hostName: row.host,
    timezone: row.tz,
    metrics,
    events,
    asynchronous,
    disks: row.disks.map(([name, path, free, total, keepFree]) => ({ name, path, free: Number(free), total: Number(total), keepFree: Number(keepFree) })),
    settings: Object.fromEntries(row.settings),
    processes: { running: Number(running), longestSec: Number(longest) || 0, memoryBytes: Number(memory) || 0 },
    errors: row.errors.map(([name, count, lastAt]) => ({ name, count: Number(count), lastAt })),
    slow: carry.slow,
    own,
  };
}

export function forgetClickHouse(resourceId: string): void {
  carries.delete(resourceId);
}
