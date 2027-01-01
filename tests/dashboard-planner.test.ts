import type { PrismaClient } from '@prisma/client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimOverrides } from '@/core/auth/claims';
import { CLAUDE_TEXT_MAX } from '@/core/claude/limits';
import { TEXT_TOO_LONG } from '@/core/claude/text';
import { arrange } from '@/core/dashboards/layout';
import type { Widget } from '@/core/dashboards/model';
import { readWidgets, widgetSchema } from '@/core/dashboards/model';
import type { DashboardPlan, PlanChange } from '@/core/dashboards/plan';
import type { CurrentBoard, PlannedBoard } from '@/core/dashboards/plan-changes';
import { applyChanges } from '@/core/dashboards/plan-changes';
import type { QueryTable } from '@/core/dashboards/query';
import { connect } from './helpers/api';

const fake = vi.hoisted(() => ({
  user: null as unknown,
  keys: new Map<string, string[]>(),
  apiKey: 'test-key' as string | null,
  reply: null as null | (() => unknown),
  text: '',
  calls: [] as { context: string; instruction: string }[],
  tables: new Map<string, unknown>(),
  ran: [] as { sql: string; range: string }[],
}));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));
vi.mock('@/services/panel/locale', () => ({ getLocale: vi.fn(async () => 'tr'), getTheme: vi.fn(async () => 'dark') }));
vi.mock('@/services/claude/context', () => ({ buildContext: vi.fn(async () => 'LIVE CONTEXT') }));
vi.mock('@/services/metrics/store', async (original) => ({ ...(await original<object>()), latestKeys: vi.fn(async (id: string) => fake.keys.get(id) ?? []) }));
vi.mock('@/services/settings/settings', async (original) => {
  const real = await original<{ assistantSettings: () => Promise<{ analysis: object }> }>();
  return {
    ...real,
    assistantSettings: vi.fn(async () => {
      const settings = await real.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: fake.apiKey, source: fake.apiKey ? 'settings' : 'none' })),
  };
});
vi.mock('@/services/claude/engines', async (original) => ({
  ...(await original<object>()),
  structuredCall: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction });
    if (!fake.reply) throw new Error('no reply prepared');
    return { result: fake.reply(), text: fake.text, model: 'claude-test' };
  }),
}));
vi.mock('@/services/explorer/schema', async (original) => ({
  ...(await original<object>()),
  querySchema: vi.fn(async () => ({ dialect: 'postgres', databases: ['shop'], database: 'shop', home: 'public', truncated: false, at: 0, tables: [{ schema: 'public', name: 'orders', kind: 'table', rows: 900, columns: [{ name: 'status', type: 'text' }, { name: 'total', type: 'numeric' }] }] })),
}));
vi.mock('@/services/dashboards/query', async (original) => ({
  ...(await original<object>()),
  runWidgetQuery: vi.fn(async ({ definition, range }: { definition: { params: { sql: string } }; range: string }) => {
    fake.ran.push({ sql: definition.params.sql, range });
    const table = fake.tables.get(definition.params.sql);
    return table ? { table } : { error: 'relation "gone" does not exist', status: 400 };
  }),
}));

let prisma: PrismaClient;
let count = 0;

beforeAll(async () => {
  prisma = await connect();
});

beforeEach(() => {
  fake.calls.length = 0;
  fake.ran.length = 0;
  fake.tables.clear();
  fake.reply = null;
  fake.text = '';
  fake.apiKey = 'test-key';
});

const change = (action: PlanChange['action'], kind: PlanChange['kind'], settings: Record<string, unknown> = {}, patch: Partial<PlanChange> = {}): PlanChange => ({ action, id: '', kind, reason: '', settings: Object.entries(settings).map(([name, value]) => ({ name, value })) as PlanChange['settings'], sources: [], ...patch });
const answer = (changes: PlanChange[], patch: Partial<DashboardPlan> = {}) => {
  fake.reply = (): DashboardPlan => ({ name: '', description: '', range: '', summary: '', gaps: [], changes, ...patch });
};

async function setup(claims: ClaimOverrides = {}) {
  count += 1;
  const { natsConfigSchema, postgresConfigSchema } = await import('@/core/resources/kinds');
  const project = await prisma.project.create({ data: { name: `Shop ${count}`, slug: `planner-${count}` } });
  const elsewhere = await prisma.project.create({ data: { name: `Other ${count}`, slug: `planner-other-${count}` } });
  const nats = (projectId: string, name: string) => prisma.resource.create({ data: { projectId, kind: 'nats', name, config: natsConfigSchema.parse({ monitorUrl: 'http://nats.acme.test:8222' }) as object } });
  const queue = await nats(project.id, 'nats-prod');
  const foreign = await nats(elsewhere.id, 'nats-other');
  const orders = await prisma.resource.create({ data: { projectId: project.id, kind: 'postgres', name: 'orders-db', config: postgresConfigSchema.parse({ address: 'db.acme.test', database: 'shop', username: 'reader' }) as object } });
  fake.keys.set(queue.id, ['consumer.ORDERS/fulfiller.backlog', 'consumer.ORDERS/fulfiller.ack_rate', 'js.storage_pct']);
  fake.keys.set(foreign.id, ['js.storage_pct']);
  const user = await prisma.user.create({ data: { email: `planner-${count}@acme.test`, name: 'Wizard', role: 'DEVELOPER', passwordHash: 'none' } });
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'DEVELOPER', claims } });
  fake.user = { id: user.id, email: user.email, name: user.name, role: user.role, locale: null, claims: {} };
  return { project, queue, foreign, orders, user };
}

async function ask(projectId: string, prompt: string, board?: CurrentBoard): Promise<{ plan: PlannedBoard; model: string } | { error: string }> {
  const { planDashboardAction } = await import('@/features/dashboards/actions');
  const outcome = await planDashboardAction(projectId, { prompt, ...(board ? { board } : {}) });
  if ('pending' in outcome) throw new Error('still pending');
  return outcome;
}

async function planned(projectId: string, prompt: string, board?: CurrentBoard): Promise<PlannedBoard> {
  const outcome = await ask(projectId, prompt, board);
  if ('error' in outcome) throw new Error(outcome.error);
  return outcome.plan;
}

const latest = async (projectId: string) => (await prisma.analysis.findMany({ where: { projectId, kind: 'dashboard' }, orderBy: { createdAt: 'desc' } }))[0];
const boardOf = (widgets: Widget[], patch: Partial<CurrentBoard> = {}): CurrentBoard => ({ name: 'Operations', description: null, range: '6h', widgets: arrange(widgets), ...patch });

describe('a new board described to Claude', () => {
  it('keeps what the project has, records the call and can be saved', async () => {
    const { project, queue, foreign, user } = await setup();
    answer(
      [
        change('add', 'stat', { title: 'ORDERS birikimi', w: 3, h: 1, resourceId: queue.id, keys: ['consumer.ORDERS/fulfiller.backlog'], warn: 1000, crit: 10_000 }, { reason: 'Birikim ilk sinyal.' }),
        change('add', 'metric', { title: 'Yabancı', resourceId: foreign.id, keys: ['js.storage_pct'] }),
        change('add', 'metric', { title: 'ORDERS hızları', resourceId: queue.id, keys: ['consumer.ORDERS/fulfiller.ack_rate'] }),
      ],
      { name: 'Kuyruklar', summary: 'Hangi tüketicinin geride kaldığını gösterir.', gaps: ['İşleme süresi ölçülmüyor.'], range: '24h' },
    );
    const plan = await planned(project.id, 'NATS kuyrukları geride kalıyor mu?');
    expect(plan).toMatchObject({ name: 'Kuyruklar', range: '24h', dropped: [{ title: 'Yabancı', kind: 'metric', reason: 'resource', detail: foreign.id }] });
    expect(plan.changes.map((item) => [item.action, item.widget.id, item.widget.kind])).toEqual([
      ['add', 'w1', 'stat'],
      ['add', 'w2', 'metric'],
    ]);
    const [call] = fake.calls;
    expect(call.context).toContain('LIVE CONTEXT');
    expect(call.context).toContain(`- nats-prod (id: ${queue.id}, kind: nats)`);
    expect(call.context).toContain('consumer.ORDERS/fulfiller.{backlog, ack_rate}');
    expect(call.context).not.toContain(foreign.id);
    expect(call.context).not.toContain('<current_board>');
    expect(call.context).toContain('<dashboard_request>\nNATS kuyrukları geride kalıyor mu?\n</dashboard_request>');
    expect(call.instruction).toContain('in Turkish');
    expect(call.instruction).not.toContain('\n- slo: ');
    const row = await latest(project.id);
    expect(row).toMatchObject({ status: 'SUCCEEDED', trigger: 'manual', createdById: user.id, model: 'claude-test', summary: 'Hangi tüketicinin geride kaldığını gösterir.', input: { label: 'NATS kuyrukları geride kalıyor mu?', mode: 'new' } });
    expect(row.text).toContain('### Eklenecekler');
    expect(row.text).toContain('**ORDERS birikimi** (3×1): Birikim ilk sinyal.');

    const { createDashboardAction } = await import('@/features/dashboards/actions');
    const made = await createDashboardAction(project.id, { name: plan.name, description: plan.summary, range: plan.range, widgets: applyChanges([], plan.changes).widgets }, false);
    if ('error' in made) throw new Error(made.error);
    const stored = await prisma.dashboard.findUniqueOrThrow({ where: { id: made.id } });
    expect(stored).toMatchObject({ name: 'Kuyruklar', range: '24h' });
    expect(readWidgets(stored.widgets)).toMatchObject([
      { kind: 'stat', key: 'consumer.ORDERS/fulfiller.backlog', col: 0, row: 0 },
      { kind: 'metric', keys: ['consumer.ORDERS/fulfiller.ack_rate'] },
    ]);
  });

  it('gives a board a free name when nobody chose the one that is taken', async () => {
    const { project } = await setup();
    const { createDashboardAction } = await import('@/features/dashboards/actions');
    const make = async (name: string, anyName?: boolean) => {
      const made = await createDashboardAction(project.id, { name, description: null, range: '6h', widgets: [] }, false, anyName);
      return 'error' in made ? made.error : (await prisma.dashboard.findUniqueOrThrow({ where: { id: made.id } })).name;
    };
    expect([await make('Queues'), await make('Queues'), await make('Queues', true), await make('Queues', true)]).toEqual(['Queues', 'dashboards.error.taken', 'Queues 2', 'Queues 3']);
    const long = 'q'.repeat(80);
    expect([await make(long, true), await make(long, true)]).toEqual([long, `${'q'.repeat(76)} 2`]);
  });

  it('says why nothing could be used and keeps the reasons', async () => {
    const { project, queue } = await setup();
    answer([change('add', 'metric', { title: 'Uydurma', resourceId: queue.id, keys: ['made.up'] })], { gaps: ['İşleme süresi ölçülmüyor.'], summary: 'Yok.' });
    expect(await ask(project.id, 'uydurma')).toEqual({ error: 'dashboards.plan.error.empty', dropped: [{ title: 'Uydurma', kind: 'metric', reason: 'keys', detail: 'made.up' }], gaps: ['İşleme süresi ölçülmüyor.'], summary: 'Yok.' });
    const row = await latest(project.id);
    expect(row).toMatchObject({ status: 'FAILED', error: 'Claude proposed 1 change and none could be used: 1 used metric keys the resource does not record.' });
    expect(row.text).toContain('- Uydurma: used metric keys the resource does not record (made.up)');
    expect(row.text).toContain('İşleme süresi ölçülmüyor.');
    answer([]);
    expect(await ask(project.id, 'hiç')).toMatchObject({ error: 'dashboards.plan.error.empty', dropped: [] });
  });

  it('refuses an empty or endless request, people without the right, and works without a key only by saying so', async () => {
    const { project } = await setup();
    expect(await ask(project.id, '   ')).toEqual({ error: 'dashboards.plan.error.prompt' });
    expect(await ask(project.id, 'x'.repeat(CLAUDE_TEXT_MAX + 1))).toEqual({ error: TEXT_TOO_LONG });
    fake.apiKey = null;
    expect(await ask(project.id, 'anahtar yok')).toEqual({ error: 'dashboards.plan.error.noKey' });
    expect(fake.calls).toHaveLength(0);
    fake.apiKey = 'test-key';
    expect(await ask(project.id, 'hata')).toMatchObject({ error: 'no reply prepared' });
    expect(await latest(project.id)).toMatchObject({ status: 'FAILED', error: 'no reply prepared' });
    fake.reply = () => null;
    fake.text = '{"name":"Queues","changes":"none"}';
    expect(await ask(project.id, 'bozuk')).toEqual({ error: 'dashboards.plan.error.unread' });
    fake.text = 'I cannot plan a board without resources.';
    expect(await ask(project.id, 'söz')).toEqual({ error: 'I cannot plan a board without resources.' });
    const reader = await prisma.user.create({ data: { email: 'planner-reader@acme.test', name: 'Reader', role: 'VIEWER', passwordHash: 'none' } });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: reader.id, role: 'VIEWER' } });
    fake.user = { id: reader.id, email: reader.email, name: reader.name, role: 'VIEWER', locale: null, claims: {} };
    await expect(ask(project.id, 'queues')).rejects.toThrow('forbidden');
  });
});

describe('a board changed by describing it', () => {
  const chart = (resourceId: string): Widget => widgetSchema.parse({ id: 'w1', kind: 'metric', title: 'Backlog', w: 6, h: 2, resourceId, keys: ['consumer.ORDERS/fulfiller.backlog'] });
  const note: Widget = { id: 'w2', kind: 'text', title: 'Note', w: 6, h: 1, markdown: 'Read me' };

  it('works out what to add, change and remove, and leaves the rest alone', async () => {
    const { project, queue } = await setup();
    const board = boardOf([chart(queue.id), note]);
    answer([change('update', 'metric', { w: 12, title: 'ORDERS birikimi' }, { id: 'w1', reason: 'Daha geniş.' }), change('remove', 'text', {}, { id: 'w2', reason: 'Not istenmedi.' }), change('add', 'incidents', { search: true })], { summary: 'Grafiği büyüttüm, notu kaldırdım.', name: 'Operations' });
    const plan = await planned(project.id, 'birikim grafiği pano kadar geniş olsun, notu kaldır, olayları ekle', board);
    expect(plan.name).toBeNull();
    expect(plan.changes.map((item) => [item.action, item.widget.id])).toEqual([
      ['update', 'w1'],
      ['remove', 'w2'],
      ['add', 'w3'],
    ]);
    const { widgets, touched } = applyChanges(board.widgets, plan.changes);
    expect(touched).toEqual(['w1', 'w3']);
    expect(widgets).toMatchObject([
      { id: 'w1', w: 12, title: 'ORDERS birikimi', col: 0, row: 0, keys: ['consumer.ORDERS/fulfiller.backlog'] },
      { id: 'w3', kind: 'incidents', search: true, col: 0, row: 2 },
    ]);
    const [call] = fake.calls;
    expect(call.context).toContain('<current_board>\nname: Operations');
    expect(call.context).toContain('"id":"w1","kind":"metric","title":"Backlog"');
    expect(call.instruction).toContain('read it out of the request');
    const row = await latest(project.id);
    expect(row.input).toMatchObject({ mode: 'change' });
    expect(row.text?.split('\n')).toEqual(['Grafiği büyüttüm, notu kaldırdım.', '', '### Eklenecekler', '', '- **Olaylar** (6×2)', '', '### Değişecekler', '', '- **Backlog**: Daha geniş.', '  - Başlık: Backlog → ORDERS birikimi', '  - Genişlik: 6/12 → 12/12', '', '### Kaldırılacaklar', '', '- **Note**: Not istenmedi.']);
  });

  it('takes "nothing to change" for an answer', async () => {
    const { project, queue } = await setup();
    answer([change('update', 'metric', { w: 6 }, { id: 'w1' })], { summary: 'Grafik zaten bu genişlikte.' });
    expect(await planned(project.id, 'grafik yarım genişlikte olsun', boardOf([chart(queue.id)]))).toMatchObject({ changes: [], dropped: [], summary: 'Grafik zaten bu genişlikte.' });
    expect(await latest(project.id)).toMatchObject({ status: 'SUCCEEDED', summary: 'Grafik zaten bu genişlikte.' });
    answer([change('remove', 'text', {}, { id: 'w9' })]);
    expect(await ask(project.id, 'notu kaldır', boardOf([chart(queue.id)]))).toMatchObject({ error: 'dashboards.plan.error.empty', dropped: [{ kind: 'text', reason: 'widget', detail: 'w9' }] });
  });

  it('may take widgets away from a full board', async () => {
    const { project } = await setup();
    const full = boardOf(Array.from({ length: 40 }, (_, index) => ({ ...note, id: `w${index + 1}` })));
    answer([change('remove', 'text', {}, { id: 'w5' }), change('add', 'incidents'), change('add', 'incidents')]);
    const plan = await planned(project.id, 'w5 yerine olaylar', full);
    expect(plan.changes.map((item) => item.action)).toEqual(['remove', 'add']);
    expect(plan.dropped).toMatchObject([{ kind: 'incidents', reason: 'full' }]);
    expect(applyChanges(full.widgets, plan.changes).widgets).toHaveLength(40);
  });

  it('reads a board from the browser with care', async () => {
    const { project } = await setup();
    const { planDashboardAction } = await import('@/features/dashboards/actions');
    answer([], { summary: 'Boş.' });
    await planDashboardAction(project.id, { prompt: 'olur mu', board: { name: 7, range: 'forever', widgets: [{ id: 'x', kind: 'bomb' }, note] } });
    expect(fake.calls[0].context).toContain('<current_board>\nname: \nopens with the last: 6h');
    expect(fake.calls[0].context).toContain('"id":"w2"');
    expect(fake.calls[0].context).not.toContain('bomb');
  });
});

describe('queries Claude writes', () => {
  const GOOD = 'SELECT status, count(*) AS n FROM orders GROUP BY status';
  const table = { columns: [{ key: 'status' }, { key: 'n' }], rows: [{ status: 'paid', n: 4 }, { status: 'open', n: 2 }], truncated: false } as unknown as QueryTable;
  const query = (resourceId: string): Widget => widgetSchema.parse({ id: 'w1', kind: 'query', title: 'Orders', w: 6, h: 2, resourceId, query: 'pg.sql', params: { sql: 'SELECT * FROM gone' }, view: 'table' });

  it('tries them, fits them to the columns that come back and drops the ones that fail', async () => {
    const { project, orders } = await setup();
    fake.tables.set(GOOD, table);
    answer([change('add', 'query', { title: 'Siparişler', resourceId: orders.id, sql: `${GOOD};`, view: 'bar', x: 'status', y: ['n', 'missing'], columns: ['n=Adet'] }), change('add', 'query', { title: 'Bozuk', resourceId: orders.id, sql: 'SELECT * FROM gone' })], { range: '7d' });
    const plan = await planned(project.id, 'sipariş durumları');
    expect(plan.changes.map((item) => item.widget)).toMatchObject([{ kind: 'query', view: 'bar', x: 'status', y: ['n'], params: { sql: GOOD } }]);
    expect(plan.dropped).toEqual([{ title: 'Bozuk', kind: 'query', reason: 'query', detail: 'relation "gone" does not exist' }]);
    expect(fake.ran.map((run) => run.range)).toEqual(['7d', '7d']);
    expect(fake.calls[0].context).toContain('<query_sources>');
    expect(fake.calls[0].context).toContain(`- orders-db (id: ${orders.id}, PostgreSQL)`);
    expect(fake.calls[0].instruction).toContain('- query: the result of one read-only SQL SELECT');
  });

  it('keeps a change of the drawing when the query does not answer, but not new SQL that fails', async () => {
    const { project, orders } = await setup();
    const board = boardOf([query(orders.id)]);
    answer([change('update', 'query', { search: true, pageSize: 25 }, { id: 'w1' })]);
    const drawn = await planned(project.id, 'tabloya arama ekle', board);
    expect(drawn.changes).toMatchObject([{ action: 'update', settings: ['search', 'pageSize'], widget: { tools: { search: true, pageSize: 25 } } }]);
    answer([change('update', 'query', { sql: 'SELECT * FROM nowhere' }, { id: 'w1' })]);
    expect(await ask(project.id, 'başka tablo', board)).toMatchObject({ error: 'dashboards.plan.error.empty', dropped: [{ title: 'Orders', reason: 'query' }] });
    answer([change('update', 'query', { w: 12 }, { id: 'w1' })]);
    fake.ran.length = 0;
    fake.tables.set('SELECT * FROM gone', table);
    expect((await planned(project.id, 'genişlet', board)).changes).toMatchObject([{ settings: ['w'] }]);
  });

  it.each<[string, ClaimOverrides]>([
    ['queries on boards', { 'dashboards.edit.query': 'off' }],
    ['SQL at all', { 'resources.explorer.sql': 'off' }],
  ])('writes none for people who may not write %s', async (_what, claims) => {
    const { project, orders } = await setup(claims);
    fake.tables.set(GOOD, table);
    answer([change('add', 'query', { title: 'Siparişler', resourceId: orders.id, sql: GOOD }), change('add', 'incidents')]);
    const plan = await planned(project.id, 'siparişler ve olaylar');
    expect(plan.changes.map((item) => item.widget.kind)).toEqual(['incidents']);
    expect(plan.dropped).toMatchObject([{ title: 'Siparişler', kind: 'query' }]);
    expect(fake.ran).toEqual([]);
    expect(fake.calls[0].context).not.toContain('<query_sources>');
    expect(fake.calls[0].instruction).not.toContain('read-only SQL SELECT');
  });

  it('stores no new query for people who may not write one, and lets them arrange those that stand', async () => {
    const { project, orders } = await setup({ 'dashboards.edit.query': 'off', 'dashboards.edit.others': 'on' });
    const { createDashboardAction, saveDashboardAction } = await import('@/features/dashboards/actions');
    const { createDashboard } = await import('@/services/dashboards/manage');
    const input = (widgets: Widget[]) => ({ name: 'Orders', description: null, range: '6h' as const, widgets: arrange(widgets) });
    expect(await createDashboardAction(project.id, input([query(orders.id)]), false)).toEqual({ error: 'dashboards.error.query' });
    const owner = await prisma.user.create({ data: { email: `planner-owner-${count}@acme.test`, name: 'Grace', role: 'DEVELOPER', passwordHash: 'none' } });
    const { id } = await createDashboard(project.id, owner.id, input([query(orders.id)]));
    expect(await saveDashboardAction(project.id, id, input([{ ...query(orders.id), w: 12 }]))).toMatchObject({ ok: true });
    expect(await saveDashboardAction(project.id, id, input([{ ...query(orders.id), params: { sql: 'SELECT * FROM users' } } as Widget]))).toEqual({ error: 'dashboards.error.query' });
    expect(await saveDashboardAction(project.id, id, input([query(orders.id), { ...query(orders.id), id: 'w2', resourceId: 'another-database' } as Widget]))).toEqual({ error: 'dashboards.error.query' });
    expect(readWidgets((await prisma.dashboard.findUniqueOrThrow({ where: { id } })).widgets)).toMatchObject([{ w: 12, params: { sql: 'SELECT * FROM gone' } }]);
  });
});
