import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Access } from '@/core/auth/claims';
import { claimsOf } from '@/core/auth/claims';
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
  let operator: { id: string; access: Access };
  let viewer: { id: string; access: Access };

  const sql = 'SELECT n, to_timestamp({{to}} - n * 60) AS at, n * 2 AS value FROM generate_series(0, 4) AS n ORDER BY n';
  const definition = (patch: Partial<QueryDefinition> = {}): QueryDefinition => ({ resourceId: resource.id, query: 'pg.sql', params: { sql }, member: null, refresh: '5m', alias: 'a', sources: [], combine: 'join', computed: [], ...patch });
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
    const op = await prisma.user.create({ data: { email: `query-op-${suffix}@example.test`, name: `op ${suffix}`, passwordHash: 'x', allProjects: true, role: 'DEVELOPER' } });
    const view = await prisma.user.create({ data: { email: `query-view-${suffix}@example.test`, name: `view ${suffix}`, passwordHash: 'x', allProjects: true, role: 'VIEWER' } });
    users.push(op.id, view.id);
    operator = { id: op.id, access: { role: 'DEVELOPER', claims: claimsOf('DEVELOPER', {}, null) } };
    viewer = { id: view.id, access: { role: 'VIEWER', claims: claimsOf('VIEWER', {}, null) } };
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
  it('runs every source with the reader’s rights, matches their rows and names the source that failed', async () => {
    const other = 'SELECT n AS id, n * 100 AS budget FROM generate_series(1, 3) AS n';
    const extra = (patch: Record<string, unknown> = {}) => ({ alias: 'b', resourceId: resource.id, query: 'pg.sql', params: { sql: other }, member: null, join: { type: 'left' as const, keys: [{ left: 'n', right: 'id' }], bucketSec: 0, caseSensitive: false }, rename: {}, ...patch });
    const before = await reads();
    const run = await query.runWidgetQuery({ projectId: project.id, definition: definition({ sources: [extra()], computed: [{ key: 'share', expr: '{value} / {b.budget} * 100' }] }), range: '1h', fresh: false, user: operator, now });
    if ('error' in run) throw new Error(run.error);
    expect(run.table.rows.map((row) => [row.n, row['b.budget'], row.share])).toEqual([
      [0, null, null],
      [1, 100, 2],
      [2, 200, 2],
      [3, 300, 2],
      [4, null, null],
    ]);
    expect(run.parts?.map((part) => [part.alias, part.rows])).toEqual([
      ['a', 5],
      ['b', 3],
    ]);
    expect(run.parts?.[1].note).toMatchObject({ matched: 3, unmatched: 2 });
    expect(await reads()).toBe(before + 2);

    const unmatched = await query.runWidgetQuery({ projectId: project.id, definition: definition({ sources: [extra({ join: { type: 'left', keys: [], bucketSec: 0, caseSensitive: false } })] }), range: '1h', fresh: false, user: operator, now });
    if ('error' in unmatched) throw new Error(unmatched.error);
    expect(unmatched.parts?.[1].suggestions[0]).toMatchObject({ left: 'n', right: 'id' });

    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition({ sources: [extra({ resourceId: foreign.id })] }), range: '1h', fresh: false, user: operator, now })).toEqual({ error: 'explorer.error.missing', status: 404, source: 'b' });
    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition({ sources: [extra({ alias: 'a' })] }), range: '1h', fresh: false, user: operator, now })).toEqual({ error: 'dashboards.combine.error.aliasTaken', status: 400 });
    expect(await query.runWidgetQuery({ projectId: project.id, definition: definition({ sources: [extra()] }), range: '1h', fresh: false, user: viewer, now })).toMatchObject({ error: 'explorer.error.permission', status: 403 });
  });
});
