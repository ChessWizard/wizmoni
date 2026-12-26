import type { FieldDef } from 'pg';
import type { ColumnUnit, ExplorerColumn, ExplorerResult } from '@/core/explorer/catalog';
import { postgresReadOnlyStatement } from '@/core/postgres/sql';
import type { PostgresConfig, PostgresSecret } from '@/core/resources/kinds';
import { maskPayload } from '@/core/zitadel/events';
import type { Reachable } from '@/services/hosts/access';
import { pgQuery, pgReadOnly, postgresAccess } from '@/services/postgres/client';
import { POSTGRES_SETTINGS } from '@/services/postgres/monitor';

const NUMBER_TYPES = new Set([20, 21, 23, 26, 700, 701, 1700]);
const TIME_TYPES = new Set([1082, 1114, 1184]);

function unitOf(field: FieldDef): ColumnUnit | undefined {
  if (NUMBER_TYPES.has(field.dataTypeID)) return 'number';
  if (TIME_TYPES.has(field.dataTypeID)) return 'time';
  if (field.dataTypeID === 16) return 'bool';
  return undefined;
}

function columnsOf(fields: FieldDef[], units: Record<string, ColumnUnit> = {}): ExplorerColumn[] {
  return fields.map((field) => ({ key: field.name, unit: units[field.name] ?? unitOf(field) }));
}

function plain(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => {
        if (value instanceof Date) return [key, value.toISOString()];
        if (Buffer.isBuffer(value)) return [key, `\\x${value.toString('hex')}`];
        if (typeof value === 'bigint') return [key, value.toString()];
        return [key, value];
      }),
    ),
  );
}

function accessOf(target: Reachable, database?: string) {
  return postgresAccess(target.config as PostgresConfig, target.secret as PostgresSecret, database?.trim() || undefined);
}

async function read(target: Reachable, sql: string, values: unknown[] = [], units: Record<string, ColumnUnit> = {}, database?: string): Promise<ExplorerResult> {
  const result = await pgQuery(accessOf(target, database), sql, values, 30_000);
  return { type: 'table', columns: columnsOf(result.fields, units), rows: plain(result.rows) };
}

async function eventstoreDatabase(target: Reachable): Promise<string | undefined> {
  for (const database of [undefined, 'zitadel']) {
    const found = await pgQuery<{ found: boolean }>(accessOf(target, database), `SELECT to_regclass('eventstore.events2') IS NOT NULL AS found`).catch(() => null);
    if (found?.rows[0]?.found) return database;
  }
  throw new Error('explorer.error.eventstore');
}

const SECONDS = 'seconds' as const;
const BYTES = 'bytes' as const;

export async function postgresQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const limit = Math.max(1, Math.min(10_000, Number(params.limit ?? 200) || 200));
  switch (id) {
    case 'pg.sql': {
      const checked = postgresReadOnlyStatement(params.sql ?? '');
      if (!checked.ok) throw new Error(checked.reason);
      const result = await pgReadOnly(accessOf(target, params.database), checked.statement, { limit, timeoutMs: 30_000, cursor: checked.cursor, workMem: '64MB' });
      return { type: 'table', columns: columnsOf(result.fields), rows: plain(result.rows), truncated: result.truncated };
    }
    case 'pg.activity': {
      const state = params.state && params.state !== 'all' ? params.state : null;
      return read(
        target,
        `SELECT pid, usename AS user, datname AS database, application_name AS application, client_addr::text AS client, state,
                wait_event_type, wait_event,
                extract(epoch FROM now() - query_start)::float8 AS query_sec,
                extract(epoch FROM now() - xact_start)::float8 AS transaction_sec,
                extract(epoch FROM now() - state_change)::float8 AS state_sec,
                pg_blocking_pids(pid) AS blocked_by, query
           FROM pg_stat_activity
          WHERE backend_type = 'client backend' AND pid <> pg_backend_pid() AND ($1::text IS NULL OR state = $1)
          ORDER BY (state = 'idle'), query_start NULLS LAST
          LIMIT $2`,
        [state, limit],
        { query_sec: SECONDS, transaction_sec: SECONDS, state_sec: SECONDS, pid: 'code' },
      );
    }
    case 'pg.zt_events': {
      const type = (params.type ?? '').trim();
      const pattern = type.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '%');
      const result = await pgQuery(
        accessOf(target, await eventstoreDatabase(target)),
        `SELECT created_at, event_type, aggregate_type, aggregate_id, creator, owner, "sequence", instance_id, payload
           FROM eventstore.events2
          WHERE created_at >= now() - make_interval(mins => $1::int) AND ($2 = '' OR event_type LIKE $2) AND ($3 = '' OR aggregate_id = $3)
          ORDER BY created_at DESC, "sequence" DESC LIMIT $4`,
        [Number(params.minutes ?? 60), pattern, (params.aggregate ?? '').trim(), limit],
        30_000,
      );
      return { type: 'table', columns: columnsOf(result.fields, { event_type: 'code', aggregate_id: 'code', creator: 'code', owner: 'code', instance_id: 'code', payload: 'code' }), rows: plain(result.rows).map((row) => ({ ...row, payload: maskPayload(row.payload) })), truncated: result.rows.length >= limit };
    }
    case 'pg.zt_activity':
      return read(
        target,
        `SELECT event_type, count(*) AS events, count(DISTINCT aggregate_id) AS objects, min(created_at) AS first_at, max(created_at) AS last_at
           FROM eventstore.events2 WHERE created_at >= now() - make_interval(mins => $1::int) GROUP BY event_type ORDER BY events DESC`,
        [Number(params.minutes ?? 1440)],
        { event_type: 'code' },
        await eventstoreDatabase(target),
      );
    case 'pg.zt_projections':
      return read(
        target,
        `SELECT projection_name, instance_id, last_updated, extract(epoch FROM now() - last_updated)::float8 AS updated_ago, event_date AS last_event_at, aggregate_type, aggregate_id, "sequence"
           FROM projections.current_states ORDER BY last_updated NULLS FIRST, projection_name`,
        [],
        { projection_name: 'code', instance_id: 'code', aggregate_id: 'code', updated_ago: SECONDS },
        await eventstoreDatabase(target),
      );
    case 'pg.zt_failed':
      return read(
        target,
        `SELECT projection_name, failure_count, last_failed, error, aggregate_type, aggregate_id, event_creation_date, failed_sequence, instance_id
           FROM projections.failed_events2 ORDER BY last_failed DESC NULLS LAST LIMIT $1`,
        [limit],
        { projection_name: 'code', aggregate_id: 'code', instance_id: 'code', error: 'code' },
        await eventstoreDatabase(target),
      );
    case 'pg.session': {
      const pid = Number(params.pid);
      if (!Number.isInteger(pid) || pid <= 0) throw new Error('explorer.error.number');
      const access = accessOf(target);
      const session = await pgQuery(
        access,
        `SELECT pid, usename AS user, datname AS database, application_name AS application, client_addr::text AS client, client_port, backend_type,
                backend_start, xact_start, query_start, state_change, state, wait_event_type, wait_event,
                backend_xid::text AS xid, backend_xmin::text AS xmin, pg_blocking_pids(pid) AS blocked_by, query
           FROM pg_stat_activity WHERE pid = $1`,
        [pid],
      );
      if (!session.rows.length) throw new Error(`No session with pid ${pid}; it has ended.`);
      const blocking = await pgQuery(access, `SELECT pid, usename AS user, state, extract(epoch FROM now() - query_start)::float8 AS waiting_sec, query FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [pid]);
      const locks = await pgQuery(
        access,
        `SELECT locktype, mode, granted, relation::regclass::text AS relation, transactionid::text AS transaction, virtualxid, page, tuple, fastpath
           FROM pg_locks WHERE pid = $1 ORDER BY granted, locktype`,
        [pid],
      );
      return { type: 'json', value: { session: plain(session.rows)[0], blocks: plain(blocking.rows), locks: plain(locks.rows) } };
    }
    case 'pg.statement': {
      const access = accessOf(target, params.database);
      const installed = await pgQuery(access, `SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'`);
      if (!installed.rows.length) throw new Error('pg_stat_statements is not installed in this database.');
      const result = await pgQuery(
        access,
        `SELECT d.datname AS database, r.rolname AS user, s.* FROM pg_stat_statements s
           LEFT JOIN pg_database d ON d.oid = s.dbid LEFT JOIN pg_roles r ON r.oid = s.userid
          WHERE s.queryid::text = $1`,
        [String(params.queryid ?? '').trim()],
      );
      if (!result.rows.length) throw new Error(`No statement with queryid ${params.queryid}; its statistics may have been reset.`);
      const rows = plain(result.rows);
      return { type: 'json', value: rows.length === 1 ? rows[0] : rows };
    }
    case 'pg.setting': {
      const result = await pgQuery(accessOf(target), `SELECT * FROM pg_settings WHERE name = $1`, [String(params.setting ?? '').trim()]);
      if (!result.rows.length) throw new Error(`No setting named ${params.setting}.`);
      return { type: 'json', value: plain(result.rows)[0] };
    }
    case 'pg.locks':
      return read(
        target,
        `SELECT waiting.pid AS waiting_pid, waiting.usename AS waiting_user, extract(epoch FROM now() - waiting.query_start)::float8 AS waiting_sec,
                waiting.wait_event_type, waiting.wait_event, blocker.pid AS blocking_pid, blocker.usename AS blocking_user, blocker.state AS blocking_state,
                extract(epoch FROM now() - blocker.xact_start)::float8 AS blocking_tx_sec, waiting.query AS waiting_query, blocker.query AS blocking_query
           FROM pg_stat_activity waiting
           JOIN LATERAL unnest(pg_blocking_pids(waiting.pid)) AS blocking(pid) ON true
           JOIN pg_stat_activity blocker ON blocker.pid = blocking.pid
          ORDER BY waiting.query_start
          LIMIT $1`,
        [limit],
        { waiting_sec: SECONDS, blocking_tx_sec: SECONDS, waiting_pid: 'code', blocking_pid: 'code' },
      );
    case 'pg.statements': {
      const access = accessOf(target, params.database);
      const installed = await pgQuery(access, `SELECT extversion FROM pg_extension WHERE extname = 'pg_stat_statements'`);
      if (!installed.rows.length) {
        return { type: 'table', columns: [], rows: [], note: 'pg_stat_statements is not installed in this database. Add it to shared_preload_libraries, restart, then run CREATE EXTENSION pg_stat_statements.' };
      }
      const version = Number((await pgQuery<{ num: string }>(access, `SELECT current_setting('server_version_num') AS num`)).rows[0]?.num ?? 0);
      const total = version >= 130_000 ? 'total_exec_time' : 'total_time';
      const mean = version >= 130_000 ? 'mean_exec_time' : 'mean_time';
      const order = { total: total, mean: mean, calls: 'calls', rows: 'rows', temp: 'temp_blks_written', read: 'shared_blks_read' }[params.sort ?? 'total'] ?? total;
      return read(
        target,
        `SELECT s.queryid::text AS queryid, d.datname AS database, r.rolname AS user, s.calls, round(s.${total}::numeric, 1)::float8 AS total_ms,
                round(s.${mean}::numeric, 2)::float8 AS mean_ms, s.rows,
                round(100.0 * s.shared_blks_hit / nullif(s.shared_blks_hit + s.shared_blks_read, 0), 2)::float8 AS cache_hit_pct,
                s.temp_blks_written, s.query
           FROM pg_stat_statements s
           LEFT JOIN pg_database d ON d.oid = s.dbid
           LEFT JOIN pg_roles r ON r.oid = s.userid
          ORDER BY s.${order} DESC
          LIMIT $1`,
        [limit],
        { total_ms: 'ms', mean_ms: 'ms', cache_hit_pct: 'percent', queryid: 'code' },
        params.database,
      );
    }
    case 'pg.databases':
      return read(
        target,
        `SELECT d.datname AS database, pg_get_userbyid(d.datdba) AS owner, pg_encoding_to_char(d.encoding) AS encoding,
                CASE WHEN has_database_privilege(d.datname, 'CONNECT') THEN pg_database_size(d.datname) END AS bytes,
                s.numbackends AS backends, s.xact_commit AS commits, s.xact_rollback AS rollbacks,
                round(100.0 * s.blks_hit / nullif(s.blks_hit + s.blks_read, 0), 2)::float8 AS cache_hit_pct,
                s.deadlocks, s.conflicts, s.temp_bytes, age(d.datfrozenxid) AS xid_age, s.stats_reset
           FROM pg_database d LEFT JOIN pg_stat_database s ON s.datid = d.oid
          WHERE NOT d.datistemplate
          ORDER BY 4 DESC NULLS LAST`,
        [],
        { bytes: BYTES, temp_bytes: BYTES, cache_hit_pct: 'percent' },
      );
    case 'pg.tables':
      return read(
        target,
        `SELECT schemaname AS schema, relname AS table, n_live_tup AS live_rows, n_dead_tup AS dead_rows,
                round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1)::float8 AS dead_pct,
                pg_total_relation_size(relid) AS total_bytes, pg_relation_size(relid) AS table_bytes, pg_indexes_size(relid) AS index_bytes,
                seq_scan, idx_scan, n_tup_ins AS inserted, n_tup_upd AS updated, n_tup_del AS deleted,
                last_autovacuum, last_vacuum, last_autoanalyze, autovacuum_count
           FROM pg_stat_user_tables
          ORDER BY pg_total_relation_size(relid) DESC
          LIMIT $1`,
        [limit],
        { total_bytes: BYTES, table_bytes: BYTES, index_bytes: BYTES, dead_pct: 'percent' },
        params.database,
      );
    case 'pg.columns':
      return read(
        target,
        `SELECT a.attnum AS position, a.attname AS column, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
                pg_get_expr(d.adbin, d.adrelid) AS default, s.null_frac, s.n_distinct, s.avg_width
           FROM pg_attribute a
           JOIN pg_class c ON c.oid = a.attrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
           LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
           LEFT JOIN pg_stats s ON s.schemaname = n.nspname AND s.tablename = c.relname AND s.attname = a.attname
          WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
          ORDER BY a.attnum`,
        [params.schema ?? 'public', params.table ?? ''],
        {},
        params.database,
      );
    case 'pg.indexes':
      return read(
        target,
        `SELECT s.schemaname AS schema, s.relname AS table, s.indexrelname AS index, pg_relation_size(s.indexrelid) AS bytes,
                s.idx_scan AS scans, s.idx_tup_read AS tuples_read, i.indisunique AS unique, i.indisprimary AS primary, NOT i.indisvalid AS invalid,
                pg_get_indexdef(s.indexrelid) AS definition
           FROM pg_stat_user_indexes s JOIN pg_index i ON i.indexrelid = s.indexrelid
          WHERE ($1::text = '' OR s.relname = $1)
          ORDER BY (s.idx_scan = 0 AND NOT i.indisunique) DESC, pg_relation_size(s.indexrelid) DESC
          LIMIT $2`,
        [params.table ?? '', limit],
        { bytes: BYTES },
        params.database,
      );
    case 'pg.vacuum':
      return read(
        target,
        `SELECT p.pid, p.datname AS database, p.relid::regclass::text AS table, p.phase,
                extract(epoch FROM now() - a.xact_start)::float8 AS running_sec,
                round(100.0 * p.heap_blks_scanned / nullif(p.heap_blks_total, 0), 1)::float8 AS scanned_pct,
                round(100.0 * p.heap_blks_vacuumed / nullif(p.heap_blks_total, 0), 1)::float8 AS vacuumed_pct, a.query
           FROM pg_stat_progress_vacuum p LEFT JOIN pg_stat_activity a ON a.pid = p.pid`,
        [],
        { running_sec: SECONDS, scanned_pct: 'percent', vacuumed_pct: 'percent', pid: 'code' },
      );
    case 'pg.wraparound':
      return read(
        target,
        `SELECT datname AS database, age(datfrozenxid) AS xid_age,
                round(100.0 * age(datfrozenxid) / 2147483648, 2)::float8 AS toward_wraparound_pct,
                current_setting('autovacuum_freeze_max_age')::bigint AS autovacuum_freeze_max_age,
                mxid_age(datminmxid) AS multixact_age
           FROM pg_database
          ORDER BY age(datfrozenxid) DESC`,
        [],
        { toward_wraparound_pct: 'percent' },
      );
    case 'pg.replication': {
      const access = accessOf(target);
      const recovery = (await pgQuery<{ recovery: boolean }>(access, 'SELECT pg_is_in_recovery() AS recovery')).rows[0]?.recovery;
      if (recovery) {
        return read(
          target,
          `SELECT status, sender_host, sender_port, slot_name, received_tli, latest_end_time, last_msg_receipt_time,
                  pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn()) AS replay_backlog_bytes,
                  extract(epoch FROM now() - pg_last_xact_replay_timestamp())::float8 AS last_replay_sec
             FROM pg_stat_wal_receiver`,
          [],
          { replay_backlog_bytes: BYTES, last_replay_sec: SECONDS },
        );
      }
      const standbys = await read(
        target,
        `SELECT application_name, client_addr::text AS client, state, sync_state, sync_priority,
                pg_wal_lsn_diff(pg_current_wal_lsn(), sent_lsn) AS send_lag_bytes,
                pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn) AS replay_lag_bytes,
                extract(epoch FROM write_lag)::float8 AS write_lag_sec, extract(epoch FROM flush_lag)::float8 AS flush_lag_sec,
                extract(epoch FROM replay_lag)::float8 AS replay_lag_sec, backend_start
           FROM pg_stat_replication`,
        [],
        { send_lag_bytes: BYTES, replay_lag_bytes: BYTES, write_lag_sec: SECONDS, flush_lag_sec: SECONDS, replay_lag_sec: SECONDS },
      );
      const slots = await read(
        target,
        `SELECT slot_name, slot_type, plugin, database, active, active_pid, pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn) AS retained_bytes,
                restart_lsn::text AS restart_lsn, confirmed_flush_lsn::text AS confirmed_flush_lsn
           FROM pg_replication_slots`,
        [],
        { retained_bytes: BYTES },
      );
      if (standbys.type !== 'table' || slots.type !== 'table') return standbys;
      return { type: 'json', value: { standbys: standbys.rows, slots: slots.rows } };
    }
    case 'pg.settings':
      return read(
        target,
        `SELECT name, setting, unit, source, pending_restart, short_desc AS description
           FROM pg_settings
          WHERE ($1::text = '' AND (name = ANY($2) OR source NOT IN ('default', 'override'))) OR ($1::text <> '' AND name ILIKE '%' || $1 || '%')
          ORDER BY name`,
        [params.name ?? '', POSTGRES_SETTINGS],
      );
    case 'pg.roles':
      return read(
        target,
        `SELECT rolname AS role, rolsuper AS superuser, rolcreaterole AS create_role, rolcreatedb AS create_db, rolcanlogin AS login,
                rolreplication AS replication, rolbypassrls AS bypass_rls, rolconnlimit AS connection_limit, rolvaliduntil AS valid_until,
                (SELECT count(*) FROM pg_stat_activity a WHERE a.usename = r.rolname) AS sessions
           FROM pg_roles r
          WHERE rolname !~ '^pg_'
          ORDER BY rolname`,
        [],
      );
    default:
      throw new Error(`Unknown query ${id}`);
  }
}
