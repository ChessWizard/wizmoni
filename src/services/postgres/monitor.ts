import type pg from 'pg';
import type { PostgresCounterSet, PostgresSlowPart, PostgresSnapshot, PostgresStandby, PostgresSlot } from '@/core/postgres/derive';
import type { PostgresConfig, PostgresSecret } from '@/core/resources/kinds';
import { postgresAccess, withClient } from './client';

const SLOW_EVERY_MS = 5 * 60_000;

export const POSTGRES_SETTINGS = [
  'shared_buffers',
  'effective_cache_size',
  'work_mem',
  'maintenance_work_mem',
  'max_connections',
  'max_wal_size',
  'checkpoint_timeout',
  'wal_level',
  'max_wal_senders',
  'max_replication_slots',
  'synchronous_commit',
  'autovacuum',
  'autovacuum_max_workers',
  'autovacuum_freeze_max_age',
  'statement_timeout',
  'idle_in_transaction_session_timeout',
  'log_min_duration_statement',
  'logging_collector',
  'log_destination',
  'shared_preload_libraries',
  'timezone',
];

interface Carry {
  slow: PostgresSlowPart | null;
  ownTransactions: number;
}

const carries = new Map<string, Carry>();

const num = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

async function optional<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await work();
  } catch {
    return fallback;
  }
}

async function readSlow(client: pg.Client, versionNum: number, count: () => void): Promise<PostgresSlowPart> {
  count();
  const databases = await optional(async () => {
    const result = await client.query(
      `SELECT d.datname AS name,
              CASE WHEN has_database_privilege(d.datname, 'CONNECT') THEN pg_database_size(d.datname) END::float8 AS bytes,
              coalesce(s.numbackends, 0)::int AS backends,
              age(d.datfrozenxid)::float8 AS frozen
         FROM pg_database d LEFT JOIN pg_stat_database s ON s.datid = d.oid
        WHERE NOT d.datistemplate
        ORDER BY 2 DESC NULLS LAST`,
    );
    return result.rows.map((row) => ({ name: String(row.name), bytes: num(row.bytes) ?? 0, backends: Number(row.backends), frozenAge: num(row.frozen) ?? 0 }));
  }, []);
  count();
  const tables = await optional(async () => {
    const result = await client.query(
      `SELECT current_database() AS db, schemaname, relname, n_live_tup::float8 AS live, n_dead_tup::float8 AS dead,
              pg_total_relation_size(relid)::float8 AS bytes, coalesce(seq_scan, 0)::float8 AS seq, coalesce(idx_scan, 0)::float8 AS idx,
              last_autovacuum::text AS vacuumed, last_autoanalyze::text AS analyzed
         FROM pg_stat_user_tables
        ORDER BY pg_total_relation_size(relid) DESC
        LIMIT 30`,
    );
    return result.rows.map((row) => ({
      database: String(row.db),
      schema: String(row.schemaname),
      name: String(row.relname),
      liveRows: num(row.live) ?? 0,
      deadRows: num(row.dead) ?? 0,
      bytes: num(row.bytes) ?? 0,
      seqScan: num(row.seq) ?? 0,
      idxScan: num(row.idx) ?? 0,
      lastAutovacuum: row.vacuumed ?? null,
      lastAutoanalyze: row.analyzed ?? null,
    }));
  }, []);
  count();
  const statements = await optional(async () => {
    const installed = await client.query(`SELECT 1 FROM pg_extension WHERE extname = 'pg_stat_statements'`);
    if (!installed.rowCount) return null;
    count();
    const total = versionNum >= 130_000 ? 'total_exec_time' : 'total_time';
    const mean = versionNum >= 130_000 ? 'mean_exec_time' : 'mean_time';
    const result = await client.query(`SELECT query, calls::float8 AS calls, ${total}::float8 AS total, ${mean}::float8 AS mean, rows::float8 AS rows FROM pg_stat_statements ORDER BY ${total} DESC LIMIT 15`);
    return result.rows.map((row) => ({ query: String(row.query ?? ''), calls: num(row.calls) ?? 0, totalMs: num(row.total) ?? 0, meanMs: num(row.mean) ?? 0, rows: num(row.rows) ?? 0 }));
  }, null);
  count();
  const settings = await optional(async () => {
    const result = await client.query(`SELECT name, current_setting(name) AS value FROM pg_settings WHERE name = ANY($1)`, [POSTGRES_SETTINGS]);
    return Object.fromEntries(result.rows.map((row) => [String(row.name), String(row.value)]));
  }, {});
  return { at: Date.now(), databases, tables, statements, settings };
}

export async function collectPostgres(resourceId: string, config: PostgresConfig, secret: PostgresSecret): Promise<PostgresSnapshot> {
  const carry = carries.get(resourceId) ?? { slow: null, ownTransactions: 0 };
  carries.set(resourceId, carry);
  const access = postgresAccess(config, secret);
  const started = Date.now();
  return withClient(access, async (client) => {
    const count = () => {
      carry.ownTransactions += 1;
    };
    const atRead = carry.ownTransactions;
    count();
    const stats = (
      await client.query(
        `SELECT sum(xact_commit)::float8 AS commits, sum(xact_rollback)::float8 AS rollbacks, sum(blks_read)::float8 AS blocks_read, sum(blks_hit)::float8 AS blocks_hit,
                sum(tup_returned)::float8 AS returned, sum(tup_fetched)::float8 AS fetched, sum(tup_inserted)::float8 AS inserted, sum(tup_updated)::float8 AS updated,
                sum(tup_deleted)::float8 AS deleted, sum(conflicts)::float8 AS conflicts, sum(deadlocks)::float8 AS deadlocks, sum(temp_bytes)::float8 AS temp_bytes,
                sum(temp_files)::float8 AS temp_files
           FROM pg_stat_database`,
      )
    ).rows[0];
    count();
    const head = (
      await client.query(
        `SELECT version() AS version,
                current_setting('server_version_num')::int AS num,
                extract(epoch FROM now() - pg_postmaster_start_time())::float8 AS uptime,
                pg_is_in_recovery() AS recovery,
                current_database() AS db,
                current_setting('max_connections')::int AS max_conn,
                current_setting('superuser_reserved_connections')::int AS su_reserved,
                coalesce(current_setting('reserved_connections', true), '0')::int AS reserved,
                (SELECT max(age(datfrozenxid)) FROM pg_database)::float8 AS frozen`,
      )
    ).rows[0];
    const latencyMs = Date.now() - started;
    const versionNum = Number(head.num);
    if (versionNum < 100_000) throw new Error(`PostgreSQL ${String(head.version).split(' ')[1] ?? versionNum} is older than 10, which wizmoni does not read.`);
    const recovery = Boolean(head.recovery);

    if (!carry.slow || Date.now() - carry.slow.at >= SLOW_EVERY_MS) carry.slow = await readSlow(client, versionNum, count);

    count();
    const wal = versionNum >= 140_000 ? await optional(async () => num((await client.query(`SELECT wal_bytes::float8 AS bytes FROM pg_stat_wal`)).rows[0]?.bytes), null) : null;
    count();
    const checkpoints = await optional(async () => {
      const row = (
        await client.query(
          versionNum >= 170_000
            ? `SELECT num_timed::float8 AS timed, num_requested::float8 AS requested FROM pg_stat_checkpointer`
            : `SELECT checkpoints_timed::float8 AS timed, checkpoints_req::float8 AS requested FROM pg_stat_bgwriter`,
        )
      ).rows[0];
      return { timed: num(row?.timed), requested: num(row?.requested) };
    }, { timed: null, requested: null });
    count();
    const sessions = (
      await client.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE state = 'active')::int AS active,
                count(*) FILTER (WHERE state = 'idle')::int AS idle,
                count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_tx,
                count(*) FILTER (WHERE state = 'idle in transaction (aborted)')::int AS idle_tx_aborted,
                count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS waiting,
                max(extract(epoch FROM now() - query_start)) FILTER (WHERE state = 'active')::float8 AS longest_query,
                max(extract(epoch FROM now() - xact_start))::float8 AS longest_tx,
                max(extract(epoch FROM now() - state_change)) FILTER (WHERE state LIKE 'idle in transaction%')::float8 AS oldest_idle_tx
           FROM pg_stat_activity
          WHERE backend_type = 'client backend' AND pid <> pg_backend_pid()`,
      )
    ).rows[0];

    let standbys: PostgresStandby[] = [];
    let receiver: PostgresSnapshot['receiver'] = null;
    let replayDelaySec: number | null = null;
    let replayLagBytes: number | null = null;
    if (!recovery) {
      count();
      standbys = await optional(async () => {
        const result = await client.query(
          `SELECT application_name, client_addr::text AS address, state, sync_state,
                  pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)::float8 AS lag_bytes,
                  extract(epoch FROM replay_lag)::float8 AS replay_lag
             FROM pg_stat_replication`,
        );
        return result.rows.map((row) => ({
          name: String(row.application_name || row.address || 'standby'),
          address: row.address ?? null,
          state: String(row.state ?? ''),
          syncState: String(row.sync_state ?? ''),
          lagBytes: num(row.lag_bytes),
          replayLagSec: num(row.replay_lag),
        }));
      }, []);
    } else {
      count();
      const row = await optional(
        async () =>
          (
            await client.query(
              `SELECT CASE WHEN pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() THEN 0
                           ELSE extract(epoch FROM now() - pg_last_xact_replay_timestamp()) END::float8 AS delay,
                      pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn())::float8 AS lag_bytes,
                      (SELECT status FROM pg_stat_wal_receiver LIMIT 1) AS status,
                      ${versionNum >= 110_000 ? '(SELECT sender_host FROM pg_stat_wal_receiver LIMIT 1)' : 'NULL::text'} AS sender`,
            )
          ).rows[0],
        null,
      );
      if (row) {
        replayDelaySec = num(row.delay);
        replayLagBytes = num(row.lag_bytes);
        receiver = { status: row.status ? String(row.status) : 'stopped', senderHost: row.sender ?? null };
      }
    }
    count();
    const slots: PostgresSlot[] = await optional(async () => {
      const result = await client.query(
        `SELECT slot_name, slot_type, active,
                CASE WHEN pg_is_in_recovery() THEN NULL ELSE pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn) END::float8 AS retained,
                ${versionNum >= 130_000 ? 'wal_status' : 'NULL::text'} AS wal_status
           FROM pg_replication_slots`,
      );
      return result.rows.map((row) => ({ name: String(row.slot_name), type: String(row.slot_type), active: Boolean(row.active), retainedBytes: num(row.retained), walStatus: row.wal_status ?? null }));
    }, []);

    const counters: PostgresCounterSet = {
      commits: num(stats.commits) ?? 0,
      rollbacks: num(stats.rollbacks) ?? 0,
      blocksRead: num(stats.blocks_read) ?? 0,
      blocksHit: num(stats.blocks_hit) ?? 0,
      rowsReturned: num(stats.returned) ?? 0,
      rowsFetched: num(stats.fetched) ?? 0,
      rowsInserted: num(stats.inserted) ?? 0,
      rowsUpdated: num(stats.updated) ?? 0,
      rowsDeleted: num(stats.deleted) ?? 0,
      conflicts: num(stats.conflicts) ?? 0,
      deadlocks: num(stats.deadlocks) ?? 0,
      tempBytes: num(stats.temp_bytes) ?? 0,
      tempFiles: num(stats.temp_files) ?? 0,
      walBytes: wal,
      checkpointsTimed: checkpoints.timed,
      checkpointsRequested: checkpoints.requested,
    };

    return {
      at: Date.now(),
      latencyMs,
      version: String(head.version).split(' on ')[0].replace(/^PostgreSQL\s+/, '').split(' ')[0],
      versionNum,
      uptimeSec: num(head.uptime) ?? 0,
      inRecovery: recovery,
      database: String(head.db),
      maxConnections: Number(head.max_conn),
      reservedConnections: Number(head.su_reserved) + Number(head.reserved),
      counters,
      sessions: {
        total: Number(sessions.total),
        active: Number(sessions.active),
        idle: Number(sessions.idle),
        idleInTransaction: Number(sessions.idle_tx),
        idleInTransactionAborted: Number(sessions.idle_tx_aborted),
        waitingOnLocks: Number(sessions.waiting),
        longestQuerySec: num(sessions.longest_query),
        longestTransactionSec: num(sessions.longest_tx),
        oldestIdleInTransactionSec: num(sessions.oldest_idle_tx),
      },
      standbys,
      slots,
      receiver,
      replayDelaySec,
      replayLagBytes,
      maxFrozenAge: num(head.frozen) ?? 0,
      slow: carry.slow,
      own: { atRead, total: carry.ownTransactions },
    };
  });
}

export function forgetPostgres(resourceId: string): void {
  carries.delete(resourceId);
}
