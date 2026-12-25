import { describe, expect, it, vi } from 'vitest';
import { EXPLORER_QUERIES, checkParams } from '@/core/explorer/catalog';
import { draftsOf } from '@/core/remote/drafts';
import { readState } from '@/core/remote/model';
import type { MemberKind } from '@/core/resources/kinds';
import { configSchemaFor } from '@/core/resources/kinds';
import { collectClickHouse } from '@/services/clickhouse/monitor';
import { clickhouseQuery } from '@/services/explorer/clickhouse';
import { postgresQuery } from '@/services/explorer/postgres';
import { redisQuery } from '@/services/explorer/redis';
import type { Reachable } from '@/services/hosts/access';
import { collectPostgres } from '@/services/postgres/monitor';
import { collectRedis } from '@/services/redis/monitor';
// @ts-expect-error the agent is plain JavaScript served to customers' servers
import * as agent from '../public/onprem-access.mjs';

const asked = vi.hoisted(() => ({ clickhouse: [] as string[], postgres: [] as string[], redis: [] as string[][] }));

vi.mock('@/services/clickhouse/client', async (load) => ({
  ...(await load<object>()),
  chQuery: (_access: unknown, sql: string) => {
    asked.clickhouse.push(sql);
    return Promise.resolve({ rows: [{}], columns: [], rowsBeforeLimit: null, readRows: 0, readBytes: 0 });
  },
}));
vi.mock('@/services/postgres/client', async (load) => {
  const query = (what: string | { text: string }) => {
    asked.postgres.push(typeof what === 'string' ? what : what.text);
    return Promise.resolve({ rows: [{}], fields: [], truncated: false });
  };
  return { ...(await load<object>()), pgQuery: (_access: unknown, sql: string) => query(sql), pgReadOnly: (_access: unknown, sql: string) => query(sql), withClient: (_access: unknown, work: (client: object) => Promise<unknown>) => work({ query }) };
});
vi.mock('@/services/redis/client', async (load) => ({
  ...(await load<object>()),
  redisCommands: (_config: unknown, _secret: unknown, commands: string[][]) => {
    asked.redis.push(...commands);
    return Promise.resolve({ replies: commands.map(() => null), firstReplyMs: 1 });
  },
}));

const observe = new Set(['observe']);
const everything = new Set(['observe', 'data', 'logs']);
const clickhouse = agent.checkClickhouse as (sql: string, allowed: Set<string>) => void;
const postgres = agent.checkPostgres as (sql: string) => void;
const redis = agent.redisGrant as (args: string[]) => string | null;
const state = readState({
  allow: ['observe'],
  services: [
    { name: 'orders-db', type: 'postgres', container: 'orders-db', state: 'running', ports: [{ port: 5432, guard: 'postgres' }], database: 'orders' },
    { name: 'cache', type: 'redis', container: 'cache', state: 'running', ports: [{ port: 6379, guard: 'redis' }] },
    { name: 'analytics', type: 'clickhouse', container: 'analytics', state: 'running', ports: [{ port: 8123, guard: 'clickhouse' }] },
  ],
});
const given: Record<string, string> = { database: 'orders', table: 'orders', schema: 'public', setting: 'max_connections', pid: '7', sql: 'SELECT 1', queryid: '7', queryId: 'abc', key: 'orders:1' };

function targetOf(kind: MemberKind): Reachable {
  const config = draftsOf(state, 'abcdefghjkmnpq').find((item) => item.kind === kind)?.config;
  return { id: `x-${kind}`, name: kind, kind, config: configSchemaFor(kind).parse(config), secret: {}, credentialId: null, host: { type: 'none' }, docker: null, kube: null, platformSecret: {} } as unknown as Reachable;
}

function checkAll(allowed: Set<string>, what: string) {
  for (const sql of asked.clickhouse) expect(() => clickhouse(sql, allowed), `${what}: ${sql}`).not.toThrow();
  for (const sql of asked.postgres) expect(() => postgres(sql), `${what}: ${sql}`).not.toThrow();
  for (const command of asked.redis) expect(allowed.has(redis(command) ?? 'nothing'), `${what}: ${command.join(' ')}`).toBe(true);
  const total = asked.clickhouse.length + asked.postgres.length + asked.redis.length;
  for (const list of Object.values(asked)) list.length = 0;
  return total;
}

describe('what wizmoni itself asks', () => {
  const run = { 'ch.': clickhouseQuery, 'pg.': postgresQuery, 'redis.': redisQuery };
  const kinds = { 'ch.': 'clickhouse', 'pg.': 'postgres', 'redis.': 'redis' } as const;

  it('passes the agent of a customer, and what only looks at the state needs no more than that', async () => {
    for (const query of EXPLORER_QUERIES) {
      const prefix = (Object.keys(run) as (keyof typeof run)[]).find((item) => query.id.startsWith(item));
      if (!prefix) continue;
      const checked = checkParams(query, Object.fromEntries(query.params.filter((item) => given[item.name]).map((item) => [item.name, given[item.name]])));
      if (!checked.ok) throw new Error(`${query.id}: ${checked.error}`);
      await run[prefix](query.id, targetOf(kinds[prefix]), checked.params).catch(() => undefined);
      expect(checkAll(query.permission === 'view' ? observe : everything, query.id), query.id).toBeGreaterThan(0);
    }
  });

  it('can watch every kind with nothing but the state', async () => {
    for (const [collect, kind] of [[collectClickHouse, 'clickhouse'], [collectPostgres, 'postgres'], [collectRedis, 'redis']] as const) {
      const { id, config } = targetOf(kind);
      await (collect as (id: string, config: unknown, secret: object) => Promise<unknown>)(id, config, {}).catch(() => undefined);
      expect(checkAll(observe, kind), kind).toBeGreaterThan(1);
    }
  });
});
