import { describe, expect, it } from 'vitest';
import { GRANTS } from '@/core/remote/model';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

const NOW = Date.parse('2027-01-10T10:00:00Z');
const HOUR_MS = 3_600_000;

type Policy = Record<string, unknown> & { allow: string[]; until: string | null; console: string | null; paused: boolean; hidden: string[] };
const open = agent.openPolicy as (value: unknown, now?: number) => { open: boolean; ended: boolean; paused: boolean; allowed: Set<string>; console: string | null; until: string | null };
const change = agent.changePolicy as (policy: object, verb: string, values: string[], now?: number) => Policy;
const postgres = agent.checkPostgres as (sql: string, exporting?: boolean) => void;
const clickhouse = agent.checkClickhouse as (sql: string, allowed: Set<string>, database?: string) => void;
const redis = agent.redisGrant as (args: string[]) => string | null;
const nats = agent.natsGrant as (subject: string) => string | null;
const line = agent.settingLine as (name: string, value: string) => string;

describe('what the agent lets through to PostgreSQL', () => {
  it('lets questions through', () => {
    for (const sql of [
      'SELECT 1',
      'select * from "orders" where note = \'drop table x; delete\'',
      'WITH recent AS (SELECT * FROM orders) SELECT count(*) FROM recent',
      'SHOW server_version',
      'EXPLAIN SELECT * FROM orders',
      'BEGIN READ ONLY; SELECT 1; COMMIT',
      'SELECT * FROM pg_stat_activity',
      'SELECT rolname FROM pg_roles',
      "SELECT $$it's fine$$",
      '-- a remark\nSELECT 1',
    ]) expect(() => postgres(sql), sql).not.toThrow();
  });

  it('refuses whatever could change something or read a password', () => {
    for (const sql of [
      "INSERT INTO orders VALUES (1)",
      'UPDATE orders SET id = 1',
      'DELETE FROM orders',
      'DROP TABLE orders',
      'SELECT 1; DROP TABLE orders',
      'BEGIN; DELETE FROM orders; COMMIT',
      'BEGIN READ WRITE',
      'SET ROLE postgres',
      'SET SESSION AUTHORIZATION postgres',
      'SET default_transaction_read_only = off',
      'WITH gone AS (DELETE FROM orders RETURNING 1) SELECT * FROM gone',
      "COPY orders TO PROGRAM 'sh'",
      'DO $$ BEGIN PERFORM 1; END $$',
      'CALL something()',
      'VACUUM orders',
      'LOCK TABLE orders',
      'SELECT * FROM pg_authid',
      'SELECT * FROM pg_catalog."pg_authid"',
      'SELECT * FROM pg_shadow',
      "SELECT E'\\'; DELETE FROM orders; --'; DELETE FROM orders",
      '/* hidden /* deeper */ */ DELETE FROM orders',
      'WITH old AS (SELECT 1) DELETE FROM orders USING old',
      'WITH RECURSIVE t AS (SELECT 1) SEARCH DEPTH FIRST BY id SET pos UPDATE orders SET id = 1',
      'EXPLAIN ANALYZE DELETE FROM orders',
      'EXPLAIN (ANALYZE, BUFFERS) UPDATE orders SET id = 1',
      'EXPLAIN ANALYZE WITH old AS (SELECT 1) DELETE FROM orders USING old',
      'SELECT * INTO copied FROM orders',
      'RESET ALL',
      'RESET default_transaction_read_only',
      "SET client_encoding = 'SJIS'",
      'SET NAMES SJIS',
      "SET NAMES 'SJIS'; SET utf8.x = 1",
      'START TRANSACTION READ/**/WRITE',
    ]) expect(() => postgres(sql), sql).toThrow();
  });

  it('reads quotes and comments the way PostgreSQL does, so nothing hides in them', () => {
    const long = 'a'.repeat(120);
    for (const sql of [
      'SELECT 1 --\r; DROP TABLE orders',
      "SELECT $é$ ' $é$; DROP TABLE orders; --'",
      `SELECT $${long}$ ' $${long}$; DROP TABLE orders; --'`,
      "SELECT E'a'\n'\\''; DROP TABLE orders; --'",
      "SELECT /* /*/ ' */ */ 1; DROP TABLE orders; --'",
      'SELECT 1 `; DROP TABLE orders; --`',
      `SELECT ${'x'.repeat(300)}e'\\'; DROP TABLE orders; --'`,
      "SELECT 1 AS a, date\u00a0E'\\'; DROP TABLE orders; --'",
      "SELECT 1e'\\''; DROP TABLE orders; --'",
      "SELECT U&'\\0027'; DROP TABLE orders",
    ]) expect(() => postgres(sql), sql).toThrow();
  });

  it('still understands the statements that only look like it', () => {
    for (const sql of [
      'SELECT müşteri, "Tutar" FROM siparişler',
      "SELECT 'it''s', E'it\\'s', $x$it's$x$",
      'EXPLAIN (ANALYZE, FORMAT JSON) SELECT * FROM orders',
      'EXPLAIN ANALYZE VERBOSE WITH a AS (SELECT 1) SELECT * FROM a',
      'EXPLAIN (SELECT 1)',
      'WITH a AS (SELECT 1 AS id) SELECT a.id, delete, update FROM rights, a',
      "SET client_encoding = 'UTF8'",
      "SET NAMES 'utf-8'",
      'SET statement_timeout = 0',
      'SELECT a\r\nFROM orders -- the last one\r\nWHERE id = 1',
      'DECLARE c CURSOR FOR SELECT * FROM orders; FETCH FORWARD 10 FROM c',
    ]) expect(() => postgres(sql), sql).not.toThrow();
  });

  it('lets a copy be taken, and nothing be written on the way', () => {
    for (const sql of ['COPY public.orders (id) TO stdout', 'LOCK TABLE public.orders IN ACCESS SHARE MODE', 'PREPARE dump(pg_catalog.oid) AS SELECT 1', 'EXECUTE dump(1)']) expect(() => postgres(sql, true), sql).not.toThrow();
    for (const sql of ["COPY orders FROM '/tmp/x'", "COPY orders TO '/tmp/x'", 'PREPARE gone AS DELETE FROM orders', 'PREPARE gone(int) AS UPDATE orders SET id = $1', 'DROP TABLE orders']) expect(() => postgres(sql, true), sql).toThrow();
  });

  it('refuses text that is not UTF-8', () => {
    const text = agent.textOf as (bytes: Uint8Array) => string;
    expect(text(Buffer.from('SELECT ş'))).toBe('SELECT ş');
    expect(() => text(Buffer.from([0x45, 0x27, 0x95, 0x5c, 0x27]))).toThrow(/UTF-8/);
    expect(text(Buffer.from([0xef, 0xbb, 0xbf, 0x31]))).toBe('\ufeff1');
  });
});

describe('what the agent lets through to ClickHouse', () => {
  const observe = new Set(['observe']);
  const data = new Set(['observe', 'data']);

  it('shows only the state without the permission to read the data', () => {
    expect(() => clickhouse('SELECT * FROM system.parts', observe)).not.toThrow();
    for (const sql of ['SELECT * FROM default.visits', 'SELECT * FROM system.one, default.visits', 'SELECT (SELECT count() FROM default.visits)', "SELECT * FROM url('http://example.com','CSV')", 'SELECT * FROM system.users', 'SELECT 1; SELECT 2']) expect(() => clickhouse(sql, observe), sql).toThrow();
  });

  it('reads the tables and nothing beyond them', () => {
    for (const sql of ['SELECT * FROM default.visits', 'SHOW TABLES', 'DESCRIBE TABLE default.visits', 'WITH 1 AS x SELECT x', "SELECT 'DROP TABLE x; --'"]) expect(() => clickhouse(sql, data), sql).not.toThrow();
    for (const sql of ['DROP TABLE default.visits', 'INSERT INTO default.visits VALUES (1)', 'SELECT 1; DROP TABLE default.visits', "SELECT * FROM remote('127.0.0.1', default.visits)", "SELECT * FROM file('/etc/passwd','CSV')", "SELECT * FROM `url`('http://example.com')", 'SELECT * FROM system.named_collections', 'SYSTEM SHUTDOWN', 'SET readonly = 0']) expect(() => clickhouse(sql, data), sql).toThrow();
  });

  it('finds a table however it is written', () => {
    for (const sql of [
      'SELECT * FROM system.one AS array JOIN secret ON 1',
      'SELECT * FROM system.one ARRAY JOIN secret',
      'SELECT * FROM system.one AS limit JOIN secret ON 1',
      'SELECT * FROM system.one AS limit, secret',
      'SELECT * FROM system.one qualify JOIN secret ON 1',
      'SELECT * FROM system.one format, secret',
      'SELECT * FROM (SELECT 1 AS limit) AS a JOIN system.one AS b ON limit = 1, secret',
      'SELECT * FROM (SELECT 1 AS limit) AS a JOIN system.one AS b ON 1 = limit, secret',
      'SELECT 1 IN secret',
      'SELECT 1 IN (secret)',
      'SELECT 1 IN ((secret))',
      'SELECT 1 IN {t:Identifier}',
      'SELECT in(1, secret)',
      'SELECT notIn(1, secret)',
      'SELECT globalNullIn(1, secret)',
      'SELECT * FROM system.{t:Identifier}',
      'SELECT * FROM {t:Identifier}',
      'SELECT * FROM system.one UNION secret',
      "SELECT ‘'’, (SELECT * FROM secret) --'",
      "SELECT $a b$ ' $a b$, (SELECT * FROM secret) --'",
      'SELECT dictGet(secret, 1)',
      "SELECT joinGetOrNull('secret', 'a', 1)",
      'SELECT count() FROM (TABLE secret)',
      'SELECT `url`(1)',
      'WITH a AS (SELECT 1) SELECT * FROM a',
      'SELECT * FROM system.text_log',
      'SELECT * FROM "system"."parts"',
    ]) expect(() => clickhouse(sql, observe), sql).toThrow();
  });

  it('lets through everything that is read to watch the server', () => {
    for (const sql of [
      'SELECT database, table, count() AS parts FROM system.parts WHERE active GROUP BY database, table ORDER BY parts DESC LIMIT 50',
      "SELECT (SELECT groupArray(tuple(metric, value)) FROM system.metrics WHERE metric IN ('Query', 'Merge')) AS metrics, (SELECT count() FROM system.processes) AS running",
      'SELECT p.database AS database, p.table AS table FROM (SELECT database, table, sum(rows) AS rows FROM system.parts WHERE active GROUP BY database, table) AS p LEFT JOIN system.tables AS t ON t.database = p.database AND t.name = p.table ORDER BY rows DESC LIMIT {limit:UInt32}',
      'SELECT * FROM system.query_log WHERE event_time > now() - toIntervalMinute({minutes:UInt32}) AND type IN (\'QueryFinish\') LIMIT 10',
      'SELECT name FROM system.tables UNION ALL SELECT name FROM system.dictionaries',
      'SELECT 1 IN (1, 2, NULL)',
      "SELECT CAST([], 'Array(String)')",
      'SELECT any(engine), groupArray(table) FROM system.tables',
    ]) expect(() => clickhouse(sql, observe), sql).not.toThrow();
  });

  it('does not look beyond the tables when the data may be read', () => {
    for (const sql of [
      "SELECT * FROM `\\x75rl`('http://example.com')",
      "SELECT * FROM merge('system', '^named')",
      "SELECT * FROM cluster('default', system.named_collections)",
      "SELECT * FROM somethingNew('http://example.com')",
      'SELECT * FROM default.a JOIN somethingNew(1) USING id',
      'SHOW CREATE USER default',
      'SHOW ACCESS',
      "SELECT * FROM system.one WHERE url('http://example.com')",
    ]) expect(() => clickhouse(sql, data), sql).toThrow();
    expect(() => clickhouse('SELECT * FROM named_collections', data, 'system')).toThrow();
    expect(() => clickhouse('SELECT * FROM certificates', data, 'shop')).not.toThrow();
    for (const sql of ['SELECT number FROM numbers(10)', 'SELECT deltaSum(value), URLHierarchy(address) FROM visits', "SELECT * FROM visits WHERE note = '$5 – “fine”'", 'SHOW CREATE TABLE users']) expect(() => clickhouse(sql, data), sql).not.toThrow();
  });
});

describe('what the agent lets through to Redis and NATS', () => {
  it('sorts the commands of Redis by permission', () => {
    expect([redis(['INFO']), redis(['info', 'memory']), redis(['CONFIG', 'GET', 'maxmemory'])]).toEqual(['observe', 'observe', 'observe']);
    expect([redis(['GET', 'a']), redis(['SCAN', '0']), redis(['SLOWLOG', 'GET', '10'])]).toEqual(['data', 'data', 'data']);
    for (const args of [['SET', 'a', '1'], ['DEL', 'a'], ['FLUSHALL'], ['EVAL', 'return 1', '0'], ['CONFIG', 'SET', 'a', 'b'], ['CONFIG', 'GET', 'requirepass'], ['CONFIG', 'GET', '*'], ['CONFIG', 'GET', 'maxmemory', 'requirepass'], ['ACL', 'LIST'], ['DEBUG', 'SLEEP', '1'], ['GETDEL', 'a'], ['MODULE', 'LOAD', 'x'], ['SHUTDOWN'], []]) expect(redis(args), args.join(' ')).toBeNull();
  });

  it('sorts the subjects of NATS by permission', () => {
    expect([nats('$JS.API.INFO'), nats('$JS.API.STREAM.INFO.ORDERS'), nats('$JS.API.CONSUMER.LIST.ORDERS')]).toEqual(['observe', 'observe', 'observe']);
    expect([nats('$JS.API.STREAM.MSG.GET.ORDERS'), nats('$JS.API.DIRECT.GET.ORDERS')]).toEqual(['data', 'data']);
    expect(nats('$JS.API.STREAM.SNAPSHOT.ORDERS')).toBe('export');
    for (const subject of ['orders.new', '$JS.API.STREAM.PURGE.ORDERS', '$JS.API.STREAM.DELETE.ORDERS', '$JS.API.STREAM.MSG.DELETE.ORDERS', '$JS.API.STREAM.CREATE.ORDERS', '$JS.API.CONSUMER.CREATE.ORDERS', '$SYS.REQ.SERVER.PING', '$JS.API.STREAM.INFO.*', '>']) expect(nats(subject), subject).toBeNull();
  });

  it('sends copies of a stream only back to the one who asked', () => {
    const written = (body: string) => (agent.snapshotRequest as (body: Buffer) => Buffer | null)(Buffer.from(body))?.toString() ?? null;
    expect(JSON.parse(written('{"deliver_subject":"_INBOX.abcdefgh12345678.x","Deliver_Subject":"orders.new","more":1}') ?? '')).toEqual({ deliver_subject: '_INBOX.abcdefgh12345678.x', no_consumers: false, jsck: false });
    for (const body of ['{"deliver_subject":"orders.new"}', '{"deliver_subject":["_INBOX.abcdefgh12345678.x"]}', '{}', 'null', 'nothing']) expect(written(body), body).toBeNull();
  });

  it('cannot answer a message in the name of a consumer', () => {
    expect(nats('$JS.ACK.ORDERS.billing.1.2.3.4.5')).toBeNull();
    expect(nats('$JS.SNAPSHOT.ACK.ORDERS.abc')).toBe('export');
  });
});

describe('what the customer allows', () => {
  it('allows nothing until something is allowed', () => {
    expect([...open({}).allowed]).toEqual([]);
    expect([...open(null).allowed]).toEqual([]);
    expect([...open({ allow: ['observe', 'everything'] }).allowed]).toEqual(['observe']);
  });

  it('closes when paused, when the time is over and when the date cannot be read', () => {
    expect(open({ allow: ['observe'], paused: true }, NOW)).toMatchObject({ open: false, paused: true, allowed: new Set() });
    expect(open({ allow: ['observe'], until: new Date(NOW - 1).toISOString() }, NOW)).toMatchObject({ open: false, ended: true, allowed: new Set() });
    expect(open({ allow: ['observe'], until: 'someday' }, NOW)).toMatchObject({ open: false, ended: true, allowed: new Set() });
    expect(open({ allow: ['observe'], until: new Date(NOW + 1000).toISOString() }, NOW).open).toBe(true);
  });

  it('opens the console for hours, never for good', () => {
    const until = new Date(NOW + HOUR_MS).toISOString();
    expect(open({ allow: ['observe'], console: until }, NOW).console).toBe(until);
    expect(open({ allow: ['observe'], console: until }, NOW + 2 * HOUR_MS).console).toBeNull();
    expect(open({ allow: ['observe'], console: until, paused: true }, NOW).console).toBeNull();
    expect(change({}, 'console', ['30d'], NOW).console).toBe(new Date(NOW + 8 * HOUR_MS).toISOString());
    expect(change({ console: until }, 'console', ['off'], NOW).console).toBeNull();
    expect(() => change({}, 'console', ['soon'], NOW)).toThrow();
  });

  it('changes one thing at a time', () => {
    expect(change({}, 'allow', ['logs']).allow).toEqual(['observe', 'logs']);
    expect(change({ allow: ['observe', 'logs', 'data'] }, 'deny', ['data']).allow).toEqual(['observe', 'logs']);
    expect(change({ allow: ['observe', 'logs'] }, 'deny', ['observe']).allow).toEqual([]);
    expect(change({}, 'until', ['8h'], NOW).until).toBe(new Date(NOW + 8 * HOUR_MS).toISOString());
    expect(change({ until: 'x' }, 'until', ['never'], NOW).until).toBeNull();
    expect(change({}, 'pause', []).paused).toBe(true);
    expect(change({ paused: true }, 'resume', []).paused).toBe(false);
    expect(change({}, 'hide', ['orders-db']).hidden).toEqual(['orders-db']);
    expect(change({ hidden: ['orders-db'] }, 'show', ['orders-db']).hidden).toEqual([]);
    expect(() => change({}, 'allow', ['everything'])).toThrow(/Unknown permission/);
    expect(() => change({}, 'allow', [])).toThrow();
    expect(change({}, 'allow', [...GRANTS]).allow).toEqual([...GRANTS]);
  });
});

describe('the disks of the machine', () => {
  const sizes = agent.diskSizes as (value: { type: number; bsize: number; blocks: number; bavail: number }) => { total: number; free: number } | null;

  it('counts only in a unit that is known', () => {
    expect(sizes({ type: 0xef53, bsize: 4096, blocks: 1000, bavail: 400 })).toEqual({ total: 4_096_000, free: 1_638_400 });
    expect(sizes({ type: 0x2fc12fc1, bsize: 131_072, blocks: 1000, bavail: 400 })).toEqual({ total: 512_000, free: 204_800 });
    expect(sizes({ type: 0x6969, bsize: 1_048_576, blocks: 10, bavail: 4 })).toEqual({ total: 10_485_760, free: 4_194_304 });
    expect(sizes({ type: 0x6a656a63, bsize: 1_048_576, blocks: 1000, bavail: 400 })).toBeNull();
    expect(sizes({ type: 0xef53, bsize: 4096, blocks: 0, bavail: 0 })).toBeNull();
  });
});

describe('the settings the agent hands over', () => {
  it('writes every value so that neither a shell nor Docker Compose reads more into it', () => {
    expect(line('PORT', '8080')).toBe('PORT=8080');
    expect(line('NAME', 'Orders of today')).toBe("NAME='Orders of today'");
    expect(line('KEY', 'a$HOME`id`"b')).toBe("KEY='a$HOME`id`\"b'");
    expect(line('MIXED', "it's $5")).toBe('MIXED="it\'s \\$5"');
    expect(line('LINES', 'one\ntwo')).toBe('LINES="one\\ntwo"');
    expect(line('EMPTY', '')).toBe('EMPTY=');
  });

  it('keeps the names that would reach the host itself', () => {
    const reserved = agent.RESERVED_SETTINGS as RegExp;
    for (const name of ['COMPOSE_FILE', 'COMPOSE_PROJECT_NAME', 'DOCKER_HOST', 'LD_PRELOAD', 'BASH_ENV', 'PATH', 'IFS', 'ENV', 'HOME', 'NODE_OPTIONS']) expect(reserved.test(name), name).toBe(true);
    for (const name of ['DB_HOST', 'REDIS_URL', 'APP_ENV', 'BASE_PATH', 'IMAGE_TAG']) expect(reserved.test(name), name).toBe(false);
  });

});

describe('what is told about a container', () => {
  const inspect = agent.maskInspect as (value: object, logs?: boolean) => Record<string, Record<string, unknown>>;
  const value = {
    Path: 'redis-server',
    Args: ['--requirepass', 'geheim-1'],
    State: { Running: true, Health: { Status: 'healthy', Log: [{ ExitCode: 0, Output: 'geheim-2' }] } },
    Config: {
      Env: ['TOKEN=geheim-3', 'MODE=geheim-4'],
      Cmd: ['sh', '-c', 'redis-server --requirepass geheim-5'],
      Entrypoint: ['docker-entrypoint.sh geheim-6'],
      Healthcheck: { Test: ['CMD', 'redis-cli', '-a', 'geheim-7', 'ping'], Interval: 5 },
      Labels: { 'com.docker.compose.service': 'cache', 'traefik.http.middlewares.a.basicauth.users': 'geheim-8' },
    },
    HostConfig: { RestartPolicy: { Name: 'always' }, LogConfig: { Type: 'splunk', Config: { 'splunk-token': 'geheim-9', 'max-size': '5m' } }, Mounts: [{ Type: 'volume', Target: '/data', VolumeOptions: { DriverConfig: { Options: { o: 'password=geheim-10' } } } }], Annotations: { a: 'geheim-11' } },
  };

  it('names what runs and hides every value', () => {
    const told = JSON.stringify(inspect(value));
    expect(told).not.toMatch(/geheim/);
    for (const kept of ['redis-server', 'docker-entrypoint.sh', 'healthy', 'com.docker.compose.service":"cache', 'max-size":"5m', 'always', '/data', 'TOKEN=']) expect(told).toContain(kept);
  });

  it('shows what a health check printed only to those who may read the logs', () => {
    expect(JSON.stringify(inspect(value, true).State)).toContain('geheim-2');
    expect(inspect({ Config: {} }).Config.Cmd).toBeNull();
  });

  it('cuts a command down to its program', () => {
    const command = agent.maskCommand as (parts: unknown) => string[];
    expect(command(['redis-server', '--requirepass', 'x'])).toEqual(['redis-server', '••••••']);
    expect(command('redis-server --requirepass x')).toEqual(['redis-server', '••••••']);
    expect(command(['nats-server'])).toEqual(['nats-server']);
    expect(command([])).toEqual([]);
  });
});

describe('the list of containers the agent keeps', () => {
  it('never lets a late answer overwrite a newer one', async () => {
    const answers: ((state: string) => void)[] = [];
    const list = () => new Promise((resolve) => answers.push((state) => resolve([{ id: 'a'.repeat(64), base: 'api', place: 'shop', group: 'project:shop', state, belongs: () => true }])));
    const places = new agent.Places({ docker: { list }, profile: () => null, policy: () => ({ members: ['project:shop'] }) });
    const former = places.containers(true) as Promise<{ state: string }[]>;
    const latest = places.containers(true) as Promise<{ state: string }[]>;
    await new Promise((resolve) => setImmediate(resolve));
    answers[1]('running');
    expect((await latest).map((item) => item.state)).toEqual(['running']);
    answers[0]('exited');
    expect((await former).map((item) => item.state)).toEqual(['running']);
    expect(((await places.containers()) as { state: string }[]).map((item) => item.state)).toEqual(['running']);
  });
});
