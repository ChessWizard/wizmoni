import type { PrismaClient, Project, Resource, SecurityScanRun } from '@prisma/client';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '@/core/auth/roles';
import { proxyConfigSchema, webappConfigSchema } from '@/core/resources/kinds';
import type { ReportFormat, ScanReportSettings } from '@/core/security/report-settings';
import { reportHref, scanReportSchema, storedReportHref } from '@/core/security/report-settings';
import { readScope } from '@/core/security/scans';
import type * as WorkbookModule from '@/services/documents/workbook';
import { workbookFile } from '@/services/documents/workbook';
import { connect } from './helpers/api';
import { REPORT_ATTACKS, ZAP_REPORT, usualResults } from './helpers/security-report';

const fake = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null; claims: object }, locale: 'en', full: false }));

vi.mock('@/services/auth/session', async (original) => ({ ...(await original<object>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('@/services/panel/locale', async (original) => ({ ...(await original<object>()), getLocale: vi.fn(async () => fake.locale) }));
vi.mock('@/services/documents/workbook', async (original) => {
  const actual = await original<typeof WorkbookModule>();
  return {
    ...actual,
    workbookFile: (input: Parameters<typeof actual.workbookFile>[0]) => {
      if (fake.full) throw new Error('disk full');
      return actual.workbookFile(input);
    },
  };
});
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidatePath: vi.fn() }));

const DAY = 86_400_000;
const AT = Date.UTC(2026, 11, 29, 6);

describe('security reports in the panel', () => {
  let prisma: PrismaClient;
  let project: Project;
  let other: Project;
  let shop: Resource;
  let edge: Resource;
  let count = 0;

  beforeAll(async () => {
    prisma = await connect();
    project = await prisma.project.create({ data: { name: 'Acme Shop', slug: 'acme-reports' } });
    other = await prisma.project.create({ data: { name: 'Acme Bank', slug: 'acme-reports-other' } });
    shop = await prisma.resource.create({ data: { projectId: project.id, name: 'Web shop', kind: 'webapp', config: webappConfigSchema.parse({ url: 'https://shop.acme.dev' }) as object } });
    edge = await prisma.resource.create({ data: { projectId: project.id, name: 'Edge proxy', kind: 'proxy', config: proxyConfigSchema.parse({ engine: 'nginx', sites: [{ url: 'https://shop.acme.dev' }] }) as object } });
  });

  beforeEach(() => {
    fake.locale = 'en';
  });

  async function as(role: Role, claims: object = {}) {
    const email = `${role.toLowerCase()}-report-${(count += 1)}@acme.test`;
    const user = await prisma.user.create({ data: { email, name: 'Robin', role, passwordHash: 'none' } });
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role } });
    fake.user = { id: user.id, email, name: user.name, role, locale: null, claims };
  }

  async function scan(report: Partial<ScanReportSettings> = {}, change: Pick<Partial<SecurityScanRun>, 'status'> = {}): Promise<SecurityScanRun> {
    const run = await prisma.securityScanRun.create({
      data: {
        projectId: project.id,
        name: 'Before the release',
        trigger: 'manual',
        status: 'PARTIAL',
        scope: readScope({}) as object,
        report: scanReportSchema.parse(report),
        marker: `m${(count += 1)}`,
        startedAt: new Date(AT),
        finishedAt: new Date(AT + 90_000),
        ...change,
      },
    });
    await prisma.securityScanResult.createMany({
      data: usualResults().map(({ check, area, subject, state, severity, params, evidence, reason, resourceId }) => ({
        runId: run.id,
        projectId: run.projectId,
        ...(resourceId === null ? { resourceId: null, resourceName: 'Acme Shop', resourceKind: 'project' } : { resourceId: shop.id, resourceName: 'Web shop', resourceKind: 'webapp' }),
        check,
        area,
        subject,
        state,
        severity,
        params: params as object,
        evidence: evidence as object,
        reason,
        at: new Date(AT + 30_000),
      })),
    });
    return run;
  }

  async function attacked(at: number) {
    const { type, stage, severity, status, requests, peakPerMinute, addresses, partial, sources, routes, answers } = REPORT_ATTACKS[0];
    return prisma.securityAttack.create({
      data: {
        ...{ type, stage, severity, status, requests, peakPerMinute, addresses, partial, sources: sources as object, routes: routes as object, answers: answers as object },
        ...{ projectId: project.id, resourceId: edge.id, startedAt: new Date(at), lastSeenAt: new Date(at + 60_000), readUntil: new Date(at + 60_000), detail: {} },
      },
    });
  }

  const files = () => import('@/services/security/report-files');
  const stored = (runId: string) => prisma.securityScanReport.findMany({ where: { runId }, orderBy: { createdAt: 'asc' } });

  describe('files a scan leaves behind', () => {
    it('are made in the chosen formats and language and replace themselves', async () => {
      const { storeReports } = await files();
      const run = await scan({ formats: ['pdf', 'md', 'sarif'], language: 'tr' });
      await storeReports({ run });
      await storeReports({ run });
      const kept = await stored(run.id);
      expect(kept.map((file) => [file.format, file.locale, file.name])).toEqual([
        ['pdf', 'tr', 'Güvenlik raporu Before the release 2026-12-29.pdf'],
        ['md', 'tr', 'Güvenlik raporu Before the release 2026-12-29.md'],
        ['sarif', 'tr', 'Güvenlik raporu Before the release 2026-12-29.sarif'],
      ]);
      expect(kept.every((file) => file.size === file.bytes.length && /^[0-9a-f]{64}$/.test(file.sha256))).toBe(true);
      expect(Buffer.from(kept[1].bytes).toString('utf8')).toContain('(https://console.acme.test/p/acme-reports/security/scans/');
      expect((await prisma.securityScanRun.findUniqueOrThrow({ where: { id: run.id } })).reportError).toBeNull();
    });

    it('are not made without formats, for a scan that failed or was stopped', async () => {
      const { storeReports } = await files();
      const runs = [await scan(), await scan({ formats: ['md'] }, { status: 'FAILED' }), await scan({ formats: ['md'] }, { status: 'CANCELLED' })];
      for (const run of runs) {
        await storeReports({ run });
        expect(await stored(run.id)).toEqual([]);
      }
    });

    it('hold only the problems, and no attacks, when that was chosen', async () => {
      const { storeReports } = await files();
      await attacked(AT - 3_600_000);
      const [full, brief] = [await scan({ formats: ['json'] }), await scan({ formats: ['json'], contents: 'problems', attacks: false })];
      const read = async (run: SecurityScanRun) => {
        await storeReports({ run });
        return JSON.parse(Buffer.from((await stored(run.id))[0].bytes).toString('utf8'));
      };
      const [all, less] = [await read(full), await read(brief)];
      expect(all.attacks.length).toBeGreaterThan(0);
      expect(less).not.toHaveProperty('attacks');
      expect(less.results.length).toBeLessThan(all.results.length);
      expect(new Set(less.results.map((row: { state: string }) => row.state))).toEqual(new Set(['fail', 'error']));
    });

    it('say on the scan why they are missing', async () => {
      const { storeReports } = await files();
      const run = await scan({ formats: ['md', 'xlsx'] });
      fake.full = true;
      await storeReports({ run });
      fake.full = false;
      expect((await stored(run.id)).map((file) => file.format)).toEqual(['md']);
      expect((await prisma.securityScanRun.findUniqueOrThrow({ where: { id: run.id } })).reportError).toContain('disk full');
    });
  });

  describe('links to the files', () => {
    async function open(path: string): Promise<Response> {
      const url = new URL(path, 'https://console.acme.test');
      const [runId, format] = url.pathname.split('/').slice(-2);
      const { GET } = await import('@/app/api/security/report/[runId]/[format]/route');
      return GET(new Request(url), { params: Promise.resolve({ runId, format }) });
    }

    it('open the file without signing in, until they expire', async () => {
      const { storeReports, reportLinks, securityReportPath, reportKeyValid } = await files();
      const run = await scan({ formats: ['pdf', 'xlsx'], links: true });
      await storeReports({ run });
      fake.user = null;
      const links = await reportLinks(run);
      expect(links.map((link) => link.format)).toEqual(['pdf', 'xlsx']);
      expect(links[0].url).toMatch(/^https:\/\/console\.acme\.test\/api\/security\/report\//);
      const answer = await open(links[0].url);
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-disposition')).toContain('attachment');
      expect(answer.headers.get('cache-control')).toContain('no-store');
      expect(Buffer.from(await answer.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
      const key = new URL(links[0].url).searchParams.get('key')!;
      expect(reportKeyValid(run.id, 'pdf', key)).toBe(true);
      expect(reportKeyValid(run.id, 'xlsx', key)).toBe(false);
      expect(reportKeyValid(run.id, 'pdf', key, Date.now() + 15 * DAY)).toBe(false);
      expect((await open(securityReportPath(run.id, 'pdf', Date.now() - 1))).status).toBe(403);
      expect((await open(`${storedReportHref(run.id, 'pdf')}?key=${key.startsWith('A') ? 'B' : 'A'}${key.slice(1)}`)).status).toBe(403);
      expect((await open(`${storedReportHref(run.id, 'exe' as ReportFormat)}?key=${key}`)).status).toBe(403);
      await prisma.securityScanReport.deleteMany({ where: { runId: run.id } });
      expect((await open(links[0].url)).status).toBe(410);
    });

    it('are not handed out when they are turned off, and then need somebody who may see scans', async () => {
      const { storeReports, reportLinks } = await files();
      const run = await scan({ formats: ['md'] });
      await storeReports({ run });
      expect(await reportLinks(run)).toEqual([]);
      fake.user = null;
      expect((await open(storedReportHref(run.id, 'md'))).status).toBe(404);
      await as('VIEWER');
      expect((await open(storedReportHref(run.id, 'md'))).status).toBe(200);
      expect((await open(storedReportHref('nobody', 'md'))).status).toBe(404);
    });

    it('stand in the message about the scan', async () => {
      const { storeReports, reportLinks } = await files();
      const { messageFor } = await import('@/services/notifications/notify');
      const run = await scan({ formats: ['pdf', 'sarif'], links: true });
      await storeReports({ run });
      const message = messageFor(
        'tr',
        {
          projectId: project.id,
          kind: 'security.scan',
          severity: 'CRIT',
          titleKey: 'notif.security.scan.title',
          bodyKey: 'notif.security.scan.body',
          params: { name: 'Before the release', found: 1, crit: 1, warn: 0, info: 0, passed: 2, unread: 0, resolved: 0, resources: 1 },
          found: [{ ruleKey: 'security.own', severity: 'CRIT', params: { name: 'The status page is not public' }, resource: 'Web shop' }],
          files: { titleKey: 'notif.security.scan.files', params: { days: 14 }, links: await reportLinks(run) },
        },
        { name: 'Acme Shop', environment: 'CLOUD' },
        new Date(AT),
        null,
      );
      expect(message.files?.title).toBe('Rapor dosyaları (bağlantılar 14 gün geçerli)');
      expect(message.files?.links.map((link) => link.label)).toEqual(['PDF belgesi', 'SARIF sonuçları']);
      expect(message.sections.flatMap((section) => section.lines).join('\n')).toContain('The status page is not public');
    });
  });

  describe('a report made on demand', () => {
    async function get(input: Partial<Parameters<typeof reportHref>[0]> & Pick<Parameters<typeof reportHref>[0], 'of' | 'id'>): Promise<Response> {
      const { GET } = await import('@/app/api/security/report/route');
      return GET(new Request(`https://console.acme.test${reportHref({ projectId: project.id, format: 'json', timeZone: 'Europe/Istanbul', ...input })}`));
    }

    it('covers a scan, the project, a resource and an attack in the language of the reader', async () => {
      await as('OWNER');
      const run = await scan();
      const attack = await attacked(Date.now() - 3_600_000);
      const whole = await (await get({ of: 'scan', id: run.id })).json();
      expect(whole).toMatchObject({ subject: 'scan', language: 'en', scan: { id: run.id }, link: `https://console.acme.test/p/acme-reports/security/scans/${run.id}` });
      expect(whole.problems.length).toBeGreaterThan(5);
      const now = await (await get({ of: 'posture', id: '' })).json();
      expect(now).toMatchObject({ subject: 'posture', project: 'Acme Shop' });
      expect(now.attacks.map((item: { id: string }) => item.id)).toContain(attack.id);
      const own = await (await get({ of: 'resource', id: shop.id })).json();
      expect(new Set(own.results.map((row: { resource: string | null }) => row.resource))).toEqual(new Set(['Web shop']));
      const one = await (await get({ of: 'attack', id: attack.id })).json();
      expect(one.attacks).toHaveLength(1);
      expect(one.attacks[0].steps.length).toBeGreaterThan(1);
      fake.locale = 'tr';
      const told = await get({ of: 'scan', id: run.id, format: 'md' });
      expect(told.headers.get('content-disposition')).toContain(encodeURIComponent('Güvenlik raporu'));
      expect(await told.text()).toContain('# Güvenlik raporu: Before the release');
    });

    it('is refused for what the person may not see and for what is not there', async () => {
      const run = await scan();
      const attack = await attacked(Date.now() - 60_000);
      await as('OWNER');
      expect((await get({ of: 'scan', id: 'nothing' })).status).toBe(404);
      expect((await get({ of: 'scan', id: run.id, projectId: other.id })).status).toBe(404);
      expect((await get({ of: 'resource', id: 'nothing' })).status).toBe(404);
      expect((await get({ of: 'attack', id: attack.id, format: 'sarif' })).status).toBe(404);
      expect((await get({ of: 'everything' as 'scan', id: run.id })).status).toBe(404);
      expect((await get({ of: 'scan', id: run.id, format: 'exe' as ReportFormat })).status).toBe(404);
      fake.user = null;
      expect((await get({ of: 'scan', id: run.id })).status).toBe(404);
    });
  });

  describe('result files of other tools', () => {
    async function send(source: string | Buffer, options: object = {}, change: { mode?: string; name?: string; line?: string; project?: string } = {}): Promise<Response> {
      const { POST } = await import('@/app/api/security/import/route');
      const head = Buffer.from(change.line ?? `${JSON.stringify(options)}\n`, 'utf8');
      return POST(
        new Request(`https://console.acme.test/api/security/import?project=${change.project ?? project.id}&mode=${change.mode ?? 'preview'}`, {
          method: 'POST',
          headers: { 'x-file-name': encodeURIComponent(change.name ?? 'zap sonuçları.json') },
          body: Buffer.concat([head, typeof source === 'string' ? Buffer.from(source, 'utf8') : source]),
        }),
      );
    }

    it('are shown first and kept on the second call', async () => {
      await as('OWNER');
      const before = await prisma.securityScanRun.count({ where: { projectId: project.id, trigger: 'import' } });
      const preview = await (await send(ZAP_REPORT)).json();
      expect(preview.preview).toMatchObject({ results: 1, missing: 0, cut: 0, summary: { tool: 'zap' } });
      expect(preview.preview.summary.places[0]).toMatchObject({ key: 'host:shop.acme.dev', goesTo: [shop.id] });
      expect(await prisma.securityScanRun.count({ where: { projectId: project.id, trigger: 'import' } })).toBe(before);
      const done = await send(ZAP_REPORT, { mapping: { 'host:shop.acme.dev': edge.id }, report: { formats: ['json'] } }, { mode: 'import' });
      expect(done.status).toBe(200);
      const { runId, failed } = await done.json();
      expect(failed).toBe(1);
      const run = await prisma.securityScanRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run).toMatchObject({ trigger: 'import', name: 'ZAP · zap sonuçları.json' });
      expect((await prisma.securityScanResult.findMany({ where: { runId } })).map((row) => row.resourceId)).toEqual([edge.id]);
      expect((await stored(runId)).map((file) => file.format)).toEqual(['json']);
      const { deleteImportAction } = await import('@/features/security/scan-actions');
      expect(await deleteImportAction(project.id, runId)).toEqual({ ok: 'security.import.deleted' });
      expect(await deleteImportAction(project.id, runId)).toEqual({ error: 'security.error.missing' });
      expect((await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'security.scan.import' } } })).map((event) => event.kind).sort()).toEqual(['security.scan.import', 'security.scan.import.delete']);
    });

    it('may be a list kept in Excel or saved with another encoding', async () => {
      await as('OWNER');
      const book = workbookFile({
        title: 'Findings',
        author: 'Acme',
        at: AT,
        timeZone: 'UTC',
        sheets: [
          { name: 'Cover', headerRow: 0, filter: false, rows: [[{ value: 'Penetration test of the shop' }]] },
          { name: 'Findings', headerRow: 0, filter: false, rows: [[{ value: 'Acme, December' }], [{ value: 'Title' }, { value: 'Severity' }, { value: 'Host' }], [{ value: 'Orders of others can be read' }, { value: 'High' }, { value: 'https://shop.acme.dev/orders' }]] },
        ],
      });
      const sheet = await (await send(book, {}, { name: 'findings.xlsx' })).json();
      expect(sheet.preview.summary).toMatchObject({ tool: 'table' });
      expect(sheet.preview.results).toBe(1);
      const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Bulgu;Önem Derecesi;Adres\nYetki kontrolü eksik;Yüksek;https://shop.acme.dev/a', 'utf16le')]);
      expect((await (await send(wide, {}, { name: 'liste.csv' })).json()).preview.results).toBe(1);
    });

    it('are refused with a reason when they cannot be read', async () => {
      await as('OWNER');
      const refused = async (answer: Response) => [answer.status, (await answer.json()).error];
      expect(await refused(await send('hello'))).toEqual([422, 'security.import.error.unknown']);
      expect(await refused(await send(''))).toEqual([422, 'security.import.error.empty']);
      expect(await refused(await send('a,b\n1,2', {}, { name: 'x.csv' }))).toEqual([422, 'security.import.error.columns']);
      expect(await refused(await send(Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]), {}, { name: 'x.xlsx' }))).toEqual([422, 'security.import.error.unknown']);
      expect(await refused(await send(Buffer.from([1, 0, 2, 0, 0, 3])))).toEqual([422, 'security.import.error.unreadable']);
      expect(await refused(await send(ZAP_REPORT, {}, { line: 'not json\n' }))).toEqual([400, 'form.error.invalid']);
      expect(await refused(await send(ZAP_REPORT, {}, { name: '' }))).toEqual([400, 'form.error.invalid']);
      expect(await refused(await send(ZAP_REPORT, {}, { project: '' }))).toEqual([403, 'security.import.error.forbidden']);
      await as('VIEWER');
      expect(await refused(await send(ZAP_REPORT))).toEqual([403, 'security.import.error.forbidden']);
    });
  });

  describe('checks the team writes itself', () => {
    const actions = () => import('@/features/security/scan-actions');
    const check = (change: object = {}) => ({
      name: 'The status page is not public',
      about: '',
      fix: '',
      kind: 'http',
      area: 'web',
      severity: 'WARN',
      owasp: 'A01',
      enabled: true,
      resourceIds: [],
      secrets: [],
      spec: { method: 'GET', path: '/status', headers: [], follow: false, holds: 'all', conditions: [{ target: 'status', path: '', op: 'equals', value: '401' }] },
      ...change,
    });

    it('are written, switched off and deleted by those who manage scans, with a trace of each step', async () => {
      const { saveOwnCheckAction, toggleOwnCheckAction, deleteOwnCheckAction } = await actions();
      await as('OWNER');
      const made = await saveOwnCheckAction(project.id, null, check());
      expect(made).toMatchObject({ ok: 'security.own.saved' });
      const id = (made as { id: string }).id;
      expect(await saveOwnCheckAction(project.id, id, check({ name: 'Renamed' }))).toMatchObject({ ok: 'security.own.saved', id });
      expect(await saveOwnCheckAction(project.id, null, check({ name: '' }))).toHaveProperty('error');
      expect(await saveOwnCheckAction(project.id, 'nobody', check())).toEqual({ error: 'security.own.error.missing' });
      expect(await saveOwnCheckAction(other.id, id, check())).toEqual({ error: 'security.own.error.missing' });
      expect(await toggleOwnCheckAction(project.id, id, false)).toEqual({ ok: 'security.own.saved' });
      expect((await prisma.securityOwnCheck.findUniqueOrThrow({ where: { id } })).enabled).toBe(false);
      expect(await deleteOwnCheckAction(project.id, id)).toEqual({ ok: 'security.own.deleted' });
      expect(await deleteOwnCheckAction(project.id, id)).toEqual({ error: 'security.error.missing' });
      expect((await prisma.auditEvent.findMany({ where: { projectId: project.id, kind: { startsWith: 'security.check.' } } })).map((event) => event.kind)).toEqual(['security.check.create', 'security.check.update', 'security.check.update', 'security.check.delete']);
      await as('VIEWER');
      await expect(saveOwnCheckAction(project.id, null, check())).rejects.toThrow();
    });

    it('can be tried before they are kept', async () => {
      const { tryOwnCheckAction } = await actions();
      await as('OWNER');
      const kept = await prisma.securityOwnCheck.count();
      expect(await tryOwnCheckAction(project.id, null, check({ kind: 'redis', area: 'access', spec: { command: 'INFO', op: 'contains', value: 'redis' } }))).toEqual({ error: 'security.own.error.nowhere' });
      expect(await tryOwnCheckAction(project.id, null, check({ kind: 'nothing' }))).toHaveProperty('error');
      expect(await prisma.securityOwnCheck.count()).toBe(kept);
    });

    it('can be lived with, like any other problem', async () => {
      const { acceptRiskAction, withdrawRiskAction } = await actions();
      await as('OWNER');
      const { name, about, fix, kind, area, severity, spec } = check();
      await prisma.securityOwnCheck.create({ data: { id: 'status-page', projectId: project.id, name, about, fix, kind, area, severity, spec } });
      const run = await scan();
      const own = (await prisma.securityScanResult.findMany({ where: { runId: run.id } })).find((row) => row.check.startsWith('own.'))!;
      expect(await acceptRiskAction(project.id, { resourceId: own.resourceId, check: own.check, note: 'Only names, no data.', days: 30 })).toEqual({ ok: 'security.accepted' });
      expect(await withdrawRiskAction(project.id, { resourceId: own.resourceId, check: own.check })).toEqual({ ok: 'security.reopened' });
      expect(await acceptRiskAction(project.id, { resourceId: own.resourceId, check: 'made.up', note: 'Only names.', days: 30 })).toHaveProperty('error');
    });
  });

  describe('what Claude reads of a scan', () => {
    interface Read {
      scan: { importedFrom?: object };
      failed: { check: string; title: string; found: string; resource: string; evidence?: string[] }[];
      guidance: Record<string, { meaning: string; fixes: string[]; standards?: string[]; origin?: string }>;
      couldNotBeChecked: { check: string; title: string; why: string | null }[];
      owaspTestingGuide?: Record<string, number>;
    }

    async function read(run: SecurityScanRun): Promise<Read> {
      const { securityReport } = await import('@/services/security/report');
      return (await securityReport(project.id, { type: 'scan', id: run.id }, 'en'))!.report as unknown as Read;
    }

    it('says in words what was found, with the checks of the team and of other tools told apart', async () => {
      const told = await read(await scan());
      const own = told.failed.find((item) => item.check.startsWith('own.'))!;
      const imported = told.failed.find((item) => item.check.startsWith('import.'))!;
      expect(own).toMatchObject({ title: 'The status page is not public', resource: 'Web shop' });
      expect(told.guidance[own.check]).toEqual({ meaning: 'The status page shows the names of our servers.', fixes: ['Move it behind the sign-in.', 'Ask for it again without a session.'], origin: 'a check the team wrote' });
      expect(imported.title).toBe('Cross-Domain Misconfiguration');
      expect(told.guidance[imported.check]).toMatchObject({ fixes: ['Name the sites that may read the answers.'], origin: 'a result file of another tool the team imported' });
      expect(told.guidance['security.redis.no_password'].standards).toEqual([expect.stringMatching(/^CWE-\d+ \w/)]);
      expect(told.failed.every((item) => item.title && item.found)).toBe(true);
      expect(JSON.stringify(told)).not.toMatch(/"[^"]*\{[a-z]+\}[^"]*"/i);
      expect(told.couldNotBeChecked).toEqual([expect.objectContaining({ check: 'security.postgres.logging', why: expect.stringMatching(/\w/) as string })]);
      expect(told.owaspTestingGuide!.testsWithAProblem).toBeGreaterThan(0);
      expect(told.scan.importedFrom).toBeUndefined();
    });

    it('names the tool and the file when the results were imported', async () => {
      const run = await scan();
      const source = { tool: 'zap', name: 'ZAP', version: '2.16.1', file: 'zap.json', at: AT };
      await prisma.securityScanRun.update({ where: { id: run.id }, data: { trigger: 'import', source } });
      const told = await read(run);
      expect(told.scan.importedFrom).toEqual({ tool: 'ZAP', version: '2.16.1', file: 'zap.json', ranAt: '2026-12-29T06:00:00.000Z' });
      expect(told.owaspTestingGuide).toBeUndefined();
    });

    it('comes with the setup of the resources that have a problem', async () => {
      const { subjectsFor } = await import('@/services/security/guides');
      expect(Object.keys(await subjectsFor(project.id, [shop.id, null, 'gone']))).toEqual([shop.id]);
      expect(await subjectsFor(project.id, [null])).toEqual({});
    });
  });
});
