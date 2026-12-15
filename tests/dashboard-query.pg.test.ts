import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { QueryDefinition } from '@/core/dashboards/model';
import type { prisma as Client } from '@/services/db/client';
import type * as QueryModule from '@/services/dashboards/query';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

describe.skipIf(!url)('dashboard query widgets on PostgreSQL', () => {
  let prisma: typeof Client;
  let query: typeof QueryModule;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const now = Date.UTC(2026, 11, 15, 10, 30, 42);
  let project: { id: string };
  let resource: { id: string };
  let foreign: { id: string };
  let operator: { id: string; role: 'OPERATOR' };
  let viewer: { id: string; role: 'VIEWER' };

  const sql = 'SELECT n, to_timestamp({{to}} - n * 60) AS at, n * 2 AS value FROM generate_series(0, 4) AS n ORDER BY n';
  const definition = (patch: Partial<QueryDefinition> = {}): QueryDefinition => ({ resourceId: resource.id, query: 'pg.sql', params: { sql }, member: null, refresh: '5m', ...patch });
  const reads = () => prisma.auditEvent.count({ where: { kind: 'explorer.read', projectId: project.id } });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
    query = await import('@/services/dashboards/query');
    const { encryptJson } = await import('@/services/auth/crypto');
    const { postgresConfigSchema } = await import('@/core/resources/kinds');
    const target = new URL(url as string);
    project = await prisma.project.create({ data: { slug: `query-${suffix}`, name: `query ${suffix}` } });
    const elsewhere = await prisma.project.create({ data: { slug: `query-other-${suffix}`, name: `query other ${suffix}` } });
    projects.push(project.id, elsewhere.id);
    const config = postgresConfigSchema.parse({ address: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1), username: decodeURIComponent(target.username), sslMode: 'disable' });
    const secret = encryptJson({ password: decodeURIComponent(target.password) });
    resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: `pg-${suffix}`, config, secret } });
    foreign = await prisma.resource.create({ data: { projectId: elsewhere.id, kind: 'postgres', name: `pg-other-${suffix}`, config, secret } });
    const op = await prisma.user.create({ data: { email: `query-op-${suffix}@example.test`, name: `op ${suffix}`, passwordHash: 'x', role: 'OPERATOR' } });
    const view = await prisma.user.create({ data: { email: `query-view-${suffix}@example.test`, name: `view ${suffix}`, passwordHash: 'x', role: 'VIEWER' } });
    users.push(op.id, view.id);
    operator = { id: op.id, role: 'OPERATOR' };
    viewer = { id: view.id, role: 'VIEWER' };
  });

  beforeEach(() => {
    query?.forgetQueryRuns();
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) {
      await prisma.auditEvent.deleteMany({ where: { projectId: { in: projects } } });
      await prisma.project.deleteMany({ where: { id: { in: projects } } });
    }
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('runs read-only SQL with the dashboard window and returns typed columns', async () => {
    const run = await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: false, user: operator, now });
    if ('error' in run) throw new Error(run.error);
    const to = Math.floor(now / 60_000) * 60;
    expect(run.window).toEqual({ from: to - 3_600, to });
    expect(run.cached).toBe(false);
    expect(run.table.rows).toHaveLength(5);
    expect(run.table.columns.find((column) => column.key === 'at')?.unit).toBe('time');
    expect(run.table.columns.find((column) => column.key === 'value')?.unit).toBe('number');
    expect(new Date(String(run.table.rows[0].at)).getTime()).toBe(to * 1000);
  });

  it('shares an answer for a minute and writes one audit entry per person and query an hour', async () => {
    const before = await reads();
    const first = await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: false, user: operator, now });
    const second = await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: false, user: operator, now: now + 10_000 });
    const fresh = await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: true, user: operator, now: now + 12_000 });
    expect('error' in first || 'error' in second || 'error' in fresh).toBe(false);
    expect((second as QueryModule.QueryRun).cached).toBe(true);
    expect((fresh as QueryModule.QueryRun).cached).toBe(false);
    expect(await reads()).toBe(before + 1);
    const later = await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: false, user: operator, now: now + 3_700_000 });
    expect('error' in later).toBe(false);
    expect(await reads()).toBe(before + 2);
    const entry = await prisma.auditEvent.findFirst({ where: { kind: 'explorer.read', projectId: project.id }, orderBy: { at: 'desc' } });
    expect(entry?.detail).toMatchObject({ query: 'pg.sql', via: 'dashboard', params: { sql } });
  });

  it('keeps SQL to operators, to the project and to reading', async () => {
    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition(), range: '1h', fresh: false, user: viewer, now })).toEqual({ error: 'explorer.error.permission', status: 403 });
    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition({ resourceId: foreign.id }), range: '1h', fresh: false, user: operator, now })).toEqual({ error: 'explorer.error.missing', status: 404 });
    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition({ query: 'pg.nothing' }), range: '1h', fresh: false, user: operator, now })).toEqual({ error: 'explorer.error.unknown', status: 400 });
    const users = await prisma.user.count();
    const write = await query.runWidgetQuery({ projectId: project.id, definition: definition({ params: { sql: 'DELETE FROM "User"' } }), range: '1h', fresh: false, user: operator, now });
    expect('error' in write).toBe(true);
    expect(await prisma.user.count()).toBe(users);
  });
});
