import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

type Role = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof CacheModule>()),
  revalidatePath: vi.fn(),
}));

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const SECRET = 'status-view-test-secret-long-enough-for-wizmoni';

function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

describe.skipIf(!url)('public status page view on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const slos: string[] = [];
  const series: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;

  async function project(name: string) {
    const created = await prisma.project.create({ data: { slug: `spv-${name}-${suffix}`, name: `status view ${name} ${suffix}` } });
    projects.push(created.id);
    return created;
  }

  async function user(name: string, role: Role) {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    process.env.AUTH_SECRET = originalSecret;
    if (!prisma) return;
    await prisma.statusSloDay.deleteMany({ where: { sloId: { in: [...slos, `gone-${suffix}`] } } });
    if (series.length) await (await import('@/services/metrics/store')).deleteResourceMetrics(series);
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('shows only sustained customer-facing problems, measures every bar from real data and explains each state', async () => {
    const { forgetStatus, publicStatus } = await import('@/services/status/page');
    const { explainStatusAction, saveStatusPageAction } = await import('@/features/status/actions');
    const { statusTick } = await import('@/services/status/history');
    const now = Math.floor(Date.now() / MINUTE) * MINUTE;
    const today = Math.floor(now / DAY) * DAY;
    const a = await project('a');
    const b = await project('b');
    const admin = await user('status-admin', 'ADMIN');
    const viewer = await user('status-viewer', 'VIEWER');

    const web = await prisma.syntheticCheck.create({
      data: { projectId: a.id, name: 'storefront', kind: 'http', config: {}, intervalSec: 60, failAfter: 3, failures: 2, lastOk: false, lastRunAt: new Date(now - 30_000) },
    });
    await prisma.checkRun.createMany({
      data: [
        { checkId: web.id, at: new Date(now - 2 * HOUR), ok: true, result: {} },
        { checkId: web.id, at: new Date(now - 2 * MINUTE), ok: false, result: {} },
        { checkId: web.id, at: new Date(now - MINUTE), ok: false, result: {} },
      ],
    });
    const foreign = await prisma.syntheticCheck.create({ data: { projectId: b.id, name: 'elsewhere', kind: 'http', config: {} } });
    const orders = await prisma.resource.create({ data: { projectId: a.id, kind: 'api', name: 'orders-api', config: { errorPct: 1 } } });
    await prisma.resourceState.create({
      data: {
        resourceId: orders.id,
        status: 'DEGRADED',
        lastCollectedAt: new Date(now - 5_000),
        lastSuccessAt: new Date(now - 5_000),
        derived: { kind: 'api', platformInfo: { reachable: false }, errorShare: null, traffic: null, health: null },
      },
    });
    const fulfiller = await prisma.resource.create({ data: { projectId: a.id, kind: 'worker', name: 'fulfiller', config: {} } });
    await prisma.resourceState.create({
      data: {
        resourceId: fulfiller.id,
        status: 'DEGRADED',
        lastCollectedAt: new Date(now - 5_000),
        lastSuccessAt: new Date(now - 5_000),
        derived: { kind: 'worker', instances: 2, consumes: ['orders'], platformInfo: { reachable: false } },
      },
    });

    const slo = (name: string) =>
      prisma.slo.create({ data: { projectId: a.id, name, objective: 99.9, windowDays: 28, indicator: { kind: 'check', checkId: web.id }, alerting: {}, evaluatedUntil: new Date(now) } });
    const messaging = await slo('messaging');
    const payments = await slo('payments');
    slos.push(messaging.id, payments.id);

    const messagingRows: { at: number; good: number; total: number }[] = [];
    for (let hour = 48; hour >= 1; hour -= 1) messagingRows.push({ at: now - 10 * HOUR - hour * HOUR, good: 6000, total: 6000 });
    for (let at = now - 9 * HOUR; at < now; at += MINUTE) messagingRows.push({ at, good: at === now - 20 * MINUTE ? 0 : 100, total: 100 });
    const paymentsRows: { at: number; good: number; total: number }[] = [];
    for (let at = now - 9 * HOUR; at < now; at += MINUTE) paymentsRows.push({ at, good: at >= now - 30 * MINUTE ? 95 : 100, total: 100 });
    await prisma.sloSample.createMany({ data: messagingRows.map((row) => ({ sloId: messaging.id, at: new Date(row.at), good: row.good, total: row.total })) });
    await prisma.sloSample.createMany({ data: paymentsRows.map((row) => ({ sloId: payments.id, at: new Date(row.at), good: row.good, total: row.total })) });
    const archived = utcDay(today - 40 * DAY);
    await prisma.statusSloDay.create({ data: { sloId: messaging.id, day: new Date(`${archived}T00:00:00Z`), good: 990, total: 1000 } });
    await prisma.finding.create({
      data: { projectId: a.id, ruleKey: 'slo.fastBurn', fingerprint: `slo-fast-${suffix}`, subject: 'messaging', severity: 'CRIT', status: 'OPEN', params: {}, evidence: {}, source: 'slo', scopeKey: `slo:${messaging.id}` },
    });

    const slug = `spv-${suffix}`;
    const components = [
      { id: 'web', name: 'Website', group: '', source: { type: 'check', id: web.id } },
      { id: 'api', name: 'API', group: '', source: { type: 'resource', id: orders.id } },
      { id: 'messaging', name: 'Messaging API', group: '', source: { type: 'slo', id: messaging.id } },
      { id: 'payments', name: 'Payments', group: '', source: { type: 'slo', id: payments.id } },
      { id: 'fulfiller', name: 'Fulfiller', group: '', source: { type: 'resource', id: fulfiller.id }, signals: { graceMin: 0, show: { internal: 'degraded' } } },
    ];
    const page = { enabled: true, slug, title: 'Example status', description: '', uptimeDays: 90, historyDays: 14, components };
    fake.user = admin;
    expect(await saveStatusPageAction(a.id, page)).toEqual({ ok: true });

    forgetStatus();
    const status = await publicStatus(slug, now);
    expect(status).not.toBeNull();
    if (!status) return;
    const byId = new Map(status.groups.flatMap((group) => group.components).map((component) => [component.id, component]));
    expect([...byId.values()].map((component) => [component.name, component.level, component.reason, component.measured])).toEqual([
      ['Website', 'operational', null, true],
      ['API', 'operational', null, false],
      ['Messaging API', 'operational', null, true],
      ['Payments', 'degraded', 'errors', true],
      ['Fulfiller', 'degraded', 'internal', false],
    ]);
    expect(status.level).toBe('degraded');
    expect(status.reason).toBeNull();
    const paymentsSince = byId.get('payments')?.since ?? 0;
    expect(paymentsSince).toBeGreaterThan(now - 30 * MINUTE);
    expect(now - paymentsSince).toBeGreaterThanOrEqual(10 * MINUTE);

    const api = byId.get('api');
    expect(api?.uptime).toBeNull();
    expect(api?.days).toHaveLength(90);
    expect(api?.days.every((day) => day.level === null && day.uptime === null)).toBe(true);

    const messagingView = byId.get('messaging');
    if (!messagingView) throw new Error('missing component');
    const perDay = new Map<string, { good: number; total: number }>([[archived, { good: 990, total: 1000 }]]);
    for (const row of messagingRows) {
      const day = perDay.get(utcDay(row.at)) ?? { good: 0, total: 0 };
      perDay.set(utcDay(row.at), { good: day.good + row.good, total: day.total + row.total });
    }
    const good = [...perDay.values()].reduce((sum, day) => sum + day.good, 0);
    const total = [...perDay.values()].reduce((sum, day) => sum + day.total, 0);
    expect(messagingView.days).toHaveLength(90);
    expect(messagingView.measuredDays).toBe(perDay.size);
    expect(messagingView.uptime).toBeCloseTo(good / total, 9);
    for (const bar of messagingView.days) {
      const day = perDay.get(bar.day);
      expect(bar.uptime === null ? null : bar.uptime).toBe(day ? day.good / day.total : null);
    }
    expect(messagingView.days.find((bar) => bar.day === archived)?.uptime).toBeCloseTo(0.99, 9);
    expect(messagingView.days.at(-1)).toMatchObject({ day: utcDay(now), partial: true });

    const stored = await prisma.statusSloDay.findMany({ where: { sloId: messaging.id }, orderBy: { day: 'asc' } });
    const closed = [...perDay.keys()].filter((day) => day !== archived && day < utcDay(now)).sort();
    expect(stored.map((row) => row.day.toISOString().slice(0, 10))).toEqual([archived, ...closed]);
    for (const row of stored.slice(1)) expect(row.good / row.total).toBeCloseTo((perDay.get(row.day.toISOString().slice(0, 10))?.good ?? 0) / (perDay.get(row.day.toISOString().slice(0, 10))?.total ?? 1), 9);

    const text = JSON.stringify(status);
    for (const hidden of [a.id, web.id, orders.id, fulfiller.id, messaging.id, payments.id, 'slo.fastBurn', 'platform', 'orders-api', 'storefront']) expect(text).not.toContain(hidden);

    const draft = { title: 'Example status', components, uptimeDays: 90, historyDays: 14 };
    fake.user = null;
    await expect(explainStatusAction(a.id, draft)).rejects.toThrow('forbidden');
    fake.user = viewer;
    expect(await explainStatusAction(a.id, { ...draft, components: [{ ...components[0], signals: { graceMin: 99 } }] })).toEqual({ error: 'statusPage.error.signals' });
    const explained = await explainStatusAction(a.id, draft);
    if ('error' in explained) throw new Error(explained.error);
    const explain = new Map(explained.explain.map((item) => [item.id, item]));
    expect(explain.get('web')?.sources[0]).toMatchObject({ found: true, reading: 'ok', facts: { type: 'check', failures: 2, failAfter: 3 } });
    expect(explain.get('web')?.state.cause).toBe('clear');
    expect(explain.get('messaging')?.sources[0]).toMatchObject({ reading: 'ok', facts: { type: 'slo', meaning: 'errors', alerts: ['slo.fastBurn'], fastBurn: 14.4, slowBurn: 6 } });
    expect(explain.get('payments')?.state).toMatchObject({ level: 'degraded', reason: 'errors', cause: 'signal' });
    expect(explain.get('payments')?.sources[0].facts).toMatchObject({ type: 'slo', meaning: 'errors' });
    expect(explain.get('api')?.sources[0]).toMatchObject({ reading: 'internal', shownAs: 'operational', facts: { type: 'resource', cause: 'platform', health: false } });
    expect(explain.get('api')?.availability.hint).toBe('healthCheck');
    expect(explain.get('fulfiller')?.state).toMatchObject({ level: 'degraded', reason: 'internal' });
    expect(explain.get('fulfiller')?.availability.hint).toBe('noSource');
    expect(explain.get('messaging')?.availability).toMatchObject({ hint: 'measured', sourceName: 'messaging', hourly: false, measuredDays: perDay.size });

    const withoutWorker = await explainStatusAction(a.id, { ...draft, components: components.filter((component) => component.id !== 'fulfiller') });
    if ('error' in withoutWorker) throw new Error(withoutWorker.error);
    expect(withoutWorker.status).toMatchObject({ level: 'degraded', reason: 'errors' });

    const strange = await explainStatusAction(a.id, { ...draft, components: [{ id: 'x', name: 'Elsewhere', source: { type: 'check', id: foreign.id } }] });
    if ('error' in strange) throw new Error(strange.error);
    expect(strange.explain[0].sources[0]).toMatchObject({ found: false, facts: { type: 'missing' } });
    expect(strange.explain[0].availability.hint).toBe('missing');
    expect(strange.status.groups[0].components[0]).toMatchObject({ level: 'operational', measured: false, uptime: null });
    expect(JSON.stringify(strange)).not.toContain('elsewhere');

    await prisma.statusSloDay.createMany({
      data: [
        { sloId: `gone-${suffix}`, day: new Date(`${utcDay(today - 3 * DAY)}T00:00:00Z`), good: 1, total: 1 },
        { sloId: messaging.id, day: new Date(`${utcDay(today - 500 * DAY)}T00:00:00Z`), good: 1, total: 1 },
      ],
    });
    await statusTick(now);
    const left = await prisma.statusSloDay.findMany({ where: { sloId: { in: [messaging.id, `gone-${suffix}`] } }, orderBy: { day: 'asc' } });
    expect(left.map((row) => [row.sloId, row.day.toISOString().slice(0, 10)])).toEqual([archived, ...closed].map((day) => [messaging.id, day]));
  });

  it('measures an API by its requests and leaves unread and unmeasured time out of the bars and the figure', async () => {
    const { deleteResourceMetrics, watermarks, writeFrame } = await import('@/services/metrics/store');
    const { statusPreview } = await import('@/services/status/page');
    const { statusPreviewSchema } = await import('@/core/status/model');
    const marks = await watermarks();
    const base = Math.max(Date.now(), marks['1m'] ?? 0, marks['1h'] ?? 0) + 3 * DAY;
    const today = Math.floor(base / DAY) * DAY;
    const now = today + 18 * HOUR;
    const c = await project('c');
    const api = await prisma.resource.create({
      data: { projectId: c.id, kind: 'api', name: 'checkout-api', intervalSec: 300, config: { errorPct: 1, health: { target: 'https://checkout.example.test/health' } } },
    });
    const site = await prisma.resource.create({ data: { projectId: c.id, kind: 'endpoint', name: 'storefront-probe', intervalSec: 300, config: { url: 'https://shop.example.test', slowMs: 1000 } } });
    series.push(api.id, site.id);
    await deleteResourceMetrics([api.id, site.id]);
    const frames = async (resourceId: string, from: number, count: number, values: Record<string, number>) => {
      for (let index = 0; index < count; index += 1) await writeFrame(resourceId, from + index * 5 * MINUTE, values);
    };
    const first = today - 2 * DAY;
    await frames(api.id, first + 6 * HOUR, 72, { 'health.up': 0, 'api.error_pct': 0.05, 'api.request_rate': 2, 'api.rate.2xx': 2 });
    await frames(api.id, today - DAY + 3 * HOUR, 10, { 'health.up': 0 });
    await frames(api.id, today + 8 * HOUR, 24, { 'health.up': 1, 'api.error_pct': 0, 'api.request_rate': 2, 'api.rate.2xx': 2 });
    await frames(site.id, first, 72, { 'endpoint.up': 1, 'endpoint.latency_ms': 120 });
    await frames(site.id, first + 6 * HOUR, 24, { 'endpoint.up': 0 });
    await frames(site.id, today, 48, { 'endpoint.up': 1, 'endpoint.latency_ms': 110 });
    await prisma.finding.create({
      data: {
        projectId: c.id,
        resourceId: site.id,
        ruleKey: 'endpoint.unreadable',
        fingerprint: `endpoint-unreadable-${suffix}`,
        subject: 'endpoint',
        severity: 'WARN',
        status: 'RESOLVED',
        params: {},
        evidence: {},
        firstSeenAt: new Date(first + 6 * HOUR),
        lastSeenAt: new Date(first + 8 * HOUR - 5 * MINUTE),
        resolvedAt: new Date(first + 8 * HOUR),
      },
    });

    const input = statusPreviewSchema.parse({
      title: 'Example status',
      uptimeDays: 90,
      historyDays: 14,
      components: [
        { id: 'checkout', name: 'Checkout API', source: { type: 'resource', id: api.id } },
        { id: 'shop', name: 'Shop', source: { type: 'resource', id: site.id } },
      ],
    });
    const preview = await statusPreview({ id: c.id, name: c.name, slug: c.slug }, input, now);
    const byId = new Map(preview.status.groups.flatMap((group) => group.components).map((component) => [component.id, component]));
    const checkout = byId.get('checkout');
    const shop = byId.get('shop');
    if (!checkout || !shop) throw new Error('missing component');
    const day = (at: number) => new Date(at).toISOString().slice(0, 10);

    expect(checkout).toMatchObject({ level: 'operational', measured: true, measuredDays: 2 });
    expect(checkout.uptime).toBeCloseTo((6 * 0.9995 + 2) / 8, 9);
    const checkoutBars = new Map(checkout.days.map((bar) => [bar.day, bar]));
    expect(checkoutBars.get(day(first))).toMatchObject({ level: 'operational', partial: true });
    expect(checkoutBars.get(day(first))?.uptime).toBeCloseTo(0.9995, 9);
    expect(checkoutBars.get(day(first))?.coverage).toBeCloseTo(6 / 24, 9);
    expect(checkoutBars.get(day(today - DAY))).toMatchObject({ uptime: null, level: null });
    expect(checkoutBars.get(day(today))).toMatchObject({ uptime: 1, level: 'operational', partial: true });
    expect(checkoutBars.get(day(today))?.coverage).toBeCloseTo(2 / 18, 9);

    expect(shop).toMatchObject({ level: 'operational', measured: true, measuredDays: 2, uptime: 1 });
    expect(new Map(shop.days.map((bar) => [bar.day, bar])).get(day(first))?.coverage).toBeCloseTo(6 / 24, 9);

    const explain = new Map(preview.explain.map((item) => [item.id, item]));
    expect(explain.get('checkout')?.availability).toMatchObject({ hint: 'measured', requests: true, hourly: true, measuredDays: 2 });
    expect(explain.get('shop')?.availability).toMatchObject({ hint: 'measured', requests: false, measuredDays: 2 });
    expect(explain.get('shop')?.sources[0].facts).toMatchObject({ type: 'resource', unreadableSince: null });
  });
});
