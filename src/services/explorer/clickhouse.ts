import type { ColumnUnit, ExplorerColumn, ExplorerResult } from '@/core/explorer/catalog';
import { sqlMemoryCap } from '@/core/explorer/catalog';
import { serverMemoryLimit } from '@/core/clickhouse/derive';
import type { QuerySettings } from '@/core/clickhouse/constraints';
import { applyLearned, withinConstraint } from '@/core/clickhouse/constraints';
import type { ClickHouseConfig, ClickHouseSecret } from '@/core/resources/kinds';
import type { ClickHouseAccess, QueryResult } from '@/services/clickhouse/client';
import { chQuery, clickhouseAccess, isReadonlyProfile, readOnlyStatement } from '@/services/clickhouse/client';
import type { Reachable } from '@/services/hosts/access';

/**
 * ClickHouse answers for the explorer, read from its system tables over HTTP. The SQL console
 * runs only statements that read, and asks the server to refuse writes as well
 * (`readonly = 2`), with a time limit and a row limit; a user whose profile is already
 * read-only gets the same statement without the settings it may not change.
 */
function unitOf(type: string): ColumnUnit | undefined {
  const bare = type.replace(/^(Nullable|LowCardinality)\(/, '').replace(/\)$/, '');
  if (/^DateTime/.test(bare) || bare === 'Date' || bare === 'Date32') return 'time';
  if (/^(U?Int|Float|Decimal)/.test(bare)) return 'number';
  if (bare === 'Bool') return 'bool';
  return undefined;
}

function columnsOf(result: QueryResult<Record<string, unknown>>, units: Record<string, ColumnUnit> = {}): ExplorerColumn[] {
  return result.columns.map((column) => ({ key: column.name, unit: units[column.name] ?? unitOf(column.type) }));
}

async function read(target: Reachable, sql: string, units: Record<string, ColumnUnit> = {}, params: Record<string, string> = {}): Promise<ExplorerResult> {
  const access = clickhouseAccess(target.config as ClickHouseConfig, target.secret as ClickHouseSecret);
  const settings = Object.fromEntries(Object.entries(params).map(([key, value]) => [`param_${key}`, value]));
  const result = await chQuery<Record<string, unknown>>(access, sql, { settings, timeoutMs: 30_000 });
  return { type: 'table', columns: columnsOf(result, units), rows: result.rows };
}

const BYTES = 'bytes' as const;

const MEMORY_STATEMENT = `SELECT
  (SELECT toFloat64OrNull(any(value)) FROM system.server_settings WHERE name = 'max_server_memory_usage') AS fixed,
  (SELECT toFloat64OrNull(any(value)) FROM system.server_settings WHERE name = 'max_server_memory_usage_to_ram_ratio') AS ratio,
  (SELECT any(value) FROM system.asynchronous_metrics WHERE metric = 'OSMemoryTotal') AS ram`;

function isUnknownSetting(error: unknown, name: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /Code: 115\b|UNKNOWN_SETTING/.test(message) && message.includes(`Setting ${name} `);
}

const store = globalThis as typeof globalThis & { __wizmoniClickhouseLimits?: Map<string, { learned: QuerySettings; dropped: Set<string> }> };
const learnedLimits = (store.__wizmoniClickhouseLimits ??= new Map());
const CONSTRAINT_RETRIES = 4;

function limitsKey(access: ClickHouseAccess): string {
  return JSON.stringify([access.url, access.username]);
}

async function underConstraints(access: ClickHouseAccess, statement: string, settings: QuerySettings): Promise<QueryResult<Record<string, unknown>>> {
  const key = limitsKey(access);
  const known = learnedLimits.get(key);
  let current = applyLearned(settings, known?.learned, known?.dropped);
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await chQuery<Record<string, unknown>>(access, statement, { settings: current, timeoutMs: 35_000 });
    } catch (error) {
      const next = attempt < CONSTRAINT_RETRIES ? withinConstraint(current, error instanceof Error ? error.message : String(error)) : null;
      if (!next) throw error;
      const entry = learnedLimits.get(key) ?? { learned: {}, dropped: new Set<string>() };
      for (const name of Object.keys(current)) {
        if (!(name in next)) entry.dropped.add(name);
        else if (next[name] !== current[name]) entry.learned[name] = next[name];
      }
      learnedLimits.set(key, entry);
      current = next;
    }
  }
}

async function memoryCap(access: ClickHouseAccess): Promise<number> {
  try {
    const result = await chQuery<{ fixed: number | null; ratio: number | null; ram: number | null }>(access, MEMORY_STATEMENT, { timeoutMs: 8_000 });
    const row = result.rows[0];
    const number = (value: unknown) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
    return sqlMemoryCap(row ? serverMemoryLimit(number(row.fixed), number(row.ratio), number(row.ram)) : null);
  } catch {
    return sqlMemoryCap(null);
  }
}

export async function clickhouseQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const limit = Number(params.limit ?? 200);
  switch (id) {
    case 'ch.sql': {
      const checked = readOnlyStatement(params.sql ?? '');
      if (!checked.ok) throw new Error(checked.reason);
      const access = clickhouseAccess(target.config as ClickHouseConfig, target.secret as ClickHouseSecret);
      const limits: Record<string, string | number> = { readonly: 2, max_execution_time: 30, limit, max_result_rows: limit, result_overflow_mode: 'break', max_memory_usage: await memoryCap(access) };
      let result: QueryResult<Record<string, unknown>>;
      try {
        result = await underConstraints(access, checked.statement, limits);
      } catch (error) {
        if (isUnknownSetting(error, 'limit')) {
          const older = Object.fromEntries(Object.entries(limits).filter(([key]) => key !== 'limit'));
          result = await underConstraints(access, checked.statement, older);
        } else if (isReadonlyProfile(error)) {
          result = await chQuery<Record<string, unknown>>(access, checked.statement, { timeoutMs: 35_000 });
        } else {
          throw error;
        }
      }
      const rows = result.rows.slice(0, limit);
      const before = result.rowsBeforeLimit;
      return { type: 'table', columns: columnsOf(result), rows, truncated: result.rows.length > limit || (before !== null && before > rows.length) };
    }
    case 'ch.processes':
      return read(
        target,
        `SELECT query_id, user, round(elapsed, 2) AS elapsed, read_rows, read_bytes, written_rows, memory_usage, peak_memory_usage, query_kind, query
         FROM system.processes WHERE query_id != queryID() ORDER BY elapsed DESC`,
        { read_bytes: BYTES, memory_usage: BYTES, peak_memory_usage: BYTES, elapsed: 'seconds', query: 'code', query_id: 'code' },
      );
    case 'ch.queries': {
      const status = params.status ?? 'slow';
      const filter =
        status === 'failed'
          ? `type IN ('ExceptionBeforeStart', 'ExceptionWhileProcessing')`
          : status === 'slow'
            ? `type = 'QueryFinish' AND query_duration_ms >= {min_ms:UInt64}`
            : `type != 'QueryStart'`;
      return read(
        target,
        `SELECT event_time, type, query_duration_ms, read_rows, read_bytes, result_rows, memory_usage, user, exception_code, exception, query, query_id
         FROM system.query_log
         WHERE event_time > now() - toIntervalMinute({minutes:UInt32}) AND ${filter}
         ORDER BY event_time DESC LIMIT {limit:UInt32}`,
        { read_bytes: BYTES, memory_usage: BYTES, query_duration_ms: 'ms', query: 'code', exception: 'code', query_id: 'code' },
        { min_ms: params.minMs ?? '1000', minutes: params.minutes ?? '60', limit: String(limit) },
      );
    }
    case 'ch.query': {
      const queryId = String(params.queryId ?? '').trim();
      if (!queryId) throw new Error('explorer.error.required');
      const running = await read(target, `SELECT * FROM system.processes WHERE query_id = {id:String}`, {}, { id: queryId });
      const logged = await read(target, `SELECT * FROM system.query_log WHERE query_id = {id:String} ORDER BY event_time_microseconds DESC LIMIT 10`, {}, { id: queryId });
      const rowsOf = (result: ExplorerResult) => (result.type === 'table' ? result.rows : []);
      if (!rowsOf(running).length && !rowsOf(logged).length) throw new Error(`No query ${queryId} is running or in system.query_log; the log is flushed every few seconds and kept for its TTL.`);
      return { type: 'json', value: { running: rowsOf(running)[0] ?? null, log: rowsOf(logged) } };
    }
    case 'ch.merges':
      return read(
        target,
        `SELECT database, table, round(elapsed, 1) AS elapsed, round(progress * 100, 1) AS progress_pct, num_parts, result_part_name, total_size_bytes_compressed, memory_usage, is_mutation, merge_type
         FROM system.merges ORDER BY elapsed DESC`,
        { elapsed: 'seconds', progress_pct: 'percent', total_size_bytes_compressed: BYTES, memory_usage: BYTES },
      );
    case 'ch.tables':
      return read(
        target,
        `SELECT p.database AS database, p.table AS table, t.engine AS engine, p.rows AS rows, p.bytes_on_disk AS bytes_on_disk, p.compressed AS compressed, p.uncompressed AS uncompressed,
                round(p.uncompressed / nullIf(p.compressed, 0), 2) AS ratio, p.parts AS parts, p.last_modified AS last_modified
         FROM (SELECT database, table, sum(rows) AS rows, sum(bytes_on_disk) AS bytes_on_disk, sum(data_compressed_bytes) AS compressed, sum(data_uncompressed_bytes) AS uncompressed, count() AS parts, max(modification_time) AS last_modified
               FROM system.parts WHERE active GROUP BY database, table) AS p
         LEFT JOIN system.tables AS t ON t.database = p.database AND t.name = p.table
         ORDER BY bytes_on_disk DESC LIMIT {limit:UInt32}`,
        { bytes_on_disk: BYTES, compressed: BYTES, uncompressed: BYTES, database: 'code', table: 'code' },
        { limit: String(limit) },
      );
    case 'ch.columns':
      return read(
        target,
        `SELECT name, type, data_compressed_bytes, data_uncompressed_bytes, round(data_uncompressed_bytes / nullIf(data_compressed_bytes, 0), 2) AS ratio, compression_codec, is_in_primary_key, is_in_sorting_key
         FROM system.columns WHERE database = {database:String} AND table = {table:String} ORDER BY data_compressed_bytes DESC`,
        { data_compressed_bytes: BYTES, data_uncompressed_bytes: BYTES, name: 'code', type: 'code' },
        { database: params.database, table: params.table },
      );
    case 'ch.parts':
      return read(
        target,
        `SELECT partition, name, rows, bytes_on_disk, modification_time, level, marks
         FROM system.parts WHERE active AND database = {database:String} AND table = {table:String} ORDER BY modification_time DESC LIMIT {limit:UInt32}`,
        { bytes_on_disk: BYTES, name: 'code', partition: 'code' },
        { database: params.database, table: params.table, limit: String(limit) },
      );
    case 'ch.mutations':
      return read(
        target,
        `SELECT database, table, mutation_id, command, create_time, parts_to_do, latest_failed_part, latest_fail_time, latest_fail_reason
         FROM system.mutations WHERE NOT is_done ORDER BY create_time`,
        { command: 'code', latest_fail_reason: 'code' },
      );
    case 'ch.disks':
      return read(target, 'SELECT * FROM system.disks', { free_space: BYTES, total_space: BYTES, unreserved_space: BYTES, keep_free_space: BYTES });
    case 'ch.replicas':
      return read(
        target,
        `SELECT database, table, is_leader, is_readonly, is_session_expired, absolute_delay, queue_size, inserts_in_queue, merges_in_queue, active_replicas, total_replicas, last_queue_update
         FROM system.replicas ORDER BY absolute_delay DESC, queue_size DESC`,
        { absolute_delay: 'seconds' },
      );
    case 'ch.replication_queue':
      return read(
        target,
        `SELECT database, table, replica_name, type, create_time, num_tries, num_postponed, postpone_reason, last_exception
         FROM system.replication_queue ORDER BY create_time LIMIT 500`,
        { last_exception: 'code', postpone_reason: 'code' },
      );
    case 'ch.clusters': {
      const name = (target.config as ClickHouseConfig).cluster;
      return name ? read(target, 'SELECT * FROM system.clusters WHERE cluster = {cluster:String}', {}, { cluster: name }) : read(target, 'SELECT * FROM system.clusters');
    }
    case 'ch.errors':
      return read(target, 'SELECT name, code, value, last_error_time, last_error_message FROM system.errors ORDER BY last_error_time DESC', { last_error_message: 'code', name: 'code' });
    case 'ch.settings': {
      const session = await read(target, `SELECT 'session' AS scope, name, value, description FROM system.settings WHERE changed ORDER BY name`, { value: 'code', name: 'code' });
      const server = await read(target, `SELECT 'server' AS scope, name, value, description FROM system.server_settings WHERE changed ORDER BY name`, { value: 'code', name: 'code' }).catch(() => null);
      if (session.type !== 'table') return session;
      return { ...session, rows: [...(server?.type === 'table' ? server.rows : []), ...session.rows] };
    }
    default:
      throw new Error(`Unknown ClickHouse query ${id}`);
  }
}
