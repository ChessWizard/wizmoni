import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '@/services/auth/session';
import type { prisma as Client } from '@/services/db/client';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const HOOK = 'https://hooks.slack.test/services/T000/B000/reporttest';
const DAY = 86_400_000;

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER'; locale: string | null },
  posts: [] as { url: string; body: { text?: string; blocks?: unknown[] } }[],
  status: 200,
}));

vi.mock('@/services/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  currentUser: vi.fn(async () => fake.user),
}));

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'tr'),
  getTheme: vi.fn(async () => 'dark'),
}));

describe.skipIf(!url)('dashboard reports on PostgreSQL', () => {
  let prisma: typeof Client;
  let projectId = '';
  let dashboardId = '';
  let slackId = '';
  let quietId = '';
  let hookId = '';
  let userId = '';
  const suffix = Math.random().toString(36).slice(2, 8);
  const saved = { secret: process.env.AUTH_SECRET, url: process.env.WIZMONI_URL, fetch: globalThis.fetch };

  const schedule = (patch: Record<string, unknown> = {}) => ({ channelId: slackId, cadence: 'weekly', hour: 9, minute: 30, weekday: 1, timeZone: 'Europe/Istanbul', range: '24h', formats: ['pdf', 'xlsx'], note: 'Haftalık özet', enabled: true, ...patch });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'reports-pg-test-secret-long-enough-for-wizmoni';
    process.env.WIZMONI_URL = 'https://panel.example.com';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        fake.posts.push({ url: String(input), body: JSON.parse(String(init?.body ?? '{}')) });
        return new Response(fake.status === 200 ? 'ok' : 'invalid_payload', { status: fake.status });
      }),
    );
    ({ prisma } = await import('@/services/db/client'));
    const { channelSecretOf } = await import('@/core/notifications/channels');
    const { encryptSecret } = await import('@/services/auth/crypto');
    const user = await prisma.user.create({ data: { email: `reports-${suffix}@example.com`, name: 'Rapor Sahibi', passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    userId = user.id;
    fake.user = { id: user.id, email: user.email, name: user.name, role: 'OWNER', locale: 'tr' };
    const project = await prisma.project.create({ data: { slug: `reports-pg-${suffix}`, name: 'Rapor Projesi' } });
    projectId = project.id;
    const resource = await prisma.resource.create({ data: { projectId, kind: 'postgres', name: 'orders-db', config: {} } });
    dashboardId = (
      await prisma.dashboard.create({
        data: {
          projectId,
          name: 'Sipariş Panosu',
          description: 'Günlük operasyon özeti',
          range: '6h',
          createdById: userId,
          widgets: [
            { id: 'w1', kind: 'stat', title: 'Bağlantılar', w: 3, h: 1, resourceId: resource.id, key: 'pg.connections', aggregate: 'last', warn: 80, crit: 120 },
            { id: 'w2', kind: 'text', title: 'Not', w: 9, h: 1, markdown: 'Bakım penceresi **02:00–03:00**.' },
          ],
        },
      })
    ).id;
    const slack = (name: string, enabled: boolean, target = HOOK) => prisma.notificationChannel.create({ data: { projectId, kind: 'slack', name, locale: 'tr', enabled, minSeverity: 'INFO', kinds: [], secret: encryptSecret(channelSecretOf({ kind: 'slack', url: target })) } });
    slackId = (await slack('ops-raporlar', true)).id;
    quietId = (await slack('arsiv', false)).id;
    hookId = (await prisma.notificationChannel.create({ data: { projectId, kind: 'webhook', name: 'hook', minSeverity: 'INFO', kinds: [], secret: encryptSecret(channelSecretOf({ kind: 'webhook', url: HOOK, signingSecret: '', headers: [] })) } })).id;
  });

  afterAll(async () => {
    vi.stubGlobal('fetch', saved.fetch);
    process.env.AUTH_SECRET = saved.secret;
    process.env.WIZMONI_URL = saved.url;
    if (!prisma) return;
    if (projectId) await prisma.project.deleteMany({ where: { id: projectId } });
    if (userId) await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('lists Slack channels and saves, pauses, limits and deletes schedules', async () => {
    const actions = await import('@/features/dashboards/report-actions');
    const first = await actions.reportOverviewAction(projectId, dashboardId);
    if ('error' in first) throw new Error(first.error);
    expect(first.overview.channels.map((channel) => [channel.name, channel.enabled])).toEqual([
      ['arsiv', false],
      ['ops-raporlar', true],
    ]);
    expect(first.overview.linksReady).toBe(true);
    expect(await actions.saveReportScheduleAction(projectId, dashboardId, null, schedule({ channelId: hookId }))).toEqual({ error: 'dashboards.report.error.channel' });
    expect(await actions.saveReportScheduleAction(projectId, dashboardId, null, schedule({ weekday: null }))).toEqual({ error: 'dashboards.report.error.weekday' });
    expect(await actions.reportOverviewAction(projectId, 'missing')).toEqual({ error: 'dashboards.error.missing' });

    const created = await actions.saveReportScheduleAction(projectId, dashboardId, null, schedule());
    if ('error' in created) throw new Error(created.error);
    const [view] = created.overview.schedules;
    expect(view).toMatchObject({ cadence: 'weekly', weekday: 1, monthday: null, hour: 9, minute: 30, formats: ['pdf', 'xlsx'], channelName: 'ops-raporlar', owner: 'Rapor Sahibi', enabled: true });
    expect(view.nextRunAt).toBeGreaterThan(Date.now());
    expect(new Date(view.nextRunAt ?? 0).getUTCDay()).toBe(1);
    expect(new Date(view.nextRunAt ?? 0).getUTCHours()).toBe(6);

    const paused = await actions.toggleReportScheduleAction(projectId, dashboardId, view.id, false);
    if ('error' in paused) throw new Error(paused.error);
    expect(paused.overview.schedules[0]).toMatchObject({ enabled: false, nextRunAt: null });
    const resumed = await actions.toggleReportScheduleAction(projectId, dashboardId, view.id, true);
    if ('error' in resumed) throw new Error(resumed.error);
    expect(resumed.overview.schedules[0].nextRunAt).toBe(view.nextRunAt);

    const edited = await actions.saveReportScheduleAction(projectId, dashboardId, view.id, schedule({ cadence: 'monthly', weekday: 3, monthday: 28, hour: 7, minute: 0 }));
    if ('error' in edited) throw new Error(edited.error);
    expect(edited.overview.schedules).toHaveLength(1);
    expect(edited.overview.schedules[0]).toMatchObject({ cadence: 'monthly', weekday: null, monthday: 28 });
    expect(new Date(edited.overview.schedules[0].nextRunAt ?? 0).getUTCDate()).toBe(28);

    for (let index = 1; index < 10; index += 1) expect('overview' in (await actions.saveReportScheduleAction(projectId, dashboardId, null, schedule({ hour: index })))).toBe(true);
    expect(await actions.saveReportScheduleAction(projectId, dashboardId, null, schedule())).toEqual({ error: 'dashboards.report.error.tooMany' });
    const removed = await actions.deleteReportScheduleAction(projectId, dashboardId, view.id);
    if ('error' in removed) throw new Error(removed.error);
    expect(removed.overview.schedules).toHaveLength(9);
    expect(await actions.deleteReportScheduleAction(projectId, dashboardId, view.id)).toEqual({ error: 'dashboards.report.error.schedule' });
    const audits = await prisma.auditEvent.findMany({ where: { projectId, kind: { startsWith: 'dashboard.report' } }, select: { kind: true } });
    expect(new Set(audits.map((entry) => entry.kind))).toEqual(new Set(['dashboard.reportScheduled', 'dashboard.reportScheduleUpdated', 'dashboard.reportUnscheduled']));
    await prisma.reportSchedule.deleteMany({ where: { dashboardId } });
  });

  it('posts a report to Slack with signed links that download the stored snapshot', async () => {
    const actions = await import('@/features/dashboards/report-actions');
    const route = await import('@/app/api/reports/[runId]/[format]/route');
    fake.posts.length = 0;
    const result = await actions.sendReportAction(projectId, dashboardId, { channelId: slackId, range: '24h', formats: ['csv', 'pdf', 'xlsx'], note: 'Bu hafta ödeme hatalarına bakın.', timeZone: 'Europe/Istanbul' });
    if (!('overview' in result)) throw new Error(result.error);
    expect(result.sent).toBe(true);
    expect(fake.posts).toHaveLength(1);
    expect(fake.posts[0].url).toBe(HOOK);
    const message = JSON.stringify(fake.posts[0].body);
    expect(message).toContain('Sipariş Panosu');
    expect(message).toContain('Bu hafta ödeme hatalarına bakın.');
    expect(message).toContain('Pano raporu');
    expect(message).toContain('Son 24 saat');
    const links = [...message.matchAll(/https:\/\/panel\.example\.com\/api\/reports\/(\w+)\/(pdf|xlsx|csv)\?key=([\w.-]+)/g)];
    expect(new Set(links.map((link) => link[2]))).toEqual(new Set(['pdf', 'xlsx', 'csv']));
    expect(message).toContain(`https://panel.example.com/p/reports-pg-${suffix}/dashboards/${dashboardId}`);

    const [run] = result.overview.runs;
    expect(run).toMatchObject({ trigger: 'manual', status: 'sent', channelName: 'ops-raporlar', by: 'Rapor Sahibi', formats: ['pdf', 'xlsx', 'csv'] });
    expect(run.links.map((link) => link.format)).toEqual(['pdf', 'xlsx', 'csv']);
    expect(links[0][1]).toBe(run.id);

    expect(await actions.sendReportAction(projectId, dashboardId, { channelId: slackId, range: '24h', formats: ['pdf'], timeZone: 'UTC' })).toEqual({ error: 'dashboards.report.error.tooSoon' });
    expect(fake.posts).toHaveLength(1);

    const pdfLink = links.find((link) => link[2] === 'pdf');
    const download = (format: string, key: string) => route.GET(new Request(`http://localhost/api/reports/${run.id}/${format}?key=${key}`), { params: Promise.resolve({ runId: run.id, format }) });
    const pdf = await download('pdf', pdfLink?.[3] ?? '');
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toContain('siparis-panosu-');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const xlsxLink = links.find((link) => link[2] === 'xlsx');
    const xlsx = await download('xlsx', xlsxLink?.[3] ?? '');
    expect(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString('latin1')).toBe('PK');
    expect((await download('xlsx', pdfLink?.[3] ?? '')).status).toBe(403);
    const forged = await download('pdf', `${Date.now() + DAY}.${pdfLink?.[3].split('.')[1]}`);
    expect(forged.status).toBe(403);
    expect(await forged.text()).toContain('süresi dolmuş');
    await prisma.reportRun.update({ where: { id: run.id }, data: { snapshot: null } });
    const gone = await download('pdf', pdfLink?.[3] ?? '');
    expect(gone.status).toBe(410);
    expect(await gone.text()).toContain('artık saklanmıyor');
  });

  it('records failures from Slack and from switched off channels', async () => {
    const { sendReport } = await import('@/services/reports/schedules');
    fake.posts.length = 0;
    fake.status = 400;
    const rejected = await sendReport({ projectId, dashboardId, channelId: slackId, range: '6h', formats: ['pdf'], note: '', timeZone: 'UTC', trigger: 'manual', userId, now: Date.now() + 60_000 });
    fake.status = 200;
    expect(rejected.status).toBe('failed');
    expect(rejected.error).toContain('400');
    expect(rejected.error).not.toContain('reporttest');
    const off = await sendReport({ projectId, dashboardId, channelId: quietId, range: '6h', formats: ['pdf'], note: '', timeZone: 'UTC', trigger: 'manual', userId });
    expect(off).toMatchObject({ status: 'failed', error: 'dashboards.report.error.channelOff' });
    expect(fake.posts).toHaveLength(1);
    await expect(sendReport({ projectId, dashboardId, channelId: hookId, range: '6h', formats: ['pdf'], note: '', timeZone: 'UTC', trigger: 'manual', userId })).rejects.toThrow('dashboards.report.error.channel');
    const runs = await prisma.reportRun.findMany({ where: { id: { in: [rejected.runId, off.runId] } }, select: { status: true, finishedAt: true } });
    expect(runs.every((item) => item.status === 'failed' && item.finishedAt)).toBe(true);
  });

  it('sends each due schedule once and tidies old runs', async () => {
    const { reportTick, saveSchedule } = await import('@/services/reports/schedules');
    const { reportScheduleSchema } = await import('@/core/reports/model');
    const now = Date.now() + 120_000;
    await saveSchedule(projectId, dashboardId, null, reportScheduleSchema.parse(schedule({ cadence: 'daily', weekday: null, formats: ['pdf'] })), userId);
    const due = await prisma.reportSchedule.findFirstOrThrow({ where: { dashboardId } });
    await prisma.reportSchedule.update({ where: { id: due.id }, data: { nextRunAt: new Date(now - 60_000) } });
    const old = await prisma.reportRun.create({ data: { dashboardId, channelId: slackId, trigger: 'schedule', range: '24h', formats: ['pdf'], status: 'sent', snapshot: Buffer.from('x'), createdAt: new Date(now - 15 * DAY) } });
    const ancient = await prisma.reportRun.create({ data: { dashboardId, trigger: 'schedule', range: '24h', formats: ['pdf'], status: 'sent', createdAt: new Date(now - 91 * DAY) } });
    const stuck = await prisma.reportRun.create({ data: { dashboardId, trigger: 'manual', range: '24h', formats: ['pdf'], createdAt: new Date(now - 2 * 3_600_000) } });
    fake.posts.length = 0;
    await Promise.all([reportTick(now), reportTick(now)]);
    expect(fake.posts).toHaveLength(1);
    const after = await prisma.reportSchedule.findUniqueOrThrow({ where: { id: due.id } });
    expect(after.lastRunAt?.getTime()).toBe(now);
    expect(after.nextRunAt?.getTime()).toBeGreaterThan(now);
    const sent = await prisma.reportRun.findFirstOrThrow({ where: { scheduleId: due.id } });
    expect(sent).toMatchObject({ trigger: 'schedule', status: 'sent', createdById: userId });
    expect((await prisma.reportRun.findUniqueOrThrow({ where: { id: old.id } })).snapshot).toBeNull();
    expect(await prisma.reportRun.findUnique({ where: { id: ancient.id } })).toBeNull();
    expect(await prisma.reportRun.findUniqueOrThrow({ where: { id: stuck.id } })).toMatchObject({ status: 'failed', error: 'dashboards.report.error.interrupted' });
    await reportTick(now + 1_000);
    expect(fake.posts).toHaveLength(1);
  });

  it('exports for signed-in users and for shared links that allow downloads', async () => {
    const exportRoute = await import('@/app/api/projects/[id]/dashboards/[dashboardId]/export/route');
    const sharedRoute = await import('@/app/api/shared/[token]/export/route');
    const { saveShare } = await import('@/services/dashboards/share');
    const { shareInputSchema } = await import('@/core/dashboards/share');
    const call = (query: string) => exportRoute.GET(new Request(`http://localhost/api/projects/${projectId}/dashboards/${dashboardId}/export?${query}`), { params: Promise.resolve({ id: projectId, dashboardId }) });
    const owner = fake.user;
    fake.user = null;
    expect((await call('format=pdf')).status).toBe(401);
    fake.user = owner;
    expect((await call('format=doc')).status).toBe(400);
    const xlsx = await call('format=xlsx&range=24h&tz=Europe/Istanbul');
    expect(xlsx.status).toBe(200);
    expect(xlsx.headers.get('content-type')).toContain('spreadsheetml');
    expect(xlsx.headers.get('cache-control')).toContain('no-store');
    expect(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString('latin1')).toBe('PK');
    const csv = await call('format=csv&tz=Not/AZone');
    expect(csv.headers.get('content-disposition')).toContain('.zip');
    expect(await prisma.auditEvent.count({ where: { projectId, kind: 'dashboard.exported' } })).toBe(2);

    const view = await saveShare(dashboardId, shareInputSchema.parse({ access: 'public', allowExport: false }), userId);
    const token = view.path.split('/').pop() ?? '';
    const shared = (format: string) => sharedRoute.GET(new Request(`http://localhost/api/shared/${token}/export?format=${format}&range=30d&tz=UTC`), { params: Promise.resolve({ token }) });
    const refused = await shared('pdf');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'dashboards.share.error.export' });
    await saveShare(dashboardId, shareInputSchema.parse({ access: 'public', allowExport: true, allowRange: false }), userId);
    const pdf = await shared('pdf');
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('x-robots-tag')).toContain('noindex');
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await sharedRoute.GET(new Request('http://localhost/api/shared/nope/export?format=pdf'), { params: Promise.resolve({ token: 'nope' }) })).status).toBe(404);
  });
});
