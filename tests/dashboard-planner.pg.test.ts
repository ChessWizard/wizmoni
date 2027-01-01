import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { DashboardPlan, PlanChange } from '@/core/dashboards/plan';
import { applyChanges } from '@/core/dashboards/plan-changes';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  reply: null as null | (() => unknown),
  calls: [] as { context: string; instruction: string }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'tr'),
  getTheme: vi.fn(async () => 'dark'),
}));

vi.mock('@/services/claude/context', () => ({
  buildContext: vi.fn(async () => 'LIVE CONTEXT'),
}));

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' })),
  };
});

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction });
    if (!fake.reply) throw new Error('no reply prepared');
    return { result: fake.reply(), text: '', model: 'claude-test' };
  }),
}));

function query(title: string, settings: Record<string, unknown>, patch: Partial<PlanChange> = {}): PlanChange {
  return { action: 'add', id: '', kind: 'query', reason: '', settings: Object.entries({ title, ...settings }).map(([name, value]) => ({ name, value })) as PlanChange['settings'], sources: [], ...patch };
}

describe.skipIf(!url)('Claude dashboard planner on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('plans SQL query widgets from the database schema, drops the ones whose SQL fails and changes them later', async () => {
    const { createDashboardAction, planDashboardAction } = await import('@/features/dashboards/actions');
    const { encryptJson } = await import('@/services/auth/crypto');
    const { postgresConfigSchema } = await import('@/core/resources/kinds');
    const target = new URL(url as string);
    const project = await prisma.project.create({ data: { slug: `plan-sql-${suffix}`, name: `plan sql ${suffix}` } });
    projects.push(project.id);
    const config = postgresConfigSchema.parse({ address: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1), username: decodeURIComponent(target.username), sslMode: 'disable' });
    const pg = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: `pg-plan-${suffix}`, config, secret: encryptJson({ password: decodeURIComponent(target.password) }) } });
    const nats = await prisma.resource.create({ data: { projectId: project.id, kind: 'nats', name: `nats-plan-${suffix}`, config: {} } });
    const person = await prisma.user.create({ data: { email: `plan-sql-${suffix}@example.test`, name: `plan sql ${suffix}`, passwordHash: 'x', allProjects: true, role: 'DEVELOPER' } });
    users.push(person.id);
    fake.user = { id: person.id, email: person.email, name: person.name, role: 'DEVELOPER', locale: null };

    const ask = async (prompt: string, changes: PlanChange[], board?: unknown) => {
      fake.reply = (): DashboardPlan => ({ name: 'Siparişler', description: '', range: '', summary: 'Günlük siparişler.', gaps: [], changes });
      const outcome = await planDashboardAction(project.id, { prompt, ...(board ? { board } : {}) });
      if ('pending' in outcome || 'error' in outcome) throw new Error('pending' in outcome ? 'pending' : outcome.error);
      return outcome.plan;
    };

    const plan = await ask('Sipariş hacmi', [
      query('Günlük siparişler', { w: 8, h: 2, resourceId: pg.id, sql: 'SELECT n AS day, n * 2 AS orders FROM generate_series(1, 3) AS n;', view: 'bar', x: 'day', y: ['orders', 'missing'], columns: ['orders=Sipariş', 'ghost=Hayalet'] }, { reason: 'Satış hacmi.' }),
      query('Bozuk', { resourceId: pg.id, sql: `SELECT * FROM no_such_table_${suffix}`, view: 'table' }),
      query('Yanlış kaynak', { resourceId: nats.id, sql: 'SELECT 1' }),
    ]);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ action: 'add', reason: 'Satış hacmi.', widget: { kind: 'query', query: 'pg.sql', params: { sql: 'SELECT n AS day, n * 2 AS orders FROM generate_series(1, 3) AS n' }, view: 'bar', x: 'day', y: ['orders'], split: null } });
    expect(plan.dropped).toMatchObject([
      { title: 'Yanlış kaynak', reason: 'resource', detail: nats.id },
      { title: 'Bozuk', reason: 'query', detail: expect.stringContaining(`no_such_table_${suffix}`) },
    ]);
    const [call] = fake.calls;
    expect(call.context).toContain('<query_sources>');
    expect(call.context).toContain(`- pg-plan-${suffix} (id: ${pg.id}, PostgreSQL)`);
    expect(call.context).toContain('names without a schema resolve in public');
    expect(call.instruction).toContain('- query: the result of one read-only SQL SELECT');

    const { widgets } = applyChanges([], plan.changes);
    expect(await createDashboardAction(project.id, { name: 'Siparişler', description: null, range: '6h', widgets }, false)).toMatchObject({ ok: true });
    const next = await ask('Sadece ikiden büyük günler, tablo olarak ve aramayla', [query('Günlük siparişler', { sql: 'SELECT n AS day, n * 2 AS orders FROM generate_series(1, 3) AS n WHERE n > 2', view: 'table', search: true }, { action: 'update', id: 'w1' })], { name: 'Siparişler', description: null, range: '6h', widgets });
    expect(next.changes).toMatchObject([{ action: 'update', widget: { id: 'w1', view: 'table', w: 8, tools: { search: true } } }]);
    expect(applyChanges(widgets, next.changes).widgets).toHaveLength(1);
  });
});
