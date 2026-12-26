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

vi.mock('@/services/panel/locale', () => ({
  getLocale: vi.fn(async () => 'en'),
  getTheme: vi.fn(async () => 'dark'),
}));

const DAY = 86_400_000;
const SECRET = 'ease-of-use-test-secret-long-enough-for-wizmoni';

describe.skipIf(!url)('dashboards, saved views, search, status page and on-call on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;

  async function project(name: string, restricted = false) {
    const created = await prisma.project.create({ data: { slug: `eou-${name}-${suffix}`, name: `ease ${name} ${suffix}`, restricted } });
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
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('lets operators build boards inside their project and protects boards they did not make', async () => {
    const { createDashboardAction, deleteDashboardAction, duplicateDashboardAction, saveDashboardAction } = await import('@/features/dashboards/actions');
    const { dashboardList, dashboardOf } = await import('@/services/dashboards/manage');
    const a = await project('dash-a');
    const b = await project('dash-b');
    const ra = await prisma.resource.create({ data: { projectId: a.id, kind: 'redis', name: 'cache', config: {} } });
    const rb = await prisma.resource.create({ data: { projectId: b.id, kind: 'redis', name: 'cache', config: {} } });
    const author = await user('dash-author', 'DEVELOPER');
    const other = await user('dash-other', 'DEVELOPER');
    const admin = await user('dash-admin', 'ADMIN');
    const viewer = await user('dash-viewer', 'VIEWER');
    const board = (widgets: unknown[], name = 'Orders') => ({ name, description: '', range: '24h', widgets });
    const metricOn = (resourceId: string, id = 'w1') => ({ id, kind: 'metric', w: 6, h: 2, resourceId, keys: ['server.cpu'] });

    fake.user = viewer;
    await expect(createDashboardAction(a.id, board([]), false)).rejects.toThrow('forbidden');

    fake.user = author;
    const created = await createDashboardAction(a.id, board([metricOn(ra.id)]), false);
    expect(created).toMatchObject({ ok: true });
    const id = (created as { id: string }).id;
    expect(await createDashboardAction(a.id, board([metricOn(rb.id)], 'Leak'), false)).toEqual({ error: 'dashboards.error.source' });
    expect(await createDashboardAction(a.id, board([]), false)).toEqual({ error: 'dashboards.error.taken' });
    expect(await createDashboardAction(a.id, board([metricOn(ra.id), metricOn(ra.id)], 'Twice'), false)).toEqual({ error: 'dashboards.error.duplicate' });
    const starter = (await createDashboardAction(a.id, board([], 'Starter'), true)) as { id: string };
    expect((await dashboardOf(a.id, starter.id))?.widgets.map((widget) => widget.kind)).toEqual(['resources', 'findings', 'incidents', 'stat', 'metric']);
    await expect(saveDashboardAction(b.id, id, board([], 'Moved'))).rejects.toThrow('forbidden');

    fake.user = other;
    expect(await saveDashboardAction(a.id, id, board([], 'Mine now'))).toEqual({ error: 'dashboards.error.notYours' });
    expect(await deleteDashboardAction(a.id, id)).toEqual({ error: 'dashboards.error.notYours' });
    expect(await duplicateDashboardAction(a.id, id)).toMatchObject({ ok: true });
    expect(await duplicateDashboardAction(a.id, id)).toMatchObject({ ok: true });
    const list = await dashboardList(a.id);
    expect(list.map((row) => row.name).sort()).toEqual(['Orders', 'Orders (copy)', 'Orders (copy 2)', 'Starter'].sort());
    expect(list.find((row) => row.name === 'Orders (copy)')).toMatchObject({ createdById: other.id, widgets: 1, kinds: ['metric'], range: '24h' });

    fake.user = admin;
    expect(await saveDashboardAction(a.id, id, board([metricOn(ra.id), metricOn(ra.id, 'w2')], 'Orders api'))).toEqual({ ok: true, id });
    expect(await dashboardOf(a.id, id)).toMatchObject({ name: 'Orders api', createdById: author.id, range: '24h' });
    expect(await saveDashboardAction(a.id, id, board([], 'Starter'))).toEqual({ error: 'dashboards.error.taken' });

    fake.user = author;
    expect(await deleteDashboardAction(a.id, id)).toEqual({ ok: true, id });
    expect(await dashboardOf(a.id, id)).toBeNull();
    expect(await deleteDashboardAction(a.id, id)).toEqual({ error: 'dashboards.error.missing' });
    expect(await prisma.auditEvent.count({ where: { projectId: a.id, kind: { startsWith: 'dashboard.' } } })).toBe(6);
  });

  it('keeps private views private and lets only the right roles share and pin', async () => {
    const { deleteViewAction, saveViewAction, updateViewAction } = await import('@/features/views/actions');
    const { viewsFor } = await import('@/services/views/manage');
    const { MAX_VIEWS_PER_USER } = await import('@/core/views/model');
    const a = await project('views-a');
    const viewer = await user('views-viewer', 'VIEWER');
    const op = await user('views-op', 'DEVELOPER');
    const other = await user('views-other', 'DEVELOPER');
    const admin = await user('views-admin', 'ADMIN');
    const view = (patch: Record<string, unknown> = {}) => ({ name: 'Critical', path: '/insights', search: '?severity=CRIT&tab=findings', ...patch });

    fake.user = viewer;
    const first = (await saveViewAction(a.id, view())) as { id: string };
    expect(first.id).toBeTruthy();
    expect(await saveViewAction(a.id, view({ shared: true }))).toEqual({ error: 'views.error.share' });
    expect(await saveViewAction(a.id, view({ path: '//evil.example' }))).toEqual({ error: 'views.error.path' });

    fake.user = op;
    expect(await saveViewAction(a.id, view({ shared: true, pinned: true }))).toEqual({ error: 'views.error.pinShared' });
    const shared = (await saveViewAction(a.id, view({ name: 'Team', shared: true }))) as { id: string };
    const own = (await saveViewAction(a.id, view({ name: 'Mine' }))) as { id: string };

    fake.user = other;
    expect(await updateViewAction(a.id, own.id, view({ name: 'Taken' }))).toEqual({ error: 'views.error.missing' });
    expect(await deleteViewAction(a.id, own.id)).toEqual({ error: 'views.error.missing' });
    expect(await updateViewAction(a.id, shared.id, view({ name: 'Taken', shared: true }))).toEqual({ error: 'views.error.notYours' });
    expect(await deleteViewAction(a.id, shared.id)).toEqual({ error: 'views.error.notYours' });
    const seen = await viewsFor(a.id, other.id);
    expect(seen.map((item) => item.name)).toEqual(['Team']);
    expect(seen[0]).toMatchObject({ mine: false, shared: true, owner: op.name, search: '?severity=CRIT&tab=findings' });

    fake.user = admin;
    expect(await updateViewAction(a.id, shared.id, view({ name: 'Team', shared: true, pinned: true }))).toEqual({ ok: true, id: shared.id });
    expect((await viewsFor(a.id, viewer.id)).map((item) => [item.name, item.pinned])).toEqual([
      ['Team', true],
      ['Critical', false],
    ]);

    fake.user = op;
    expect(await updateViewAction(a.id, shared.id, view({ name: 'Team board', shared: true, pinned: true }))).toEqual({ ok: true, id: shared.id });
    expect(await deleteViewAction(a.id, own.id)).toEqual({ ok: true, id: own.id });

    fake.user = viewer;
    await prisma.savedView.createMany({ data: Array.from({ length: MAX_VIEWS_PER_USER - 1 }, (_, index) => ({ projectId: a.id, userId: viewer.id, name: `bulk ${index}`, path: '/insights' })) });
    expect(await saveViewAction(a.id, view({ name: 'One too many' }))).toEqual({ error: 'views.error.tooMany' });
    expect(await deleteViewAction(a.id, first.id)).toEqual({ ok: true, id: first.id });
    expect(await saveViewAction(a.id, view({ name: 'Fits again' }))).toMatchObject({ ok: true });
  });

  it('searches only projects the person can see and only views they may open', async () => {
    const { searchConsole } = await import('@/services/search/search');
    const open = await project('search-open');
    const hidden = await project('search-hidden', true);
    const me = await user('search-me', 'DEVELOPER');
    const someone = await user('search-someone', 'DEVELOPER');
    const token = `zephyr${suffix}`;
    await prisma.resource.create({ data: { projectId: open.id, kind: 'redis', name: `${token} cache`, config: {} } });
    await prisma.resource.create({ data: { projectId: hidden.id, kind: 'redis', name: `${token} vault`, config: {} } });
    await prisma.savedView.create({ data: { projectId: open.id, userId: someone.id, name: `${token} private`, path: '/insights' } });
    await prisma.savedView.create({ data: { projectId: open.id, userId: someone.id, name: `${token} team`, path: '/insights', shared: true } });
    await prisma.dashboard.create({ data: { projectId: hidden.id, name: `${token} hidden board` } });
    const incident = await prisma.incident.create({ data: { projectId: open.id, number: 4242, severity: 'WARN', title: `${token} outage` } });

    const hits = await searchConsole(me, token, { locale: 'en', currentProjectId: open.id });
    const titles = hits.map((hit) => hit.title);
    expect(titles).toEqual(expect.arrayContaining([`${token} cache`, `${token} team`, `#4242 ${token} outage`]));
    expect(titles).not.toContain(`${token} vault`);
    expect(titles).not.toContain(`${token} private`);
    expect(titles).not.toContain(`${token} hidden board`);
    expect(hits.some((hit) => hit.projectId === hidden.id)).toBe(false);
    expect(hits.find((hit) => hit.kind === 'view')).toMatchObject({ href: `/p/${open.slug}/insights`, detail: 'shared' });

    const byNumber = await searchConsole(me, '#4242', { locale: 'en', currentProjectId: open.id });
    expect(byNumber.find((hit) => hit.kind === 'incident' && hit.projectId === open.id)).toMatchObject({ id: incident.id, score: 111, href: `/p/${open.slug}/incidents/4242` });
    expect(await searchConsole(me, '   ', { locale: 'en' })).toEqual([]);

    await prisma.projectMember.create({ data: { projectId: hidden.id, userId: me.id, role: 'VIEWER' } });
    const member = await searchConsole(me, token, { locale: 'en' });
    expect(member.map((hit) => hit.title)).toEqual(expect.arrayContaining([`${token} vault`, `${token} hidden board`]));
  });

  it('publishes only public incidents and updates, with opaque ids and live component levels', async () => {
    const { saveStatusPageAction } = await import('@/features/status/actions');
    const { forgetStatus, publicStatus, statusFeed, statusSettings } = await import('@/services/status/page');
    const a = await project('status-a');
    const b = await project('status-b');
    const op = await user('status-op', 'DEVELOPER');
    const admin = await user('status-admin', 'ADMIN');
    const now = Date.now();
    const db = await prisma.resource.create({ data: { projectId: a.id, kind: 'redis', name: 'api-db', config: {} } });
    const failing = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'api', kind: 'http', config: {}, resourceId: db.id, lastOk: false, failures: 3, failAfter: 2 } });
    const healthy = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'web', kind: 'http', config: {}, lastOk: true } });
    const manual = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'batch', kind: 'http', config: {}, lastOk: false, failures: 9, failAfter: 1 } });
    const foreign = await prisma.syntheticCheck.create({ data: { projectId: b.id, name: 'other', kind: 'http', config: {} } });
    const slug = `eou-${suffix}`;
    const component = (id: string, name: string, checkId: string, automatic = true) => ({ id, name, group: 'Core', source: { type: 'check', id: checkId }, automatic });
    const page = {
      enabled: true,
      slug,
      title: 'Acme status',
      description: '',
      uptimeDays: 30,
      historyDays: 14,
      components: [component('c1', 'API', failing.id), component('c2', 'Web', healthy.id), component('c3', 'Batch', manual.id, false)],
    };

    fake.user = op;
    await expect(saveStatusPageAction(a.id, page)).rejects.toThrow('forbidden');
    fake.user = admin;
    expect(await saveStatusPageAction(a.id, { ...page, components: [component('c1', 'API', foreign.id)] })).toEqual({ error: 'statusPage.error.source' });
    expect(await saveStatusPageAction(a.id, { ...page, slug: 'x' })).toEqual({ error: 'statusPage.error.slug' });
    expect(await saveStatusPageAction(a.id, page)).toEqual({ ok: true });
    expect(await saveStatusPageAction(b.id, { ...page, components: [component('c1', 'Other', foreign.id)] })).toEqual({ error: 'statusPage.error.slugTaken' });
    expect(await statusSettings(a)).toMatchObject({ exists: true, enabled: true, slug, path: `/status/${slug}`, components: page.components.map((item) => ({ ...item, description: '' })) });

    const visible = await prisma.incident.create({
      data: { projectId: a.id, number: 1, severity: 'WARN', title: 'internal replica lag', public: true, publicTitle: 'Elevated API errors', resourceIds: [db.id], startedAt: new Date(now - 3_600_000) },
    });
    const secret = await prisma.incident.create({ data: { projectId: a.id, number: 2, severity: 'CRIT', title: 'internal only', resourceIds: [db.id], startedAt: new Date(now - 1_800_000) } });
    const past = await prisma.incident.create({
      data: { projectId: a.id, number: 3, severity: 'CRIT', status: 'RESOLVED', public: true, resourceIds: [db.id], startedAt: new Date(now - 3 * DAY), resolvedAt: new Date(now - 2 * DAY) },
    });
    await prisma.incidentEvent.createMany({
      data: [
        { incidentId: visible.id, kind: 'update', public: true, detail: { text: 'We are looking into elevated errors.', status: 'investigating' }, at: new Date(now - 3_000_000) },
        { incidentId: visible.id, kind: 'update', public: false, detail: { text: 'rotated the replica password' }, at: new Date(now - 2_000_000) },
        { incidentId: secret.id, kind: 'update', public: true, detail: { text: 'should never show' }, at: new Date(now - 1_000_000) },
      ],
    });

    forgetStatus();
    const status = await publicStatus(slug, now);
    expect(status).not.toBeNull();
    if (!status) return;
    expect(status.level).toBe('partial');
    expect(status.groups.map((group) => [group.name, group.level])).toEqual([['Core', 'partial']]);
    expect(status.groups[0].components.map((item) => [item.name, item.level])).toEqual([
      ['API', 'partial'],
      ['Web', 'operational'],
      ['Batch', 'operational'],
    ]);
    expect(status.groups[0].components[0].days).toHaveLength(30);
    expect(status.groups[0].components[0].days.at(-1)).toMatchObject({ level: 'partial', incidents: 1 });
    expect(status.groups[0].components[1].days.every((day) => day.level === null)).toBe(true);
    expect(status.active).toHaveLength(1);
    expect(status.active[0]).toMatchObject({ title: 'Elevated API errors', status: 'investigating', level: 'partial', components: ['API'] });
    expect(status.active[0].id).toMatch(/^[0-9a-f]{12}$/);
    expect(status.active[0].updates.map((update) => update.text)).toEqual(['We are looking into elevated errors.']);
    expect(status.past).toHaveLength(1);
    expect(status.past[0]).toMatchObject({ title: null, status: 'resolved', level: 'major', components: ['API'] });
    const text = JSON.stringify(status);
    for (const hidden of ['internal', 'rotated', 'should never show', visible.id, secret.id, past.id, db.id, failing.id, a.id]) expect(text).not.toContain(hidden);

    const feed = statusFeed(status, 'en', `https://status.example.test/status/${slug}`);
    expect(feed).toContain('<title>Elevated API errors</title>');
    expect(feed).toContain('<title>Service disruption</title>');
    expect(feed).toContain('Investigating: We are looking into elevated errors.');
    expect(feed).not.toContain('rotated');

    expect(await saveStatusPageAction(a.id, { ...page, enabled: false })).toEqual({ ok: true });
    expect(await publicStatus(slug, now)).toBeNull();
    expect(await publicStatus(`missing-${suffix}`, now)).toBeNull();
  });

  it('returns the specific validation message for camelCase message families', async () => {
    const { saveLogMetricAction } = await import('@/features/reliability/actions');
    const { saveStatusPageAction } = await import('@/features/status/actions');
    const a = await project('keys-a');
    fake.user = await user('keys-admin', 'ADMIN');
    expect(await saveLogMetricAction(a.id, null, { name: ' ', resourceId: 'r' })).toEqual({ error: 'logMetric.error.name' });
    expect(await saveLogMetricAction(a.id, null, { name: 'errors', resourceId: 'r', intervalSec: 30 })).toEqual({ error: 'logMetric.error.interval' });
    expect(await saveStatusPageAction(a.id, { enabled: true, slug: 'valid-slug', title: 'x', components: [], uptimeDays: 90, historyDays: 14 })).toEqual({ error: 'statusPage.error.noComponents' });
    expect(await saveStatusPageAction(a.id, { enabled: false, slug: 'valid-slug', title: 'x', components: [], uptimeDays: 91, historyDays: 14 })).toEqual({ error: 'statusPage.error.days' });
    expect(await saveStatusPageAction(a.id, { enabled: false, slug: 'valid-slug', title: 'x', components: [], uptimeDays: 90, historyDays: 14, noindex: 'yes' })).toEqual({ error: 'form.error.invalid' });
  });

  it('builds the on-call view from the projects the person can see', async () => {
    const { onCallPayload } = await import('@/services/oncall/mobile');
    const a = await project('oncall-a');
    const hidden = await project('oncall-hidden', true);
    const me = await user('oncall-me', 'DEVELOPER');
    const mate = await user('oncall-mate', 'DEVELOPER');
    const viewer = await user('oncall-viewer', 'VIEWER');
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    const tomorrow = Date.parse(`${today}T00:00:00Z`) + DAY;
    await prisma.onCallSchedule.createMany({
      data: [
        { projectId: a.id, name: 'Primary', rotation: { participants: [me.id], lengthDays: 7, handoff: '09:00', start: '2026-12-01' } },
        { projectId: a.id, name: 'Secondary', rotation: { participants: [mate.id, me.id], lengthDays: 1, handoff: '00:00', start: today } },
        { projectId: hidden.id, name: 'Hidden', rotation: { participants: [me.id], lengthDays: 7, handoff: '09:00', start: '2026-12-01' } },
      ],
    });
    await prisma.incident.create({ data: { projectId: a.id, number: 1, severity: 'WARN', ownerId: me.id, title: 'Queue backlog' } });
    const acked = await prisma.incident.create({ data: { projectId: a.id, number: 2, severity: 'CRIT', status: 'ACKNOWLEDGED', title: 'Disk full' } });
    await prisma.incident.create({ data: { projectId: a.id, number: 3, severity: 'CRIT', status: 'RESOLVED' } });
    await prisma.incident.create({ data: { projectId: hidden.id, number: 1, severity: 'CRIT', title: 'Hidden outage' } });
    const finding = (severity: 'CRIT' | 'WARN' | 'INFO', status: 'OPEN' | 'ACKNOWLEDGED', ruleKey: string) =>
      prisma.finding.create({ data: { projectId: a.id, ruleKey, fingerprint: `${ruleKey}-${suffix}`, subject: 'cache', severity, status, params: {}, evidence: {} } });
    const crit = await finding('CRIT', 'OPEN', 'redis.memory_high');
    await finding('INFO', 'OPEN', 'redis.info_only');
    const warn = await finding('WARN', 'ACKNOWLEDGED', 'redis.evictions');
    await prisma.silence.createMany({
      data: [
        { projectId: a.id, reason: 'deploy', matchers: { findingId: crit.id }, startsAt: new Date(now - 3_600_000), endsAt: new Date(now + 3_600_000), createdById: mate.id },
        { projectId: a.id, matchers: { incidentId: acked.id }, startsAt: new Date(now - 60_000), endsAt: new Date(now + 7_200_000) },
        { projectId: a.id, matchers: { ruleKeys: ['redis.evictions'] }, startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000) },
      ],
    });

    const payload = await onCallPayload(me, now);
    expect(payload.me).toEqual({ id: me.id, name: me.name });
    expect(payload.projects.find((item) => item.id === a.id)).toMatchObject({ slug: a.slug, may: { incidents: true, findings: true, silences: true } });
    expect(payload.projects.some((item) => item.id === hidden.id)).toBe(false);
    expect(payload.shifts.filter((item) => item.projectId === a.id).map((item) => [item.scheduleName, item.me, item.name])).toEqual([
      ['Primary', true, me.name],
      ['Secondary', false, mate.name],
    ]);
    expect(payload.shifts.some((item) => item.projectId === hidden.id)).toBe(false);
    expect(payload.next).toEqual({ scheduleName: 'Secondary', projectId: a.id, from: tomorrow, to: tomorrow + DAY });

    const incidents = payload.incidents.filter((item) => item.projectId === a.id);
    expect(incidents.map((item) => [item.number, item.status, item.mine, item.owner])).toEqual([
      [1, 'OPEN', true, me.name],
      [2, 'ACKNOWLEDGED', false, null],
    ]);
    expect(incidents[0].silencedUntil).toBeNull();
    expect(incidents[1].silencedUntil).toBe(now + 7_200_000);
    expect(payload.incidents.some((item) => item.projectId === hidden.id)).toBe(false);

    expect(payload.alerts.filter((item) => item.projectId === a.id).map((item) => [item.id, item.severity, item.silenced])).toEqual([
      [crit.id, 'CRIT', true],
      [warn.id, 'WARN', false],
    ]);
    const silences = payload.silences.filter((item) => item.projectId === a.id);
    expect(silences).toHaveLength(2);
    expect(silences[0]).toMatchObject({ reason: 'deploy', findingRuleKey: 'redis.memory_high', incidentNumber: null, createdBy: mate.name });
    expect(silences[1]).toMatchObject({ reason: null, incidentNumber: 2, findingRuleKey: null, createdBy: null });

    const asViewer = await onCallPayload(viewer, now);
    expect(asViewer.projects.find((item) => item.id === a.id)).toMatchObject({ may: { incidents: false, findings: false, silences: false } });
    expect(asViewer.shifts.filter((item) => item.projectId === a.id).every((item) => !item.me)).toBe(true);
    expect(asViewer.next).toBeNull();
  });
});
