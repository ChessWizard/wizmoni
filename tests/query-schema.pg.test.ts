import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QuerySchema } from '@/core/sql/complete';
import type { prisma as Client } from '@/services/db/client';
import type * as SchemaModule from '@/services/explorer/schema';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('SQL schema suggestions on PostgreSQL', () => {
  let prisma: typeof Client;
  let schema: typeof SchemaModule;
  const suffix = Math.random().toString(36).slice(2, 8);
  const space = `schema_${suffix}`;
  let project: { id: string };
  let resource: { id: string };
  let redis: { id: string };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    schema = await import('@/services/explorer/schema');
    const { encryptJson } = await import('@/services/auth/crypto');
    const { postgresConfigSchema } = await import('@/core/resources/kinds');
    const target = new URL(url as string);
    project = await prisma.project.create({ data: { slug: `schema-${suffix}`, name: `schema ${suffix}` } });
    const config = postgresConfigSchema.parse({ address: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1), username: decodeURIComponent(target.username), sslMode: 'disable' });
    const secret = encryptJson({ password: decodeURIComponent(target.password) });
    resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: `pg-${suffix}`, config, secret } });
    redis = await prisma.resource.create({ data: { projectId: project.id, kind: 'redis', name: `redis-${suffix}`, config: { address: 'redis://127.0.0.1:1' }, secret: encryptJson({}) } });
    await prisma.$executeRawUnsafe(`CREATE SCHEMA ${space}`);
    await prisma.$executeRawUnsafe(`CREATE TABLE ${space}.orders (id bigint PRIMARY KEY, "Total" numeric(10,2), placed_at timestamptz NOT NULL DEFAULT now())`);
    await prisma.$executeRawUnsafe(`CREATE VIEW ${space}.big_orders AS SELECT id, "Total" FROM ${space}.orders WHERE "Total" > 100`);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${space} CASCADE`);
    if (project) await prisma.project.deleteMany({ where: { id: project.id } });
    await prisma.$disconnect();
  });

  it('lists databases, tables, views and their columns in order', async () => {
    const result = (await schema.querySchema(resource.id, { fresh: true })) as QuerySchema;
    expect(result.dialect).toBe('postgres');
    expect(result.home).toBe('public');
    expect(result.database).toBe(new URL(url as string).pathname.slice(1));
    expect(result.databases).toContain(result.database);
    const orders = result.tables.find((table) => table.schema === space && table.name === 'orders');
    expect(orders).toMatchObject({ kind: 'table', columns: [{ name: 'id', type: 'bigint' }, { name: 'Total', type: 'numeric(10,2)' }, { name: 'placed_at', type: 'timestamp with time zone' }] });
    expect(result.tables.find((table) => table.schema === space && table.name === 'big_orders')).toMatchObject({ kind: 'view', columns: [{ name: 'id' }, { name: 'Total' }] });
    expect(result.tables.some((table) => table.schema === 'pg_catalog' || table.schema === 'information_schema')).toBe(false);
    expect(result.tables.find((table) => table.name === 'Project')?.schema).toBe('public');
  });

  it('answers from its cache until asked to read again', async () => {
    const first = (await schema.querySchema(resource.id)) as QuerySchema;
    await prisma.$executeRawUnsafe(`CREATE TABLE ${space}.later (id int)`);
    const cached = (await schema.querySchema(resource.id)) as QuerySchema;
    expect(cached.at).toBe(first.at);
    expect(cached.tables.some((table) => table.schema === space && table.name === 'later')).toBe(false);
    const fresh = (await schema.querySchema(resource.id, { fresh: true })) as QuerySchema;
    expect(fresh.tables.some((table) => table.schema === space && table.name === 'later')).toBe(true);
  });

  it('refuses resources it cannot describe', async () => {
    expect(await schema.querySchema(redis.id)).toEqual({ error: 'dashboards.schema.unsupported' });
    expect(await schema.querySchema('missing-resource')).toEqual({ error: 'explorer.error.missing' });
  });
});
