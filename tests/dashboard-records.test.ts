import type { PrismaClient } from '@prisma/client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Access, Claims } from '@/core/auth/claims';
import { FULL_CLAIMS } from '@/core/auth/claims';
import type { Widget, WidgetKind } from '@/core/dashboards/model';
import { widgetQueryOf, widgetQueryParams, widgetSchema } from '@/core/dashboards/model';
import type { WidgetPayload } from '@/services/dashboards/data';
import type { WidgetData } from '@/services/dashboards/widgets';
import type { SeriesPoint } from '@/services/metrics/store';
import { connect } from './helpers/api';

const fake = vi.hoisted(() => ({ user: null as unknown, points: [] as { id: string; key: string; at: number; avg: number; min: number; max: number }[], read: [] as { id: string; at: number }[], asked: [] as { from: number; to: number; tier: string; bucketSec: number }[] }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));
vi.mock('@/services/metrics/store', async (original) => {
  type Window = { from: number; to: number; tier: 'raw' | '1m' | '1h'; bucketSec: number };
  const seriesOf = (id: string, keys: string[], window: Window): Record<string, SeriesPoint[]> =>
    Object.fromEntries(keys.map((key) => [key, fake.points.filter((point) => point.id === id && point.key === key && point.at >= window.from && point.at < window.to).map(({ at, avg, min, max }) => ({ at, avg, min, max }))]));
  return {
    ...(await original<object>()),
    readWindow: vi.fn(async (id: string, keys: string[], window: Window) => {
      fake.asked.push(window);
      return { from: window.from, to: window.to, bucketSec: window.bucketSec, tiers: [window.tier], series: seriesOf(id, keys, window) };
    }),
    readMany: vi.fn(async (ids: string[], keys: string[], window: Window) => {
      fake.asked.push(window);
      return new Map(ids.map((id) => [id, { series: seriesOf(id, keys, window), read: new Set(fake.read.filter((item) => item.id === id).map((item) => item.at)) }]));
    }),
    latestKeys: vi.fn(async (id: string) => [...new Set(fake.points.filter((point) => point.id === id).map((point) => point.key))]),
  };
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 30, 12, 0, 0);

let prisma: PrismaClient;
let count = 0;

beforeAll(async () => {
  prisma = await connect();
});

beforeEach(() => {
  fake.points.length = 0;
  fake.read.length = 0;
  fake.asked.length = 0;
  fake.user = null;
});

const make = (kind: WidgetKind, settings: Record<string, unknown> = {}): Widget => widgetSchema.parse({ id: 'w1', kind, w: 6, h: 2, ...settings });
const flat = (id: string, key: string, at: number, avg: number) => fake.points.push({ id, key, at, avg, min: avg, max: avg });
const accessWith = (change: Partial<Claims> = {}): Access => ({ role: 'DEVELOPER', claims: { ...FULL_CLAIMS, ...change } });

async function setup() {
  count += 1;
  const { proxyConfigSchema, webappConfigSchema } = await import('@/core/resources/kinds');
  const project = await prisma.project.create({ data: { name: `Shop ${count}`, slug: `records-${count}` } });
  const web = (name: string, enabled = true) => prisma.resource.create({ data: { projectId: project.id, kind: 'webapp', name, enabled, config: webappConfigSchema.parse({ url: 'https://shop.acme.test' }) as object, intervalSec: 60 } });
  const shop = await web('Shop');
  const admin = await web('Admin');
  const old = await web('Old shop', false);
  const proxy = await prisma.resource.create({ data: { projectId: project.id, kind: 'proxy', name: 'Front door', config: proxyConfigSchema.parse({ engine: 'nginx', sites: [{ url: 'https://shop.acme.test' }] }) as object, intervalSec: 60 } });
  return { projectId: project.id, slug: project.slug, shop, admin, old, proxy };
}

async function person(projectId: string, name: string, role: 'ADMIN' | 'VIEWER' = 'ADMIN') {
  const user = await prisma.user.create({ data: { email: `${name.toLowerCase()}-${(count += 1)}@acme.test`, name, role: role === 'ADMIN' ? 'DEVELOPER' : 'VIEWER', passwordHash: 'none' } });
  await prisma.projectMember.create({ data: { projectId, userId: user.id, role: role === 'ADMIN' ? 'DEVELOPER' : 'VIEWER' } });
  return user;
}

async function read<K extends WidgetData['kind']>(projectId: string, kind: K, settings: Record<string, unknown> = {}, given: { access?: Access | null; period?: { from: number; to: number } | null } = {}): Promise<Extract<WidgetData, { kind: K }>> {
  const { widgetPayload } = await import('@/services/dashboards/data');
  const { access = accessWith(), period = null } = given;
  const payload: WidgetPayload = await widgetPayload(projectId, make(kind as WidgetKind, settings), '6h', access ? { id: 'u1', access } : null, NOW, period ? { ...period, tier: '1m', bucketSec: 60 } : null);
  if (payload.kind !== 'data' || payload.data.kind !== kind) throw new Error(JSON.stringify(payload));
  return payload.data as Extract<WidgetData, { kind: K }>;
}

describe('what a chart reads', () => {
  it('compares a stretch of time with the one of the same length before it', async () => {
    const { projectId, shop } = await setup();
    const { widgetPayload } = await import('@/services/dashboards/data');
    flat(shop.id, 'web.latency_ms', NOW - HOUR, 200);
    flat(shop.id, 'web.latency_ms', NOW - 7 * HOUR, 100);
    const actor = { id: 'u1', access: accessWith() };
    const payload = await widgetPayload(projectId, make('stat', { resourceId: shop.id, key: 'web.latency_ms', compare: true }), '6h', actor, NOW);
    if (payload.kind !== 'series') throw new Error('no series');
    expect(payload.series.series['web.latency_ms'].map((point) => point.avg)).toEqual([200]);
    expect(payload.series.previous).toMatchObject({ from: NOW - 12 * HOUR, to: NOW - 6 * HOUR });
    expect(payload.series.previous?.series['web.latency_ms'].map((point) => point.avg)).toEqual([100]);
    const plain = await widgetPayload(projectId, make('stat', { resourceId: shop.id, key: 'web.latency_ms' }), '6h', actor, NOW);
    expect(plain.kind === 'series' && plain.series).not.toHaveProperty('previous');
  });

  it('reads the weeks of a heat map in hours, up to the end of a picked period', async () => {
    const { projectId, shop } = await setup();
    const { widgetPayload } = await import('@/services/dashboards/data');
    const heat = make('heatmap', { resourceId: shop.id, key: 'web.latency_ms', days: 14 });
    const actor = { id: 'u1', access: accessWith() };
    await widgetPayload(projectId, heat, '15m', actor, NOW);
    await widgetPayload(projectId, heat, '15m', actor, NOW, { from: NOW - 3 * DAY, to: NOW - DAY, tier: '1m', bucketSec: 60 });
    expect(fake.asked).toEqual([
      { from: NOW - 14 * DAY, to: NOW, tier: '1h', bucketSec: 3_600 },
      { from: NOW - 15 * DAY, to: NOW - DAY, tier: '1h', bucketSec: 3_600 },
    ]);
  });

  it('does not read a resource of another project', async () => {
    const [mine, other] = [await setup(), await setup()];
    const { widgetPayload } = await import('@/services/dashboards/data');
    expect(await widgetPayload(mine.projectId, make('gauge', { resourceId: other.shop.id, key: 'web.latency_ms' }), '6h', { id: 'u1', access: accessWith() }, NOW)).toEqual({ kind: 'error', error: 'explorer.error.missing' });
    expect(fake.asked).toEqual([]);
  });
});

describe('rankings', () => {
  it('order the resources of a kind and say what is missing', async () => {
    const { projectId, shop, admin, old } = await setup();
    flat(shop.id, 'web.latency_ms', NOW - HOUR, 200);
    flat(shop.id, 'web.latency_ms', NOW - 2 * HOUR, 400);
    flat(admin.id, 'web.latency_ms', NOW - HOUR, 900);
    flat(old.id, 'web.latency_ms', NOW - HOUR, 5_000);
    const ranking = { resourceKind: 'webapp', key: 'web.latency_ms' };
    expect(await read(projectId, 'ranking', ranking)).toEqual({ kind: 'ranking', rows: [{ id: admin.id, name: 'Admin', value: 900 }, { id: shop.id, name: 'Shop', value: 300 }], more: 0, silent: 0 });
    expect((await read(projectId, 'ranking', { ...ranking, order: 'asc', aggregate: 'max' })).rows.map((row) => [row.name, row.value])).toEqual([['Shop', 400], ['Admin', 900]]);
    expect((await read(projectId, 'ranking', { ...ranking, resourceIds: [old.id, shop.id] })).rows.map((row) => row.name)).toEqual(['Old shop', 'Shop']);
    expect(await read(projectId, 'ranking', { ...ranking, key: 'web.gone' })).toMatchObject({ rows: [], silent: 2 });
  });

  it('list only as many as were asked for', async () => {
    const { projectId } = await setup();
    const { webappConfigSchema } = await import('@/core/resources/kinds');
    for (let index = 0; index < 5; index += 1) {
      const row = await prisma.resource.create({ data: { projectId, kind: 'webapp', name: `Site ${index}`, config: webappConfigSchema.parse({ url: 'https://shop.acme.test' }) as object } });
      flat(row.id, 'web.latency_ms', NOW - HOUR, index);
    }
    expect(await read(projectId, 'ranking', { resourceKind: 'webapp', key: 'web.latency_ms', limit: 3 })).toMatchObject({ rows: [{ value: 4 }, { value: 3 }, { value: 2 }], more: 2, silent: 2 });
  });
});

describe('the history of states', () => {
  it('reads resources and checks into strips of the same length', async () => {
    const { projectId, shop, admin, proxy } = await setup();
    const check = await prisma.syntheticCheck.create({ data: { projectId, name: 'Front page', kind: 'http', config: {}, intervalSec: 60 } });
    for (let at = NOW - 6 * HOUR; at < NOW; at += 5 * MINUTE) {
      flat(shop.id, 'health.up', at, 1);
      flat(`check:${check.id}`, 'up', at, at >= NOW - HOUR ? 0 : 1);
    }
    await prisma.finding.create({ data: { projectId, resourceId: admin.id, ruleKey: 'webapp.down', fingerprint: 'f', subject: '', severity: 'CRIT', source: 'collector', params: {}, evidence: {}, firstSeenAt: new Date(NOW - 2 * HOUR), lastSeenAt: new Date(NOW), resolvedAt: new Date(NOW - HOUR), status: 'RESOLVED' } });
    const states = await read(projectId, 'states');
    expect(states.rows.map((row) => [row.source, row.name])).toEqual([['resource', 'Admin'], ['resource', 'Front door'], ['resource', 'Shop'], ['check', 'Front page']]);
    const lengths = new Set(states.rows.map((row) => row.marks.length));
    expect([lengths.size, states.bucketSec]).toEqual([1, 300]);
    const [away, , fine, page] = states.rows;
    expect(new Set(fine.marks)).toEqual(new Set(['up']));
    expect(away.marks.filter((mark) => mark === 'down')).toHaveLength(12);
    expect(away.up).toBe(0);
    expect(page.marks.slice(-12)).toEqual(Array.from({ length: 12 }, () => 'down'));
    expect(page.up).toBeCloseTo(5 / 6, 5);
    expect((await read(projectId, 'states', { scope: 'checks' })).rows.map((row) => row.name)).toEqual(['Front page']);
    expect((await read(projectId, 'states', { scope: 'chosen', resourceIds: [proxy.id], checkIds: [] })).rows.map((row) => row.name)).toEqual(['Front door']);
  });

  it('knows earlier outages from the incidents they opened', async () => {
    const { projectId, shop } = await setup();
    const incident = await prisma.incident.create({ data: { projectId, number: 1, severity: 'CRIT', startedAt: new Date(NOW - 5 * HOUR), status: 'RESOLVED', resolvedAt: new Date(NOW - 4 * HOUR) } });
    const detail = { findingId: 'f1', resourceId: shop.id, ruleKey: 'webapp.down' };
    await prisma.incidentEvent.create({ data: { incidentId: incident.id, kind: 'created', detail, at: new Date(NOW - 5 * HOUR + 30_000) } });
    await prisma.incidentEvent.create({ data: { incidentId: incident.id, kind: 'finding.resolved', detail, at: new Date(NOW - 4 * HOUR) } });
    const [row] = (await read(projectId, 'states', { scope: 'chosen', resourceIds: [shop.id] })).rows;
    expect(row.marks.filter((mark) => mark === 'down')).toHaveLength(12);
    expect(row.marks.slice(0, 12).every((mark) => mark === 'none')).toBe(true);
  });
});

describe('who is on call', () => {
  const rotation = (participants: string[]) => ({ participants, lengthDays: 1, handoff: '09:00', start: '2026-12-01' });

  it('names the person now and the next one, with a stand-in marked', async () => {
    const { projectId } = await setup();
    const [wizard, deniz] = [await person(projectId, 'Wizard'), await person(projectId, 'Deniz')];
    await prisma.onCallSchedule.create({ data: { projectId, name: 'Platform', timeZone: 'UTC', rotation: rotation([wizard.id, deniz.id]), overrides: [{ userId: deniz.id, from: NOW - HOUR, to: NOW + HOUR }] } });
    await prisma.onCallSchedule.create({ data: { projectId, name: 'Alone', timeZone: 'UTC', rotation: rotation([wizard.id]) } });
    await prisma.onCallSchedule.create({ data: { projectId, name: 'Broken', timeZone: 'UTC', rotation: {} } });
    const { items } = await read(projectId, 'oncall');
    expect(items.map((item) => item.name)).toEqual(['Alone', 'Broken', 'Platform']);
    expect(items[0]).toMatchObject({ now: { name: 'Wizard', until: null, override: false }, next: null });
    expect(items[1]).toMatchObject({ now: null, next: null });
    expect(items[2].now).toEqual({ name: 'Deniz', until: NOW + HOUR, override: true });
    expect(items[2].next?.from).toBe(NOW + HOUR);
    const one = await prisma.onCallSchedule.findFirstOrThrow({ where: { projectId, name: 'Alone' } });
    expect((await read(projectId, 'oncall', { scheduleIds: [one.id] })).items).toHaveLength(1);
  });
});

describe('deploys and pipelines', () => {
  it('come with the verdict that followed them, newest first and only for the chosen resource', async () => {
    const { projectId, shop, admin } = await setup();
    const deploy = (resourceId: string, version: string, ago: number) => prisma.deployMarker.create({ data: { projectId, resourceId, source: 'github', version, link: 'https://ci.acme.test/1', at: new Date(NOW - ago) } });
    const older = await deploy(shop.id, '41', 3 * HOUR);
    await deploy(shop.id, '42', HOUR);
    await deploy(admin.id, '7', 2 * HOUR);
    await prisma.deployCheck.create({ data: { projectId, deployId: older.id, resourceId: shop.id, status: 'regressed', windowMin: 30, results: [], loadChangePct: 12 } });
    const all = await read(projectId, 'deploys');
    expect(all.items.map((item) => [item.version, item.check?.status ?? null])).toEqual([['42', null], ['7', null], ['41', 'regressed']]);
    expect((await read(projectId, 'deploys', { resourceId: shop.id })).items.map((item) => item.version)).toEqual(['42', '41']);
    expect((await read(projectId, 'deploys', {}, { period: { from: NOW - 150 * MINUTE, to: NOW - 90 * MINUTE } })).items.map((item) => item.version)).toEqual(['7']);
  });

  it('list the runs of a pipeline and sum up the last week only without a picked period', async () => {
    const { projectId } = await setup();
    const credential = await prisma.credential.create({ data: { projectId, kind: 'github', name: 'GitHub', secret: 'x' } });
    const repository = await prisma.codeRepository.create({ data: { projectId, credentialId: credential.id, owner: 'acme', name: 'shop' } });
    const run = (number: number, conclusion: string | null, ago: number) =>
      prisma.pipelineRun.create({ data: { projectId, repositoryId: repository.id, externalId: String(number), number, workflow: 'release', event: 'push', status: conclusion ? 'completed' : 'in_progress', conclusion, url: 'https://ci.acme.test/1', startedAt: new Date(NOW - ago), finishedAt: conclusion ? new Date(NOW - ago + 60_000) : null } });
    await run(1, 'success', 3 * HOUR);
    await run(2, 'failure', 2 * HOUR);
    await run(3, null, HOUR);
    const all = await read(projectId, 'pipelines');
    expect(all.items.map((item) => [item.number, item.repository])).toEqual([[3, 'acme/shop'], [2, 'acme/shop'], [1, 'acme/shop']]);
    expect(all.stats).toMatchObject({ runs: 3, finished: 2, successPct: 50 });
    expect((await read(projectId, 'pipelines', { filter: 'failed' })).items.map((item) => item.number)).toEqual([2]);
    expect(await read(projectId, 'pipelines', {}, { period: { from: NOW - 4 * HOUR, to: NOW - 150 * MINUTE } })).toMatchObject({ items: [{ number: 1 }], stats: null });
  });
});

describe('certificates and keys that end', () => {
  it('shows keys only to people who may see keys', async () => {
    const { projectId, shop } = await setup();
    const certificate = (name: string, days: number) => prisma.certificate.create({ data: { projectId, key: name, source: 'discovered', kind: 'server', name, resourceId: shop.id, notAfter: new Date(NOW + days * DAY + HOUR) } });
    await certificate('shop.acme.test', 5);
    await certificate('gone.acme.test', -2);
    await certificate('later.acme.test', 80);
    await prisma.securityItem.create({ data: { projectId, key: 'k', kind: 'sa-key', severity: 'OK', name: 'deploy key', detail: {}, expiresAt: new Date(NOW + 3 * DAY + HOUR), resourceId: shop.id } });
    const all = await read(projectId, 'certificates');
    expect(all.items.map((item) => [item.name, item.source, item.daysLeft, item.resourceName])).toEqual([
      ['gone.acme.test', 'certificate', -2, 'Shop'],
      ['deploy key', 'key', 3, 'Shop'],
      ['shop.acme.test', 'certificate', 5, 'Shop'],
    ]);
    expect(all).toMatchObject({ total: 3, expired: 1, known: 4 });
    const fewer = await read(projectId, 'certificates', { days: null }, { access: accessWith({ 'security.keys': 'off' }) });
    expect(fewer.items.map((item) => item.name)).toEqual(['gone.acme.test', 'shop.acme.test', 'later.acme.test']);
  });
});

describe('security at a glance', () => {
  it('counts the latest answers, the running attacks and how the scans went', async () => {
    const { projectId, shop } = await setup();
    const run = await prisma.securityScanRun.create({ data: { projectId, name: 'daily', trigger: 'schedule', status: 'SUCCEEDED', scope: {}, marker: 'm', startedAt: new Date(NOW - DAY), passed: 1, failed: 1, crit: 1 } });
    const result = (check: string, state: string, severity: string | null) => prisma.securityScanResult.create({ data: { projectId, runId: run.id, resourceId: shop.id, resourceName: 'Shop', resourceKind: 'webapp', area: 'web', check, state, severity, params: {}, evidence: {}, at: new Date(NOW - DAY) } });
    const { SECURITY_CHECKS } = await import('@/core/security/checks');
    const [first, second] = SECURITY_CHECKS;
    await result(first.key, 'fail', 'CRIT');
    await result(second.key, 'pass', null);
    await prisma.securityAttack.create({ data: { projectId, resourceId: shop.id, type: 'probe', severity: 'WARN', stage: 'attempt', status: 'ACTIVE', startedAt: new Date(NOW - HOUR), lastSeenAt: new Date(NOW), sources: [], routes: [], answers: {}, detail: {}, readUntil: new Date(NOW) } });
    const all = await read(projectId, 'security');
    expect(all).toMatchObject({ passed: 1, failed: 1, crit: 1, attacks: { active: 1, worst: 'WARN' }, blocked: 0, checkedAt: NOW - DAY });
    expect(all.trend).toEqual([{ at: NOW - DAY, failed: 1, crit: 1 }]);
    const one = await read(projectId, 'security', { resourceId: shop.id });
    expect(one).toMatchObject({ failed: 1, blocked: null, trend: [] });
  });
});

describe('costs', () => {
  it('say when no billing is connected and add up the lines when it is', async () => {
    const { projectId } = await setup();
    expect(await read(projectId, 'costs')).toMatchObject({ connected: false, total: 0 });
    const source = await prisma.costSource.create({ data: { projectId, kind: 'gcp', name: 'Billing export', config: {} } });
    const line = (day: number, cost: number, credits = 0) =>
      prisma.costLine.create({ data: { projectId, sourceId: source.id, day: new Date(Date.UTC(2026, 11, day)), account: 'acme-shop', service: day % 2 ? 'Compute' : 'Storage', sku: 's', resourceName: '', globalName: '', region: 'europe-west1', currency: 'EUR', cost, credits } });
    await line(28, 10);
    await line(29, 20, -5);
    await line(22, 8);
    const net = await read(projectId, 'costs', { period: '7d', groupBy: 'service' });
    expect(net).toMatchObject({ connected: true, currency: 'EUR', total: 25 });
    expect(net.groups.map((group) => [group.label, group.total])).toEqual([['Compute', 15], ['Storage', 10]]);
    expect((await read(projectId, 'costs', { period: '7d', metric: 'gross' })).total).toBe(30);
    const picked = await read(projectId, 'costs', {}, { period: { from: Date.UTC(2026, 11, 28), to: Date.UTC(2026, 11, 29) } });
    expect(picked).toMatchObject({ from: '2026-12-28', to: '2026-12-28', total: 10 });
  });
});

describe('a board that is stored', () => {
  it('only takes schedules of its own project', async () => {
    const [mine, other] = [await setup(), await setup()];
    const { createDashboard } = await import('@/services/dashboards/manage');
    const { dashboardInputSchema } = await import('@/core/dashboards/model');
    const wizard = await person(mine.projectId, 'Wizard');
    const schedule = (projectId: string) => prisma.onCallSchedule.create({ data: { projectId, name: 'Platform', timeZone: 'UTC', rotation: {} } });
    const [own, foreign] = [await schedule(mine.projectId), await schedule(other.projectId)];
    const save = (name: string, id: string) => createDashboard(mine.projectId, wizard.id, dashboardInputSchema.parse({ name, widgets: [make('oncall', { scheduleIds: [id] })] }));
    expect((await save('Mine', own.id)).name).toBe('Mine');
    await expect(save('Theirs', foreign.id)).rejects.toMatchObject({ message: 'dashboards.error.source' });
  });

  it('is read by the assistant as stretches of time instead of single marks', async () => {
    const { projectId, slug, shop } = await setup();
    const wizard = await person(projectId, 'Wizard');
    const now = Math.floor(Date.now() / (5 * MINUTE)) * 5 * MINUTE;
    for (let at = now - 7 * HOUR; at <= now; at += 5 * MINUTE) flat(shop.id, 'health.up', at, at >= now - 2 * HOUR && at < now - HOUR ? 0 : 1);
    await prisma.dashboard.create({ data: { projectId, name: 'Operations', range: '6h', createdById: wizard.id, widgets: [make('states', { scope: 'chosen', resourceIds: [shop.id] })] as object[] } });
    const { consoleRead } = await import('@/services/claude/console-reads');
    const answer = await consoleRead('read_dashboard', { id: projectId, slug } as Parameters<typeof consoleRead>[1], wizard.id, { dashboard: 'operations' });
    expect(answer).toMatchObject({ widgets: [{ kind: 'states', value: { more: 0, rows: [{ name: 'Shop', kind: 'webapp', notUp: [{ state: 'down', from: new Date(now - 2 * HOUR).toISOString(), to: new Date(now - HOUR).toISOString() }] }] } }] });
  });
});

describe('who may read a widget', () => {
  const user = async (projectId: string, change: Partial<Claims>) => {
    const row = await person(projectId, 'Reader');
    fake.user = { id: row.id, email: row.email, name: row.name, role: row.role, locale: null, claims: {} };
    if (Object.keys(change).length) await prisma.projectMember.updateMany({ where: { projectId, userId: row.id }, data: { claims: change } });
    return row;
  };
  const ask = async (projectId: string, widget: Widget) => {
    const { GET } = await import('@/app/api/projects/[id]/widgets/route');
    const query = widgetQueryOf(widget);
    if (!query) throw new Error('no query');
    return GET(new Request(`https://console.acme.test/api/projects/${projectId}/widgets?${widgetQueryParams(query)}`), { params: Promise.resolve({ id: projectId }) });
  };

  it('is asked at the address the board reads from', async () => {
    const { projectId } = await setup();
    await user(projectId, { costs: 'none' });
    expect((await ask(projectId, make('oncall'))).status).toBe(200);
    const denied = await ask(projectId, make('costs'));
    expect([denied.status, await denied.json()]).toEqual([403, { error: 'dashboards.widget.noAccess' }]);
    fake.user = null;
    expect((await ask(projectId, make('oncall'))).status).toBe(401);
  });

  it('offers the metrics of a resource or of a whole kind to people who may edit boards', async () => {
    const [{ projectId, shop, admin }, other] = [await setup(), await setup()];
    await user(projectId, {});
    flat(shop.id, 'web.latency_ms', NOW, 1);
    flat(shop.id, 'web.size', NOW, 1);
    flat(admin.id, 'web.latency_ms', NOW, 1);
    const { metricKeysAction } = await import('@/features/dashboards/actions');
    expect(await metricKeysAction(projectId, { resource: shop.id })).toEqual({ keys: ['web.latency_ms', 'web.size'] });
    expect(await metricKeysAction(projectId, { kind: 'webapp' })).toEqual({ keys: ['web.latency_ms', 'web.size'] });
    expect(await metricKeysAction(projectId, { resource: other.shop.id })).toEqual({ error: 'dashboards.error.source' });
    expect(await metricKeysAction(projectId, { kind: 'spaceship' })).toEqual({ error: 'dashboards.error.source' });
  });

  it('follows whoever shared a board, and leaves links to repositories out', async () => {
    const { projectId, shop } = await setup();
    const owner = await user(projectId, {});
    await prisma.deployMarker.create({ data: { projectId, resourceId: shop.id, source: 'github', version: '42', link: 'https://ci.acme.test/1', at: new Date(Date.now() - HOUR) } });
    const board = await prisma.dashboard.create({ data: { projectId, name: 'Shared', range: '6h', createdById: owner.id, widgets: [{ ...make('deploys'), id: 'w1' }, { ...make('costs'), id: 'w2' }, { ...make('gauge', { resourceId: shop.id, key: 'web.latency_ms' }), id: 'w3' }] as object[] } });
    const { saveShare } = await import('@/services/dashboards/share');
    const { shareInputSchema } = await import('@/core/dashboards/share');
    const share = await saveShare(board.id, shareInputSchema.parse({ access: 'public' }), owner.id);
    const token = new URL(share.url ?? '', 'https://console.acme.test').pathname.split('/').pop() ?? '';
    fake.user = null;
    const { GET } = await import('@/app/api/shared/[token]/widget/[widgetId]/route');
    const open = (widgetId: string) => GET(new Request(`https://console.acme.test/api/shared/${token}/widget/${widgetId}`), { params: Promise.resolve({ token, widgetId }) });
    const deploys = (await (await open('w1')).json()) as { data: { items: { version: string; link: string | null }[] } };
    expect(deploys.data.items).toMatchObject([{ version: '42', link: null }]);
    expect((await open('w2')).status).toBe(200);
    await prisma.projectMember.updateMany({ where: { projectId, userId: owner.id }, data: { claims: { costs: 'none' } } });
    const lost = await open('w2');
    expect([lost.status, await lost.json()]).toEqual([502, { error: 'dashboards.share.error.owner' }]);
    await prisma.dashboardShare.updateMany({ where: { dashboardId: board.id }, data: { createdById: null } });
    expect((await open('w1')).status).toBe(502);
    expect((await open('w3')).status).toBe(200);
  });
});
