import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLAIMS } from '@/core/auth/claims';
import type * as SessionModule from '@/services/auth/session';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const HOOK = 'https://hooks.slack.test/services/T000/B000/periodtest';
const MINUTE = 60_000;
const NOV = { startDate: '2026-11-01', endDate: '2026-11-30' };
const NOV_WINDOW = { from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 11, 1) };

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  posts: [] as { url: string; body: { text?: string; blocks?: unknown[] } }[],
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'tr'),
  getTheme: vi.fn(async () => 'dark'),
}));

describe.skipIf(!url)('reports for a chosen start and end date', () => {
  let prisma: typeof Client;
  let projectId = '';
  let dashboardId = '';
  let resourceId = '';
  let slackId = '';
  let userId = '';
  const now = Date.now();
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { secret: process.env.AUTH_SECRET, url: process.env.WIZMONI_URL, fetch: globalThis.fetch };
  const recent = { startDate: '', endDate: '' };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'report-periods-pg-test-secret-long-enough';
    process.env.WIZMONI_URL = 'https://panel.example.com';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        fake.posts.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
        return new Response('ok', { status: 200 });
      }),
    );
    ({ prisma } = await import('@/services/db/client'));
    const { channelSecretOf } = await import('@/core/notifications/channels');
    const { encryptSecret } = await import('@/services/auth/crypto');
    const { dateInput } = await import('@/core/reports/model');
    const { writeFrame } = await import('@/services/metrics/store');
    recent.startDate = dateInput(now - 180 * MINUTE, 'UTC');
    recent.endDate = dateInput(now - 60 * MINUTE, 'UTC');
    const user = await prisma.user.create({ data: { email: `periods-${suffix}@example.com`, name: 'Dönem Sahibi', passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    userId = user.id;
    fake.user = { id: user.id, email: user.email, name: user.name, role: 'OWNER', locale: 'tr' };
    projectId = (await prisma.project.create({ data: { slug: `periods-pg-${suffix}`, name: 'Dönem Projesi' } })).id;
    resourceId = (await prisma.resource.create({ data: { projectId, kind: 'postgres', name: 'orders-db', config: {} } })).id;
    for (const [minutes, load] of [
      [200, 1000],
      [170, 10],
      [150, 20],
      [130, 30],
      [30, 5000],
    ] as const)
      await writeFrame(resourceId, now - minutes * MINUTE, { 'pg.connections': load });
    dashboardId = (
      await prisma.dashboard.create({
        data: {
          projectId,
          name: 'Sipariş Panosu',
          range: '6h',
          createdById: userId,
          widgets: [
            { id: 'w1', kind: 'stat', title: 'Bağlantılar', w: 3, h: 1, resourceId, key: 'pg.connections', aggregate: 'avg', warn: null, crit: null },
            { id: 'w2', kind: 'metric', title: '', w: 6, h: 2, resourceId, keys: ['pg.connections'] },
            { id: 'w3', kind: 'findings', title: 'Bulgular', w: 6, h: 2 },
            { id: 'w4', kind: 'incidents', title: 'Olaylar', w: 6, h: 2, scope: 'recent' },
          ],
        },
      })
    ).id;
    const at = (month: number, day: number, hour = 0) => new Date(Date.UTC(2026, month - 1, day, hour));
    const finding = (key: string, firstSeenAt: Date, resolvedAt: Date | null) =>
      prisma.finding.create({ data: { projectId, ruleKey: 'consumer.redelivery', fingerprint: `${key}-${suffix}`, subject: key, severity: 'CRIT', params: {}, evidence: {}, firstSeenAt, lastSeenAt: resolvedAt ?? firstSeenAt, resolvedAt, status: resolvedAt ? 'RESOLVED' : 'OPEN' } });
    await finding('crossed-in', at(10, 25), at(11, 3));
    await finding('cleared-before', at(10, 1), at(10, 10));
    await finding('opened-in', at(11, 10), null);
    await finding('opened-after', at(12, 5), null);
    const incident = (number: number, startedAt: Date, resolvedAt: Date | null) =>
      prisma.incident.create({ data: { projectId, number, severity: 'WARN', title: `Olay ${number}`, startedAt, resolvedAt, status: resolvedAt ? 'RESOLVED' : 'OPEN' } });
    await incident(1, at(11, 2, 10), at(11, 2, 12));
    await incident(2, at(10, 28), at(11, 1, 5));
    await incident(3, at(10, 1), at(10, 2));
    await incident(4, at(12, 3), null);
    await incident(5, at(11, 20), null);
    slackId = (await prisma.notificationChannel.create({ data: { projectId, kind: 'slack', name: 'ops-raporlar', locale: 'tr', enabled: true, minSeverity: 'INFO', kinds: [], secret: encryptSecret(channelSecretOf({ kind: 'slack', url: HOOK })) } })).id;
  });

  afterAll(async () => {
    vi.stubGlobal('fetch', saved.fetch);
    process.env.AUTH_SECRET = saved.secret;
    process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (resourceId) {
      const { deleteResourceMetrics } = await import('@/services/metrics/store');
      await deleteResourceMetrics([resourceId]).catch(() => undefined);
    }
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  const report = async (dates: { startDate: string; endDate: string }) => {
    const { buildReport, reportDashboard } = await import('@/services/reports/build');
    const { customWindow } = await import('@/core/reports/model');
    const dashboard = await reportDashboard(projectId, dashboardId);
    const window = customWindow({ ...dates, timeZone: 'UTC', now });
    if (!dashboard || 'error' in window) throw new Error('setup');
    return buildReport({ projectId, dashboard, range: '6h', window, locale: 'tr', timeZone: 'UTC', actor: { id: userId, access: { role: 'OWNER', claims: DEFAULT_CLAIMS.OWNER } }, link: null, now });
  };

  it('reads metrics only from inside the chosen period', async () => {
    const snapshot = await report(recent);
    expect(snapshot.range).toBe('custom');
    expect(snapshot.rangeLabel).toBe('Özel dönem');
    expect(snapshot.from).toBe(Math.floor((now - 180 * MINUTE) / MINUTE) * MINUTE);
    expect(snapshot.to).toBe(Math.floor((now - 60 * MINUTE) / MINUTE) * MINUTE + MINUTE);
    const [stat, metric] = snapshot.blocks;
    expect(stat.data?.rows.map((row) => row[1].v)).toEqual([10, 20, 30]);
    expect(stat.value?.text).toBe('20');
    expect(metric.chart).toMatchObject({ type: 'line', from: snapshot.from, to: snapshot.to });
    expect(metric.data?.rows.every((row) => Number(row[0].v) >= snapshot.from - 30_000 && Number(row[0].v) < snapshot.to)).toBe(true);
  });

  it('lists the findings and incidents of a past month', async () => {
    const snapshot = await report(NOV);
    expect({ from: snapshot.from, to: snapshot.to }).toEqual(NOV_WINDOW);
    expect(snapshot.periodLabel).toBe('1 Kas 2026 00:00 – 30 Kas 2026 23:59');
    const findings = snapshot.blocks.find((block) => block.id === 'w3');
    expect(findings?.table?.rows.map((row) => row[3].v)).toEqual([Date.UTC(2026, 10, 10), Date.UTC(2026, 9, 25)]);
    expect(findings?.table?.rows.map((row) => row[4].v)).toEqual([null, Date.UTC(2026, 10, 3)]);
    const incidents = snapshot.blocks.find((block) => block.id === 'w4');
    expect(incidents?.table?.rows.map((row) => row[0].v)).toEqual([5, 1, 2]);
    expect(incidents?.note).toBe('Dönemde 2 olay başladı, 2 olay çözüldü');
  });

  it('exports a period from startDate and endDate and records it', async () => {
    const route = await import('@/app/api/projects/[id]/dashboards/[dashboardId]/export/route');
    const call = (query: string) => route.GET(new Request(`http://localhost/api/projects/${projectId}/dashboards/${dashboardId}/export?${query}`), { params: Promise.resolve({ id: projectId, dashboardId }) });
    const csv = await call('format=csv&startDate=2026-11-01&endDate=2026-11-30&tz=UTC');
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-disposition')).toContain('siparis-panosu-2026-11-01_2026-11-30.zip');
    const audit = await prisma.auditEvent.findFirst({ where: { projectId, kind: 'dashboard.exported' }, orderBy: { at: 'desc' } });
    expect(audit?.detail).toMatchObject({ format: 'csv', from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z' });
    const bad = await call('format=pdf&startDate=2026-11-31&endDate=2026-12-01&tz=UTC');
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'dashboards.report.error.dates' });
    expect(await (await call('format=pdf&startDate=2099-01-01&endDate=2099-01-02')).json()).toEqual({ error: 'dashboards.report.error.future' });
    expect(await (await call('format=pdf&startDate=2026-11-02&endDate=2026-11-01')).json()).toEqual({ error: 'dashboards.report.error.order' });
  });

  it('sends a period to Slack and shows it in the history', async () => {
    const actions = await import('@/features/dashboards/report-actions');
    const input = { channelId: slackId, range: '6h', formats: ['pdf', 'xlsx'], note: '', timeZone: 'UTC' };
    expect(await actions.sendReportAction(projectId, dashboardId, { ...input, startDate: '2026-11-01' })).toEqual({ error: 'dashboards.report.error.dates' });
    expect(fake.posts).toHaveLength(0);
    const sent = await actions.sendReportAction(projectId, dashboardId, { ...input, ...NOV });
    if ('error' in sent) throw new Error(sent.error);
    expect(sent.sent).toBe(true);
    expect(JSON.stringify(fake.posts[0].body)).toContain('1 Kas 2026 00:00 – 30 Kas 2026 23:59');
    expect(JSON.stringify(fake.posts[0].body)).toContain('Özel dönem');
    expect(sent.overview.runs[0]).toMatchObject({ range: 'custom', period: NOV_WINDOW, status: 'sent' });
    const run = await prisma.reportRun.findFirst({ where: { dashboardId }, orderBy: { createdAt: 'desc' } });
    expect(run?.periodFrom?.getTime()).toBe(NOV_WINDOW.from);
    expect(run?.periodTo?.getTime()).toBe(NOV_WINDOW.to);
    const audit = await prisma.auditEvent.findFirst({ where: { projectId, kind: 'dashboard.reportSent' }, orderBy: { at: 'desc' } });
    expect(audit?.detail).toMatchObject({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', status: 'sent' });
    const route = await import('@/app/api/reports/[runId]/[format]/route');
    const link = sent.overview.runs[0].links.find((item) => item.format === 'xlsx');
    const download = await route.GET(new Request(`http://localhost${link?.path}`), { params: Promise.resolve({ runId: run?.id ?? '', format: 'xlsx' }) });
    expect(download.headers.get('content-disposition')).toContain('siparis-panosu-2026-11-01_2026-11-30.xlsx');
  });

  it('lets shared links choose a period only when they may change the range', async () => {
    const sharedRoute = await import('@/app/api/shared/[token]/export/route');
    const { saveShare } = await import('@/services/dashboards/share');
    const { shareInputSchema } = await import('@/core/dashboards/share');
    const view = await saveShare(dashboardId, shareInputSchema.parse({ access: 'public', allowExport: true, allowRange: false }), userId);
    const token = view.path.split('/').pop() ?? '';
    const shared = (query: string) => sharedRoute.GET(new Request(`http://localhost/api/shared/${token}/export?format=pdf&tz=UTC&${query}`), { params: Promise.resolve({ token }) });
    const fixed = await shared('startDate=2026-11-01&endDate=2026-11-30');
    expect(fixed.status).toBe(200);
    expect(fixed.headers.get('content-disposition')).not.toContain('2026-11-01_2026-11-30');
    await saveShare(dashboardId, shareInputSchema.parse({ access: 'public', allowExport: true, allowRange: true }), userId);
    const chosen = await shared('startDate=2026-11-01&endDate=2026-11-30');
    expect(chosen.headers.get('content-disposition')).toContain('siparis-panosu-2026-11-01_2026-11-30.pdf');
    expect(await (await shared('startDate=nope&endDate=2026-11-30')).json()).toEqual({ error: 'dashboards.report.error.dates' });
  });
});
