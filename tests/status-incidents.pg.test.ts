import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { prisma as Client } from '@/services/db/client';
import type * as SessionModule from '@/services/auth/session';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

type Role = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null } }));

vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));

vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));

vi.mock('@/services/panel/locale', () => ({ getLocale: vi.fn(async () => 'en'), getTheme: vi.fn(async () => 'dark') }));

const SECRET = 'status-incidents-test-secret-long-enough-for-wizmoni';

describe.skipIf(!url)('status page design, domains and incidents on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;
  const originalUrl = process.env.WIZMONI_URL;

  async function project(name: string) {
    const created = await prisma.project.create({ data: { slug: `spi-${name}-${suffix}`, name: `status ${name} ${suffix}` } });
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
    process.env.WIZMONI_URL = originalUrl;
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('stores the design and the domain, refuses clashes and maps the domain to the page', async () => {
    const { saveStatusPageAction, checkStatusDomainAction } = await import('@/features/status/actions');
    const { statusSettings, publicStatus, forgetStatus } = await import('@/services/status/page');
    const { statusDomains, domainToken, forgetStatusDomains } = await import('@/services/status/domains');
    const a = await project('design-a');
    const b = await project('design-b');
    const admin = await user('design-admin', 'ADMIN');
    const check = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'api', kind: 'http', config: {}, lastOk: true } });
    const checkB = await prisma.syntheticCheck.create({ data: { projectId: b.id, name: 'api', kind: 'http', config: {}, lastOk: true } });
    const domain = `status-${suffix}.acme.io`;
    const page = {
      enabled: true,
      slug: `spi-${suffix}`,
      title: 'Acme',
      uptimeDays: 30,
      historyDays: 14,
      components: [{ id: 'c1', name: 'API', group: '', source: { type: 'check', id: check.id }, automatic: true }],
      domain: `https://${domain.toUpperCase()}/`,
      theme: 'terminal',
      layout: 'cards',
      accent: '#FF0066',
      autoIncidents: 'WARN',
    };
    fake.user = admin;
    expect(await checkStatusDomainAction(a.id)).toEqual({ error: 'statusPage.error.noDomain' });
    expect(await saveStatusPageAction(a.id, page)).toEqual({ ok: true });
    expect(await statusSettings(a)).toMatchObject({ domain, theme: 'terminal', layout: 'cards', accent: '#ff0066', autoIncidents: 'WARN', url: `https://${domain}/` });
    forgetStatus();
    expect(await publicStatus(page.slug)).toMatchObject({ theme: 'terminal', layout: 'cards', accent: '#ff0066', url: `https://${domain}/` });

    const other = { ...page, slug: `spi-b-${suffix}`, components: [{ ...page.components[0], source: { type: 'check', id: checkB.id } }] };
    expect(await saveStatusPageAction(b.id, other)).toEqual({ error: 'statusPage.error.domainTaken' });
    expect(await saveStatusPageAction(b.id, { ...other, slug: page.slug, domain: null })).toEqual({ error: 'statusPage.error.slugTaken' });
    process.env.WIZMONI_URL = `https://console-${suffix}.acme.io/wizmoni`;
    expect(await saveStatusPageAction(b.id, { ...other, domain: `console-${suffix}.acme.io` })).toEqual({ error: 'statusPage.error.domainConsole' });
    process.env.WIZMONI_URL = originalUrl;
    expect(await saveStatusPageAction(b.id, { ...other, domain: 'localhost' })).toEqual({ error: 'statusPage.error.domain' });

    forgetStatusDomains();
    const saved = await prisma.statusPage.findUniqueOrThrow({ where: { projectId: a.id } });
    expect((await statusDomains()).get(domain)).toEqual({ slug: page.slug, token: domainToken(saved.id) });
    expect(await saveStatusPageAction(a.id, { ...page, domain: null })).toEqual({ ok: true });
    expect((await statusDomains()).has(domain)).toBe(false);
  });

  it('shows automatic incidents by threshold and lets operators hide, report, update and resolve them', async () => {
    const actions = await import('@/features/status/actions');
    const { publicStatus, forgetStatus } = await import('@/services/status/page');
    const { statusBoard } = await import('@/services/status/incidents');
    const a = await project('board-a');
    const b = await project('board-b');
    const admin = await user('board-admin', 'ADMIN');
    const op = await user('board-op', 'DEVELOPER');
    const viewer = await user('board-viewer', 'VIEWER');
    const now = Date.now();
    const db = await prisma.resource.create({ data: { projectId: a.id, kind: 'redis', name: 'api-db', config: {} } });
    const lone = await prisma.resource.create({ data: { projectId: a.id, kind: 'redis', name: 'lone', config: {} } });
    const api = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'api', kind: 'http', config: {}, resourceId: db.id, lastOk: true } });
    const web = await prisma.syntheticCheck.create({ data: { projectId: a.id, name: 'web', kind: 'http', config: {}, lastOk: true } });
    const slug = `spi-board-${suffix}`;
    fake.user = admin;
    expect(
      await actions.saveStatusPageAction(a.id, {
        enabled: true,
        slug,
        title: 'Acme',
        uptimeDays: 30,
        historyDays: 14,
        autoIncidents: 'WARN',
        components: [
          { id: 'c1', name: 'API', group: '', source: { type: 'check', id: api.id }, automatic: true },
          { id: 'c2', name: 'Web', group: '', source: { type: 'check', id: web.id }, automatic: true },
        ],
      }),
    ).toEqual({ ok: true });

    const warn = await prisma.incident.create({ data: { projectId: a.id, number: 101, severity: 'WARN', title: 'replica lag', resourceIds: [db.id], startedAt: new Date(now - 600_000) } });
    const info = await prisma.incident.create({ data: { projectId: a.id, number: 102, severity: 'INFO', title: 'minor', resourceIds: [db.id], startedAt: new Date(now - 600_000) } });
    const elsewhere = await prisma.incident.create({ data: { projectId: a.id, number: 103, severity: 'CRIT', title: 'unrelated', resourceIds: [lone.id], startedAt: new Date(now - 600_000) } });
    const foreign = await prisma.incident.create({ data: { projectId: b.id, number: 104, severity: 'CRIT', title: 'other project', resourceIds: [], startedAt: new Date(now - 600_000) } });

    forgetStatus();
    let status = await publicStatus(slug, now);
    expect(status?.active.map((incident) => [incident.title, incident.level, incident.components])).toEqual([[null, 'partial', ['API']]]);
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['partial', 'operational']);
    expect(JSON.stringify(status)).not.toContain('replica lag');

    const board = await statusBoard(a.id, now);
    const shown = Object.fromEntries(board.active.map((incident) => [incident.number, incident.shown]));
    expect(shown).toMatchObject({ 101: 'auto', 102: 'off', 103: 'off' });
    expect(board.active.find((incident) => incident.number === 101)?.matched).toEqual(['c1']);

    fake.user = viewer;
    await expect(actions.setStatusDisplayAction(a.id, warn.id, { shown: false })).rejects.toThrow('forbidden');
    await expect(actions.reportStatusIncidentAction(a.id, { title: 'x', impact: 'none' })).rejects.toThrow('forbidden');
    fake.user = op;
    expect(await actions.setStatusDisplayAction(a.id, foreign.id, { shown: true })).toEqual({ error: 'statusPage.error.incidentMissing' });
    expect(await actions.setStatusDisplayAction(a.id, warn.id, { shown: false })).toEqual({ ok: true });
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: warn.id } })).statusHidden).toBe(true);
    expect(await actions.setStatusDisplayAction(a.id, elsewhere.id, { shown: true, publicTitle: 'Web is slow', impact: 'degraded', components: ['c2', 'missing'] })).toEqual({ ok: true });
    expect(await prisma.incident.findUniqueOrThrow({ where: { id: elsewhere.id } })).toMatchObject({ public: true, statusHidden: false, publicTitle: 'Web is slow', statusImpact: 'degraded', statusComponents: ['c2'] });
    status = await publicStatus(slug, now);
    expect(status?.active.map((incident) => [incident.title, incident.level, incident.components])).toEqual([['Web is slow', 'degraded', ['Web']]]);
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['operational', 'degraded']);

    expect(await actions.reportStatusIncidentAction(a.id, { title: '', impact: 'none' })).toEqual({ error: 'statusPage.error.incidentTitle' });
    const notice = await actions.reportStatusIncidentAction(a.id, { title: 'New region open', impact: 'none', message: 'Frankfurt is live.', status: 'monitoring' });
    expect(notice).toMatchObject({ number: expect.any(Number) });
    const major = await actions.reportStatusIncidentAction(a.id, { title: 'API down', impact: 'major', components: ['c1'], message: 'Investigating.' });
    if (!('number' in notice) || !('number' in major)) throw new Error('report failed');
    const noticeRow = await prisma.incident.findFirstOrThrow({ where: { projectId: a.id, number: notice.number } });
    const majorRow = await prisma.incident.findFirstOrThrow({ where: { projectId: a.id, number: major.number } });
    expect(noticeRow).toMatchObject({ origin: 'manual', severity: 'INFO', public: true, statusImpact: 'none', escalationChoice: 'off', title: 'New region open' });
    expect(majorRow).toMatchObject({ severity: 'CRIT', statusImpact: 'major', statusComponents: ['c1'], resourceIds: [db.id] });

    status = await publicStatus(slug, now + 1000);
    const byTitle = new Map(status?.active.map((incident) => [incident.title, incident]));
    expect(byTitle.get('New region open')).toMatchObject({ notice: true, level: 'operational', status: 'monitoring', components: [] });
    expect(byTitle.get('New region open')?.updates.map((update) => update.text)).toEqual(['Frankfurt is live.']);
    expect(byTitle.get('API down')).toMatchObject({ notice: false, level: 'major', components: ['API'] });
    expect(status?.level).toBe('major');
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['major', 'degraded']);

    expect(await actions.postStatusUpdateAction(a.id, majorRow.id, { text: ' ' })).toEqual({ error: 'statusPage.error.updateText' });
    expect(await actions.postStatusUpdateAction(a.id, majorRow.id, { text: 'Fix deployed, watching.', status: 'monitoring' })).toEqual({ ok: true });
    expect(await actions.resolveStatusIncidentAction(a.id, majorRow.id, { text: 'A bad deploy; rolled back.' })).toEqual({ ok: true });
    expect(await actions.resolveStatusIncidentAction(a.id, majorRow.id, { text: '' })).toEqual({ error: 'statusPage.error.incidentResolved' });
    expect(await actions.postStatusUpdateAction(a.id, majorRow.id, { text: 'late' })).toEqual({ error: 'statusPage.error.incidentResolved' });
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: majorRow.id } })).status).toBe('RESOLVED');

    status = await publicStatus(slug, Date.now() + 2000);
    const resolved = status?.past.find((incident) => incident.title === 'API down');
    expect(resolved).toMatchObject({ status: 'resolved', level: 'major' });
    expect(resolved?.updates.map((update) => [update.status, update.text])).toEqual([
      ['resolved', 'A bad deploy; rolled back.'],
      ['monitoring', 'Fix deployed, watching.'],
      ['investigating', 'Investigating.'],
    ]);
    expect(status?.active.some((incident) => incident.title === 'API down')).toBe(false);
    expect((await statusBoard(a.id)).resolved.map((incident) => incident.number)).toContain(major.number);
    expect(info.id).toBeTruthy();
  });
  it("colours a component from the automatic incident's findings on its own resources, not from the incident's severity", async () => {
    const actions = await import('@/features/status/actions');
    const { publicStatus, forgetStatus } = await import('@/services/status/page');
    const { statusBoard } = await import('@/services/status/incidents');
    const a = await project('impact-a');
    fake.user = await user('impact-admin', 'ADMIN');
    const now = Date.now();
    const edge = await prisma.resource.create({ data: { projectId: a.id, kind: 'api', name: 'edge', config: {} } });
    const worker = await prisma.resource.create({ data: { projectId: a.id, kind: 'worker', name: 'worker', config: {} } });
    const slug = `spi-impact-${suffix}`;
    expect(
      await actions.saveStatusPageAction(a.id, {
        enabled: true,
        slug,
        title: 'Impact',
        uptimeDays: 30,
        historyDays: 14,
        autoIncidents: 'WARN',
        components: [{ id: 'm', name: 'Messaging API', group: '', source: { type: 'resource', id: edge.id }, automatic: false }],
      }),
    ).toEqual({ ok: true });
    const incident = await prisma.incident.create({ data: { projectId: a.id, number: 201, severity: 'CRIT', title: 'mixed', resourceIds: [edge.id, worker.id], rootResourceId: edge.id, startedAt: new Date(now - 600_000) } });
    const finding = (resourceId: string, ruleKey: string, severity: 'WARN' | 'CRIT', status: 'OPEN' | 'RESOLVED' = 'OPEN') =>
      prisma.finding.create({ data: { projectId: a.id, resourceId, ruleKey, fingerprint: `${ruleKey}-${resourceId}-${Math.random()}`, subject: 's', severity, status, params: {}, evidence: {}, incidentId: incident.id } });
    await finding(worker.id, 'forecast.limit', 'CRIT');
    await finding(edge.id, 'api.client_errors.high', 'WARN');

    forgetStatus();
    let status = await publicStatus(slug, now);
    expect(status?.active).toEqual([]);
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['operational']);
    expect((await statusBoard(a.id, now)).active.find((item) => item.number === 201)?.shown).toBe('off');

    const latency = await finding(edge.id, 'api.latency.high', 'CRIT');
    forgetStatus();
    status = await publicStatus(slug, now);
    expect(status?.active.map((item) => [item.level, item.components])).toEqual([['degraded', ['Messaging API']]]);

    await prisma.finding.update({ where: { id: latency.id }, data: { status: 'RESOLVED' } });
    await finding(edge.id, 'api.errors.high', 'CRIT');
    forgetStatus();
    status = await publicStatus(slug, now);
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['major']);

    expect(await actions.setStatusDisplayAction(a.id, incident.id, { shown: true, impact: 'partial', components: [] })).toEqual({ ok: true });
    forgetStatus();
    status = await publicStatus(slug, now);
    expect(status?.groups[0].components.map((item) => item.level)).toEqual(['partial']);
  });
});
