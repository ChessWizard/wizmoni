import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { DashboardPlan, PlannedWidget } from '@/core/dashboards/plan';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type * as SessionModule from '@/services/auth/session';
import type * as SettingsModule from '@/services/settings/settings';
import type * as StoreModule from '@/services/metrics/store';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  keys: new Map<string, string[]>(),
  apiKey: 'sk-ant-test' as string | null,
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

vi.mock('@/services/metrics/store', async (importOriginal) => ({
  ...(await importOriginal<typeof StoreModule>()),
  latestKeys: vi.fn(async (resourceId: string) => fake.keys.get(resourceId) ?? []),
}));

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: fake.apiKey, source: fake.apiKey ? 'settings' : 'none' })),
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

function widget(patch: Partial<PlannedWidget>): PlannedWidget {
  return {
    kind: 'incidents',
    title: '',
    reason: '',
    w: 6,
    h: 2,
    resourceId: null,
    keys: [],
    aggregate: null,
    direction: null,
    warn: null,
    crit: null,
    severity: null,
    scope: null,
    limit: null,
    targetId: null,
    resourceIds: [],
    markdown: null,
    sql: null,
    database: null,
    view: null,
    x: null,
    y: [],
    split: null,
    columns: [],
    unit: null,
    refresh: null,
    sources: [],
    combine: null,
    computed: [],
    ...patch,
  };
}

describe.skipIf(!url)('Claude dashboard planner on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function user(name: string, role: 'DEVELOPER' | 'VIEWER') {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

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

  it('designs a board from the request, keeps only what the project has and records the call', async () => {
    const { createDashboardAction, planDashboardAction } = await import('@/features/dashboards/actions');
    const { dashboardOf } = await import('@/services/dashboards/manage');
    const project = await prisma.project.create({ data: { slug: `plan-${suffix}`, name: `plan ${suffix}` } });
    const elsewhere = await prisma.project.create({ data: { slug: `plan-other-${suffix}`, name: `plan other ${suffix}` } });
    projects.push(project.id, elsewhere.id);
    const nats = await prisma.resource.create({ data: { projectId: project.id, kind: 'nats', name: 'nats-prod', config: {} } });
    const foreign = await prisma.resource.create({ data: { projectId: elsewhere.id, kind: 'nats', name: 'nats-other', config: {} } });
    fake.keys.set(nats.id, ['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate', 'js.storage_pct']);
    fake.keys.set(foreign.id, ['js.storage_pct']);
    const operator = await user('plan-operator', 'DEVELOPER');
    const viewer = await user('plan-viewer', 'VIEWER');

    fake.user = viewer;
    await expect(planDashboardAction(project.id, { prompt: 'queues', mode: 'new' })).rejects.toThrow('forbidden');

    fake.user = operator;
    expect(await planDashboardAction(project.id, { prompt: '   ', mode: 'new' })).toEqual({ error: 'dashboards.plan.error.prompt' });
    expect(await planDashboardAction(project.id, { prompt: 'x'.repeat(1001), mode: 'new' })).toEqual({ error: 'dashboards.plan.error.long' });
    expect(fake.calls).toHaveLength(0);

    fake.reply = (): DashboardPlan => ({
      name: 'Kuyruklar',
      summary: 'Hangi tüketicinin geride kaldığını gösterir.',
      gaps: ['İşleme süresi ölçülmüyor.'],
      widgets: [
        widget({ kind: 'stat', title: 'ORDERS birikimi', reason: 'Birikim ilk sinyal.', w: 3, h: 1, resourceId: nats.id, keys: ['consumer.ORDERS/fulfiller.backlog'], warn: 1000, crit: 10000 }),
        widget({ kind: 'metric', title: 'Yabancı', resourceId: foreign.id, keys: ['js.storage_pct'] }),
        widget({ kind: 'metric', title: 'ORDERS hızları', resourceId: nats.id, keys: ['consumer.ORDERS/fulfiller.ack_rate'] }),
      ],
    });
    const result = await planDashboardAction(project.id, { prompt: 'NATS kuyrukları geride kalıyor mu?', mode: 'new' });
    if ('pending' in result || 'error' in result) throw new Error('pending' in result ? 'pending' : result.error);
    expect(result.model).toBe('claude-test');
    expect(result.plan.widgets.map((item) => [item.id, item.kind])).toEqual([
      ['w1', 'stat'],
      ['w2', 'metric'],
    ]);
    expect(result.plan.dropped).toEqual([{ title: 'Yabancı', reason: 'resource', detail: foreign.id }]);
    expect(result.plan.notes).toEqual({ w1: 'Birikim ilk sinyal.' });
    const call = fake.calls[0];
    expect(call.context).toContain('LIVE CONTEXT');
    expect(call.context).toContain(`- nats-prod (id: ${nats.id}, kind: nats)`);
    expect(call.context).toContain('consumer.ORDERS/fulfiller.{backlog, ack_rate}');
    expect(call.context).not.toContain(foreign.id);
    expect(call.context).toContain('<dashboard_request>\nNATS kuyrukları geride kalıyor mu?\n</dashboard_request>');
    expect(call.instruction).toContain('in Turkish');
    const analysis = await prisma.analysis.findFirst({ where: { projectId: project.id, kind: 'dashboard' }, orderBy: { createdAt: 'desc' } });
    expect(analysis).toMatchObject({ status: 'SUCCEEDED', trigger: 'manual', createdById: operator.id, model: 'claude-test', summary: 'Hangi tüketicinin geride kaldığını gösterir.' });
    expect((analysis?.input as { label?: string }).label).toBe('NATS kuyrukları geride kalıyor mu?');
    expect(analysis?.text).toContain('**ORDERS birikimi** (3×1): Birikim ilk sinyal.');

    const made = await createDashboardAction(project.id, { name: result.plan.name, description: result.plan.summary, range: '6h', widgets: result.plan.widgets }, false);
    if ('error' in made) throw new Error(made.error);
    expect((await dashboardOf(project.id, made.id))?.widgets).toMatchObject([{ kind: 'stat', key: 'consumer.ORDERS/fulfiller.backlog' }, { kind: 'metric', keys: ['consumer.ORDERS/fulfiller.ack_rate'] }]);

    fake.reply = (): DashboardPlan => ({ name: 'Ek', summary: '', gaps: [], widgets: [widget({ kind: 'findings', resourceId: nats.id, severity: 'CRIT' })] });
    const added = await planDashboardAction(project.id, { prompt: 'kritik bulguları da ekle', mode: 'append', widgets: result.plan.widgets });
    if ('pending' in added || 'error' in added) throw new Error('pending' in added ? 'pending' : added.error);
    expect(added.plan.widgets.map((item) => item.id)).toEqual(['w3']);
    expect(fake.calls[1].context).toContain('<current_board>');
    expect(fake.calls[1].instruction).toContain('Add only the widgets the board is missing');

    fake.reply = (): DashboardPlan => ({ name: 'Boş', summary: '', gaps: ['İşleme süresi ölçülmüyor.'], widgets: [widget({ kind: 'metric', title: 'Uydurma', resourceId: nats.id, keys: ['made.up'] })] });
    expect(await planDashboardAction(project.id, { prompt: 'uydurma', mode: 'new' })).toEqual({
      error: 'dashboards.plan.error.empty',
      dropped: [{ title: 'Uydurma', reason: 'keys', detail: 'made.up' }],
      gaps: ['İşleme süresi ölçülmüyor.'],
    });
    const empty = await prisma.analysis.findFirst({ where: { projectId: project.id, kind: 'dashboard', status: 'FAILED' }, orderBy: { createdAt: 'desc' } });
    expect(empty?.error).toBe('Claude proposed 1 widget and none could be used: 1 used metric keys the resource does not record.');
    expect(empty?.text).toContain('- Uydurma: used metric keys the resource does not record (made.up)');
    expect(empty?.text).toContain('İşleme süresi ölçülmüyor.');

    fake.reply = null;
    expect(await planDashboardAction(project.id, { prompt: 'hata', mode: 'new' })).toEqual({ error: 'no reply prepared' });
    const failed = await prisma.analysis.findMany({ where: { projectId: project.id, kind: 'dashboard', status: 'FAILED' } });
    expect(failed).toHaveLength(2);

    fake.apiKey = null;
    const calls = fake.calls.length;
    expect(await planDashboardAction(project.id, { prompt: 'anahtar yok', mode: 'new' })).toEqual({ error: 'dashboards.plan.error.noKey' });
    expect(fake.calls).toHaveLength(calls);
    fake.apiKey = 'sk-ant-test';
  });
  it('plans SQL query widgets from the database schema and drops the ones whose SQL fails', async () => {
    const { planDashboardAction } = await import('@/features/dashboards/actions');
    const { encryptJson } = await import('@/services/auth/crypto');
    const { postgresConfigSchema } = await import('@/core/resources/kinds');
    const target = new URL(url as string);
    const project = await prisma.project.create({ data: { slug: `plan-sql-${suffix}`, name: `plan sql ${suffix}` } });
    projects.push(project.id);
    const config = postgresConfigSchema.parse({ address: target.hostname, port: Number(target.port || 5432), database: target.pathname.slice(1), username: decodeURIComponent(target.username), sslMode: 'disable' });
    const pg = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: `pg-plan-${suffix}`, config, secret: encryptJson({ password: decodeURIComponent(target.password) }) } });
    const nats = await prisma.resource.create({ data: { projectId: project.id, kind: 'nats', name: `nats-plan-${suffix}`, config: {} } });
    fake.user = await user('plan-sql', 'DEVELOPER');
    fake.calls.length = 0;
    fake.reply = (): DashboardPlan => ({
      name: 'Siparişler',
      summary: 'Günlük siparişler.',
      gaps: [],
      widgets: [
        widget({ kind: 'query', title: 'Günlük siparişler', reason: 'Satış hacmi.', w: 8, h: 2, resourceId: pg.id, sql: 'SELECT n AS day, n * 2 AS orders FROM generate_series(1, 3) AS n;', view: 'bar', x: 'day', y: ['orders', 'missing'], columns: [{ key: 'orders', label: 'Siparişler' }, { key: 'nope', label: 'Yok' }] }),
        widget({ kind: 'query', title: 'Bozuk', resourceId: pg.id, sql: `SELECT * FROM no_such_table_${suffix}`, view: 'table' }),
        widget({ kind: 'query', title: 'Yanlış kaynak', resourceId: nats.id, sql: 'SELECT 1' }),
      ],
    });
    const result = await planDashboardAction(project.id, { prompt: 'Sipariş hacmi', mode: 'new' });
    if ('pending' in result || 'error' in result) throw new Error('pending' in result ? 'pending' : result.error);
    expect(result.plan.widgets).toHaveLength(1);
    expect(result.plan.widgets[0]).toMatchObject({ kind: 'query', query: 'pg.sql', params: { sql: 'SELECT n AS day, n * 2 AS orders FROM generate_series(1, 3) AS n' }, view: 'bar', x: 'day', y: ['orders'], split: null, columns: [{ key: 'orders', label: 'Siparişler', hidden: false }], refresh: '5m' });
    expect(result.plan.dropped).toEqual([
      { title: 'Yanlış kaynak', reason: 'resource', detail: nats.id },
      { title: 'Bozuk', reason: 'query', detail: expect.stringContaining(`no_such_table_${suffix}`) },
    ]);
    const call = fake.calls[0];
    expect(call.context).toContain('<query_sources>');
    expect(call.context).toContain(`- pg-plan-${suffix} (id: ${pg.id}, PostgreSQL)`);
    expect(call.context).toContain('names without a schema resolve in public');
    expect(call.instruction).toContain('- query: the result of one read-only SQL SELECT');
  });
});
