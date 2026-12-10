import { describe, expect, it } from 'vitest';
import { backupSubject, STRATEGY_OPTIONS, strategiesFor } from '@/core/backups/types';
import { EXPLORER_QUERIES } from '@/core/explorer/catalog';
import { flattenPostgres } from '@/core/metrics/flatten';
import type { PostgresSnapshot } from '@/core/postgres/derive';
import { derivePostgres, XID_LIMIT } from '@/core/postgres/derive';
import { dumpMajor, parsePostgresLog, postgresReadOnlyStatement, restoreCommand } from '@/core/postgres/sql';
import { postgresConfigSchema } from '@/core/resources/kinds';
import { evaluateRules, RULES } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const T0 = Date.UTC(2026, 11, 10, 10, 0, 0);

function snapshot(at: number, patch: Partial<PostgresSnapshot> = {}, counters: Partial<PostgresSnapshot['counters']> = {}): PostgresSnapshot {
  return {
    at,
    latencyMs: 3,
    version: '17.2',
    versionNum: 170002,
    uptimeSec: 3600 + (at - T0) / 1000,
    inRecovery: false,
    database: 'appdb',
    maxConnections: 100,
    reservedConnections: 3,
    counters: {
      commits: 1000,
      rollbacks: 10,
      blocksRead: 100,
      blocksHit: 9900,
      rowsReturned: 5000,
      rowsFetched: 1000,
      rowsInserted: 100,
      rowsUpdated: 50,
      rowsDeleted: 10,
      conflicts: 0,
      deadlocks: 0,
      tempBytes: 0,
      tempFiles: 0,
      walBytes: 1_000_000,
      checkpointsTimed: 10,
      checkpointsRequested: 1,
      ...counters,
    },
    sessions: { total: 20, active: 4, idle: 15, idleInTransaction: 1, idleInTransactionAborted: 0, waitingOnLocks: 0, longestQuerySec: 2, longestTransactionSec: 5, oldestIdleInTransactionSec: 30 },
    standbys: [],
    slots: [],
    receiver: null,
    replayDelaySec: null,
    replayLagBytes: null,
    maxFrozenAge: 200_000_000,
    slow: null,
    own: { atRead: 0, total: 0 },
    ...patch,
  };
}

describe('postgres derive', () => {
  it('turns counters into rates and leaves wizmoni’s own transactions out', () => {
    const first = derivePostgres(snapshot(T0, { own: { atRead: 0, total: 8 } }), null);
    expect(first.derived.load.tps).toBeNull();
    const second = derivePostgres(
      snapshot(T0 + 10_000, { own: { atRead: 8, total: 16 } }, { commits: 1108, rollbacks: 20, blocksRead: 200, blocksHit: 19_800, walBytes: 2_000_000, rowsInserted: 200, rowsUpdated: 100, rowsDeleted: 20 }),
      first.counters,
    ).derived;
    expect(second.load.commitRate).toBeCloseTo(10);
    expect(second.load.rollbackRate).toBeCloseTo(1);
    expect(second.load.tps).toBeCloseTo(11);
    expect(second.load.cacheHit).toBeCloseTo(0.99);
    expect(second.load.walBytesRate).toBeCloseTo(100_000);
    expect(second.load.rowsWrittenRate).toBeCloseTo(16);
    expect(second.connections.usable).toBe(97);
    expect(second.connections.share).toBeCloseTo(20 / 97);
    expect(second.wraparound.share).toBeCloseTo(200_000_000 / XID_LIMIT);
  });

  it('drops rates over a restart instead of reporting a negative or huge jump', () => {
    const first = derivePostgres(snapshot(T0), null);
    const after = derivePostgres(snapshot(T0 + 10_000, { uptimeSec: 5 }, { commits: 3 }), first.counters).derived;
    expect(after.server.restarted).toBe(true);
    expect(after.load.tps).toBeNull();
  });

  it('reads lag from the standbys on a primary and from replay on a standby', () => {
    const primary = derivePostgres(snapshot(T0, { standbys: [{ name: 'replica-1', address: '10.0.0.2', state: 'streaming', syncState: 'async', lagBytes: 4096, replayLagSec: 1.5 }] }), null).derived;
    expect(primary.server.role).toBe('primary');
    expect(primary.replication.maxLagBytes).toBe(4096);
    expect(primary.replication.maxLagSec).toBe(1.5);
    const standby = derivePostgres(snapshot(T0, { inRecovery: true, replayDelaySec: 42, replayLagBytes: 1000, receiver: { status: 'streaming', senderHost: '10.0.0.1' } }), null).derived;
    expect(standby.server.role).toBe('standby');
    expect(standby.replication.maxLagSec).toBe(42);
    const frame = flattenPostgres(standby);
    expect(frame['pg.replication_lag_sec']).toBe(42);
    expect(frame['pg.standbys']).toBeUndefined();
  });
});

describe('postgres read-only console', () => {
  it('runs reading statements and refuses everything that writes or acts on the server', () => {
    expect(postgresReadOnlyStatement('select 1;')).toMatchObject({ ok: true, statement: 'select 1', cursor: true });
    expect(postgresReadOnlyStatement('WITH x AS (SELECT 1) SELECT * FROM x')).toMatchObject({ ok: true });
    expect(postgresReadOnlyStatement('SHOW work_mem')).toMatchObject({ ok: true, cursor: false });
    expect(postgresReadOnlyStatement('EXPLAIN SELECT 1')).toMatchObject({ ok: true, cursor: false });
    expect(postgresReadOnlyStatement("SELECT 'DELETE FROM x; DROP TABLE y'")).toMatchObject({ ok: true });
    expect(postgresReadOnlyStatement('SELECT 1 -- ; drop table x')).toMatchObject({ ok: true });
    for (const sql of [
      'DELETE FROM orders',
      'UPDATE orders SET amount = 0',
      'SELECT 1; DROP TABLE orders',
      'SELECT * INTO copy FROM orders',
      'SELECT * FROM orders FOR UPDATE',
      'SELECT pg_terminate_backend(123)',
      "SELECT pg_read_file('/etc/passwd')",
      'SELECT pg_sleep(100)',
      "SELECT set_config('statement_timeout', '0', false)",
      'EXPLAIN ANALYZE DELETE FROM orders',
      'COPY orders TO STDOUT',
      'VACUUM orders',
    ]) {
      expect(postgresReadOnlyStatement(sql).ok, sql).toBe(false);
    }
  });
});

describe('postgres logs', () => {
  it('parses stderr lines, joins their DETAIL and STATEMENT, and reads jsonlog', () => {
    const text = [
      '2026-12-10 10:00:00.123 UTC [42] ERROR:  duplicate key value violates unique constraint "orders_pkey"',
      '2026-12-10 10:00:00.123 UTC [42] DETAIL:  Key (id)=(1) already exists.',
      '2026-12-10 10:00:00.123 UTC [42] STATEMENT:  INSERT INTO orders VALUES (1)',
      '2026-12-10 10:00:01.000 UTC [1] LOG:  checkpoint starting: time',
      '{"timestamp":"2026-12-10 10:00:02.000 UTC","pid":7,"error_severity":"FATAL","message":"password authentication failed for user \\"x\\""}',
    ].join('\n');
    const lines = parsePostgresLog(text);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ level: 'error', pid: '42', at: Date.UTC(2026, 11, 10, 10, 0, 0, 123) });
    expect(lines[0].text).toContain('DETAIL: Key (id)=(1) already exists.');
    expect(lines[0].text).toContain('STATEMENT: INSERT INTO orders VALUES (1)');
    expect(lines[1]).toMatchObject({ level: 'info', severity: 'LOG' });
    expect(lines[2]).toMatchObject({ level: 'error', severity: 'FATAL', pid: '7', at: Date.UTC(2026, 11, 10, 10, 0, 2) });
  });
});

describe('postgres backups', () => {
  it('offers pg_dump for every PostgreSQL resource, and the host strategies where it runs', () => {
    expect(strategiesFor(backupSubject('postgres', postgresConfigSchema.parse({ address: 'db' })))).toEqual(['postgres-dump']);
    expect(strategiesFor(backupSubject('postgres', postgresConfigSchema.parse({ address: 'db', host: 'docker', docker: { container: 'pg', composeProject: '', composeService: '' } })))).toEqual(['postgres-dump', 'platform-config']);
    expect(STRATEGY_OPTIONS['postgres-dump'].parse({})).toMatchObject({ databases: [], allDatabases: false, globals: false });
  });

  it('writes a restore command that quotes what needs quoting', () => {
    expect(restoreCommand('appdb', 'appdb.dump', 'db.internal', 5432, 'postgres')).toBe('pg_restore --clean --if-exists --no-owner -h db.internal -p 5432 -U postgres -d appdb appdb.dump');
    expect(restoreCommand("o'brien db", 'x.dump', 'db', 5433, 'admin')).toContain("-d 'o'\\''brien db'");
    expect(dumpMajor('pg_dump (PostgreSQL) 17.5')).toBe(17);
    expect(dumpMajor('pg_dump (PostgreSQL) 9.6.24')).toBe(9);
  });
});

describe('postgres rules', () => {
  const config = postgresConfigSchema.parse({ address: 'db' });
  const run = (derived: ReturnType<typeof derivePostgres>['derived'], history: HistoryFrame[] = [], error: string | null = null) =>
    evaluateRules({ now: T0, resource: { id: "pg-1", name: "pg", kind: "postgres", config }, derived, error, history }, {}).map((hit) => `${hit.ruleKey}:${hit.severity}`);
  const frames = (values: Record<string, number>, count = 6): HistoryFrame[] => Array.from({ length: count }, (_, index) => ({ at: T0 - (count - index) * 30_000, values }));

  it('raises on full connections, wraparound, lost slots, a broken standby and dead rows', () => {
    const busy = derivePostgres(
      snapshot(T0, {
        sessions: { total: 95, active: 10, idle: 80, idleInTransaction: 5, idleInTransactionAborted: 0, waitingOnLocks: 0, longestQuerySec: 1, longestTransactionSec: 1, oldestIdleInTransactionSec: 1 },
        maxFrozenAge: XID_LIMIT * 0.6,
        slots: [{ name: 'debezium', type: 'logical', active: false, retainedBytes: 30 * 1024 ** 3, walStatus: 'extended' }],
        slow: { at: T0, databases: [{ name: 'appdb', bytes: 1, backends: 1, frozenAge: XID_LIMIT * 0.6 }], tables: [{ database: 'appdb', schema: 'public', name: 'orders', liveRows: 400_000, deadRows: 200_000, bytes: 1, seqScan: 0, idxScan: 0, lastAutovacuum: null, lastAutoanalyze: null }], statements: null, settings: {} },
      }),
      null,
    ).derived;
    const hits = run(busy, frames(flattenPostgres(busy) as Record<string, number>));
    expect(hits).toEqual(expect.arrayContaining(['postgres.connections.high:CRIT', 'postgres.wraparound:CRIT', 'postgres.slots.retaining:CRIT', 'postgres.tables.bloat:WARN']));
    const standby = derivePostgres(snapshot(T0, { inRecovery: true, receiver: null }), null).derived;
    expect(run(standby)).toContain('postgres.replication.broken:CRIT');
    expect(run(standby, [], 'connect ECONNREFUSED')).toContain('postgres.down:CRIT');
  });

  it('stays quiet on a healthy server', () => {
    const healthy = derivePostgres(snapshot(T0), null).derived;
    expect(run(healthy, frames({ ...(flattenPostgres(healthy) as Record<string, number>), 'pg.cache_hit_pct': 99.5, 'pg.blocks_read_rate': 500 }))).toEqual([]);
  });

  it('has a title, an explanation, a message and every fix in both languages', () => {
    const messages = [en, tr] as Record<string, string>[];
    const rules = RULES.filter((rule) => rule.appliesTo === 'postgres');
    expect(rules.length).toBeGreaterThanOrEqual(15);
    const keys = rules.flatMap((rule) => [`rule.${rule.key}.title`, `rule.${rule.key}.about`, `rule.${rule.key}.message`, ...Array.from({ length: rule.fixes }, (_, index) => `rule.${rule.key}.fix.${index + 1}`)]);
    const queries = EXPLORER_QUERIES.filter((query) => query.id.startsWith('pg.')).flatMap((query) => [`explorer.q.${query.id}.title`, `explorer.q.${query.id}.about`]);
    for (const catalogue of messages) expect([...keys, ...queries].filter((key) => !(key in catalogue))).toEqual([]);
  });
});
