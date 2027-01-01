import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckOutcome } from '@/core/security/checks';
import type { ScanScope } from '@/core/security/scans';
import type { prisma as Client } from '@/services/db/client';
import type * as CoreModule from '@/core/security/scans';
import type * as EngineModule from '@/services/security/engine';
import type * as ScansModule from '@/services/security/scans';
import type * as AccessModule from '@/services/hosts/access';
import type * as LogsModule from '@/services/logs/read';
import type * as InventoryModule from '@/services/security/inventory';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  gather: new Map<string, (chosen: ReadonlySet<string>) => unknown>(),
  asked: [] as { name: string; chosen: string[] }[],
  gate: null as null | Promise<void>,
  logs: new Map<string, { at: number; text: string }[] | Error>(),
  unreachable: new Set<string>(),
  inventoryError: false,
}));

vi.mock('@/services/security/gather', async () => {
  const { SECURITY_CHECKS } = await import('@/core/security/checks');
  const inside = new Set(['security.certificate', 'security.web.source_maps', 'security.web.development', 'security.logs.unreadable', 'security.backup.missing']);
  const keys = SECURITY_CHECKS.filter((item) => item.kinds !== 'project' && item.area !== 'attacks' && !inside.has(item.key)).map((item) => item.key);
  return {
    gatherersFor: () => [
      {
        keys,
        run: async ({ target, chosen }: { target: { name: string }; chosen: ReadonlySet<string> }) => {
          fake.asked.push({ name: target.name, chosen: [...chosen] });
          if (fake.gate) await fake.gate;
          const own = fake.gather.get(target.name);
          if (own) return own(chosen);
          return keys.filter((key) => chosen.has(key)).map((key) => ({ key, state: 'pass', severity: null, params: {}, evidence: {}, reason: null }));
        },
      },
    ],
  };
});

vi.mock('@/services/hosts/access', async (importOriginal) => ({
  ...(await importOriginal<typeof AccessModule>()),
  reachable: vi.fn(async (resource: { id: string; name: string; kind: string; config: unknown }) => {
    if (fake.unreachable.has(resource.name)) throw new Error('connection refused');
    return { id: resource.id, name: resource.name, kind: resource.kind, config: resource.config };
  }),
}));

vi.mock('@/services/logs/read', async (importOriginal) => ({
  ...(await importOriginal<typeof LogsModule>()),
  hasLogs: vi.fn(async () => false),
  readLogs: vi.fn(async (resource: { name: string }) => {
    const value = fake.logs.get(resource.name) ?? [];
    if (value instanceof Error) throw value;
    return { entries: value, notes: [], truncated: false, origin: 'test' };
  }),
}));

vi.mock('@/services/redis/client', () => ({
  RespError: class RespError extends Error {},
  redisCommands: vi.fn(async () => ({ replies: [[]] })),
}));

vi.mock('@/services/gcp/security', () => ({
  listFirewalls: vi.fn(async () => []),
  listInstances: vi.fn(async () => []),
  serviceAccountKey: vi.fn(async () => ({})),
}));

vi.mock('@/services/security/inventory', async (importOriginal) => {
  const actual = await importOriginal<typeof InventoryModule>();
  return {
    ...actual,
    localInventory: vi.fn(async (projectId: string) => {
      if (fake.inventoryError) throw new Error('inventory could not be read');
      return actual.localInventory(projectId);
    }),
  };
});

const DAY = 86_400_000;
const TRUST = 'security.postgres.trust';
const ANYWHERE = 'security.postgres.anywhere';
const WEAK = 'security.postgres.weak_hash';

const state = (key: string, value: CheckOutcome['state'], extra: Partial<CheckOutcome> = {}): CheckOutcome => ({ key, state: value, severity: value === 'fail' ? 'CRIT' : null, params: {}, evidence: {}, reason: null, ...extra });
const fails = (key: string, severity: 'CRIT' | 'WARN' | 'INFO' = 'CRIT') => () => [state(key, 'fail', { severity })];

describe.skipIf(!url)('security scans on PostgreSQL', () => {
  let prisma: typeof Client;
  let engine: typeof EngineModule;
  let scans: typeof ScansModule;
  let core: typeof CoreModule;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;

  async function project(): Promise<string> {
    counter += 1;
    const created = await prisma.project.create({ data: { slug: `scan-${counter}-${suffix}`, name: `demo-shop ${counter}` } });
    projects.push(created.id);
    return created.id;
  }

  async function resource(projectId: string, name: string, kind: 'postgres' | 'redis' | 'api', enabled = true): Promise<string> {
    const config = kind === 'postgres' ? { address: '192.0.2.11' } : kind === 'redis' ? { address: 'redis://192.0.2.10:6379' } : { platform: 'docker', docker: { container: name } };
    return (await prisma.resource.create({ data: { projectId, kind, name, config, enabled } })).id;
  }

  const scope = (input: Partial<ScanScope> = {}): ScanScope => core.scanScopeSchema.parse(input);

  async function scan(projectId: string, input: Partial<ScanScope> = { areas: ['access'] }) {
    const started = await engine.startScan({ projectId, name: 'manual', scope: scope(input), trigger: 'manual' });
    await engine.scanSettled(projectId);
    return prisma.securityScanRun.findUniqueOrThrow({ where: { id: started.runId }, include: { results: true } });
  }

  const findings = (projectId: string) => prisma.finding.findMany({ where: { projectId, source: 'security' }, orderBy: { ruleKey: 'asc' } });
  const statuses = async (projectId: string) => (await findings(projectId)).map((item) => `${item.ruleKey}:${item.status}`);

  function gate(): () => void {
    let open = () => {};
    fake.gate = new Promise<void>((resolve) => (open = resolve));
    return () => {
      fake.gate = null;
      open();
    };
  }

  function login(count: number): { at: number; text: string }[] {
    const at = Date.now() - 60_000;
    const stamp = new Date(at).toISOString();
    return Array.from({ length: count }, () => ({ at, text: JSON.stringify({ time: stamp, method: 'POST', path: '/login', status: 401, ip: '203.0.113.9', userAgent: 'Mozilla/5.0' }) }));
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'security-engine-test-secret-long-enough';
    ({ prisma } = await import('@/services/db/client'));
    engine = await import('@/services/security/engine');
    scans = await import('@/services/security/scans');
    core = await import('@/core/security/scans');
  });

  beforeEach(() => {
    fake.gather.clear();
    fake.asked.length = 0;
    fake.gate = null;
    fake.logs.clear();
    fake.unreachable.clear();
    fake.inventoryError = false;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  it('writes one result per planned check with its state and reason', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', () => [
      state(TRUST, 'fail'),
      state(ANYWHERE, 'error', { reason: 'permission denied' }),
      state(WEAK, 'skip', { reason: 'noRights' }),
      state('security.postgres.superusers', 'pass'),
    ]);
    const run = await scan(id);
    const planned = core.checksFor('postgres', scope({ areas: ['access'] })).map((item) => item.key).sort();
    const wide = core.projectChecksIn(scope({ areas: ['access'] })).map((item) => item.key).sort();
    expect(run.results.filter((row) => row.resourceId).map((row) => row.check).sort()).toEqual(planned);
    expect(run.results.filter((row) => !row.resourceId).map((row) => row.check).sort()).toEqual(wide);
    const by = new Map(run.results.map((row) => [row.check, row]));
    expect(by.get(TRUST)).toMatchObject({ state: 'fail', severity: 'CRIT', area: 'access', resourceName: 'orders-db', resourceKind: 'postgres' });
    expect(by.get(ANYWHERE)).toMatchObject({ state: 'error', reason: 'permission denied' });
    expect(by.get(WEAK)).toMatchObject({ state: 'skip', reason: 'noRights' });
    expect(by.get('security.postgres.superusers')).toMatchObject({ state: 'pass', reason: null });
    expect(by.get('security.run.identity')).toMatchObject({ state: 'skip', reason: 'notApplicable' });
    expect(run).toMatchObject({ status: 'PARTIAL', passed: 1, failed: 1, errors: 1, crit: 1, warn: 0, resources: 1, scanned: 1, opened: 1, resolved: 0 });
    expect(run.skipped).toBe(planned.length + wide.length - 3);
    expect(run.finishedAt).not.toBeNull();
    expect(run.marker).toMatch(/^[0-9a-f]{18}$/);
  });

  it('turns a gatherer that throws into errors for each of its checks, never passes', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', () => {
      throw new Error('connect ECONNREFUSED 192.0.2.11:5432');
    });
    const run = await scan(id);
    expect(run.results.filter((row) => row.state === 'pass')).toEqual([]);
    expect(run.results.filter((row) => row.resourceId).every((row) => row.state === 'error' && row.reason?.includes('ECONNREFUSED'))).toBe(true);
    expect(run.status).toBe('PARTIAL');
  });

  it('records a run as failed when no resource could be checked', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    fake.unreachable.add('orders-db');
    const run = await scan(id);
    expect(run.status).toBe('FAILED');
    expect(run.error).toContain('orders-db: connection refused');
  });

  it('keeps to the areas, kinds, depth and switched-off checks of the scope, and skips disabled resources', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    await resource(id, 'cache', 'redis');
    await resource(id, 'old-db', 'postgres', false);
    const run = await scan(id, { areas: ['access'], kinds: ['postgres'], off: [TRUST] });
    expect([...new Set(run.results.map((row) => row.resourceName))]).toEqual(['orders-db']);
    expect(run.results.map((row) => row.check)).not.toContain(TRUST);
    expect(run.results.every((row) => row.area === 'access' && row.resourceId !== null)).toBe(true);
    expect(fake.asked.map((item) => item.name)).toEqual(['orders-db']);
    expect(fake.asked[0].chosen).not.toContain(TRUST);
    const quick = await scan(id, { depth: 'quick', areas: ['access'] });
    expect(quick).toMatchObject({ status: 'SUCCEEDED', resources: 2 });
    expect(quick.results).toEqual([]);
  });

  it('keeps a scan of chosen resources away from the other resources and from the project-wide checks', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    await resource(id, 'cache', 'redis');
    const chosen = await scan(id, { resourceIds: [db], areas: ['access', 'secrets'] });
    expect(chosen.results.every((row) => row.resourceId === db)).toBe(true);
    const whole = await scan(id, { areas: ['secrets'] });
    expect(whole.results.map((row) => [row.check, row.resourceId, row.state]).sort()).toEqual([
      ['security.cloud.keys', null, 'skip'],
      ['security.expiry', null, 'pass'],
      ['security.personalCredential', null, 'pass'],
      ['security.rotation', null, 'pass'],
    ]);
  });

  it('does not report the project inventory checks as passed when the inventory could not be read', async () => {
    const id = await project();
    fake.inventoryError = true;
    const run = await scan(id, { areas: ['secrets'] });
    expect(run.results.filter((row) => row.state === 'pass').map((row) => row.check)).toEqual([]);
  });

  it('runs one scan at a time for a project and lets another project scan alongside', async () => {
    const id = await project();
    const other = await project();
    await resource(id, 'orders-db', 'postgres');
    await resource(other, 'other-db', 'postgres');
    const release = gate();
    const [first, second] = await Promise.all([1, 2].map(() => engine.startScan({ projectId: id, name: 'manual', scope: scope({ areas: ['access'] }), trigger: 'manual' })));
    expect([first.started, second.started].sort()).toEqual([false, true]);
    expect(engine.runningScan(id)).toBe((first.started ? first : second).runId);
    const third = await engine.startScan({ projectId: other, name: 'manual', scope: scope({ areas: ['access'] }), trigger: 'manual' });
    expect(third.started).toBe(true);
    release();
    await Promise.all([engine.scanSettled(id), engine.scanSettled(other)]);
    expect(engine.runningScan(id)).toBeNull();
    expect(await prisma.securityScanRun.count({ where: { projectId: id } })).toBe(1);
  });

  it('cancels a running scan, leaves the rest unchecked and does not announce it', async () => {
    const id = await project();
    for (let index = 1; index <= 6; index += 1) await resource(id, `db-${index}`, 'postgres');
    const seen: string[] = [];
    const off = engine.onScanFinished(async (report) => void seen.push(report.run.id));
    const release = gate();
    const { runId } = await engine.startScan({ projectId: id, name: 'manual', scope: scope({ areas: ['access'] }), trigger: 'manual' });
    await vi.waitFor(() => expect(fake.asked.length).toBe(3));
    expect(await engine.cancelScan(await project(), runId)).toBe(false);
    expect(await engine.cancelScan(id, runId)).toBe(true);
    release();
    await engine.scanSettled(id);
    off();
    const run = await prisma.securityScanRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run).toMatchObject({ status: 'CANCELLED', resources: 6, scanned: 3 });
    expect(seen).toEqual([]);
    expect(await engine.cancelScan(id, runId)).toBe(false);
  });

  it('closes what a crash left running, both from recoverScans and from cancelling it', async () => {
    const id = await project();
    const data = { projectId: id, name: 'manual', trigger: 'manual', status: 'RUNNING', scope: {}, marker: 'abc' };
    const orphan = await prisma.securityScanRun.create({ data });
    expect(await engine.cancelScan(id, orphan.id)).toBe(true);
    expect(await prisma.securityScanRun.findUnique({ where: { id: orphan.id } })).toMatchObject({ status: 'FAILED', error: 'security.scan.error.interrupted' });
    const second = await prisma.securityScanRun.create({ data });
    await scans.recoverScans();
    const after = await prisma.securityScanRun.findUniqueOrThrow({ where: { id: second.id } });
    expect(after).toMatchObject({ status: 'FAILED', error: 'security.scan.error.interrupted' });
    expect(after.finishedAt).not.toBeNull();
    expect((await scan(id)).status).toBe('SUCCEEDED');
  });

  it('opens a finding for a failing check, resolves it on the next pass and reports both to listeners', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    const reports: { opened: string[]; resolved: string[] }[] = [];
    const off = engine.onScanFinished(async (report) => void reports.push({ opened: report.opened.map((item) => item.ruleKey), resolved: report.resolved.map((item) => item.ruleKey) }));
    fake.gather.set('orders-db', fails(TRUST));
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:OPEN`]);
    fake.gather.clear();
    const next = await scan(id);
    off();
    expect(await statuses(id)).toEqual([`${TRUST}:RESOLVED`]);
    expect(next.resolved).toBe(1);
    expect(reports).toEqual([
      { opened: [TRUST], resolved: [] },
      { opened: [], resolved: [TRUST] },
    ]);
    await scan(id);
    expect(reports).toHaveLength(2);
  });

  it('keeps the finding open when the check errors, is switched off, or the resource is outside the scope', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    const cache = await resource(id, 'cache', 'redis');
    fake.gather.set('orders-db', fails(TRUST));
    await scan(id);
    fake.gather.set('orders-db', () => [state(TRUST, 'error', { reason: 'timeout' })]);
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:OPEN`]);
    fake.gather.clear();
    await scan(id, { areas: ['access'], off: [TRUST] });
    await scan(id, { areas: ['access'], resourceIds: [cache] });
    await scan(id, { areas: ['encryption'] });
    expect(await statuses(id)).toEqual([`${TRUST}:OPEN`]);
  });

  it('does not open a finding for an accepted risk until it gets worse or the acceptance ends', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    const accept = (until: number | null) => prisma.project.update({ where: { id }, data: { securitySettings: { accepted: [{ resourceId: db, check: TRUST, severity: 'WARN', at: Date.now(), until }] } } });
    await accept(null);
    fake.gather.set('orders-db', fails(TRUST, 'WARN'));
    const accepted = await scan(id);
    expect(await findings(id)).toEqual([]);
    expect(accepted.failed).toBe(1);
    fake.gather.set('orders-db', fails(TRUST, 'CRIT'));
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:OPEN`]);
    await accept(Date.now() - DAY);
    expect((await engine.acceptedRisks(id)).size).toBe(0);
  });

  it('counts an archived scan finding as accepted until its archive ends', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', fails(TRUST, 'WARN'));
    await scan(id);
    await prisma.finding.updateMany({ where: { projectId: id }, data: { status: 'ARCHIVED', archivedSeverity: 'WARN', archivedUntil: new Date(Date.now() + DAY) } });
    expect([...(await engine.acceptedRisks(id))]).toEqual([[engine.acceptedKey(db, TRUST), 'WARN']]);
    expect((await engine.acceptedRisks(id, Date.now() + 2 * DAY)).size).toBe(0);
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:ARCHIVED`]);
  });

  it('returns one outcome per planned check from checkResource and marks what it may resolve', async () => {
    const id = await project();
    await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', () => [state(TRUST, 'pass'), state(ANYWHERE, 'error'), state('security.redis.no_password', 'fail')]);
    const { listResources } = await import('@/services/resources/repo');
    const [record] = await listResources(id);
    const found = await engine.checkResource(record, scope({ areas: ['access'] }), { marker: 'm', now: Date.now(), coverage: [] });
    expect(found.outcomes.map((item) => item.key)).toEqual(core.checksFor('postgres', scope({ areas: ['access'] })).map((item) => item.key));
    expect([...found.own]).toEqual([TRUST]);
  });

  it('reports attacks read from the logs of a site, and skips them where there are no logs', async () => {
    const id = await project();
    await resource(id, 'orders-api', 'api');
    await prisma.resource.create({ data: { projectId: id, kind: 'api', name: 'no-host', config: { platform: 'none' } } });
    fake.logs.set('orders-api', login(30));
    const run = await scan(id, { areas: ['attacks'] });
    const own = (name: string) => run.results.filter((row) => row.resourceName === name);
    expect(own('orders-api').find((row) => row.check === 'security.attack.login')).toMatchObject({ state: 'fail', severity: 'WARN' });
    expect(own('orders-api').find((row) => row.check === 'security.attack.probe')).toMatchObject({ state: 'pass' });
    expect(own('no-host').every((row) => row.state === 'skip' && row.reason === 'noLogs')).toBe(true);
    expect((await findings(id)).map((item) => [item.ruleKey, item.status, item.scopeKey?.split(':')[0]])).toEqual([['security.attack.login', 'OPEN', 'attack']]);
  });

  it('does not pass the unreadable-logs check while the same scan cannot read the logs', async () => {
    const id = await project();
    await resource(id, 'orders-api', 'api');
    fake.logs.set('orders-api', new Error('logging permission denied'));
    const run = await scan(id, { areas: ['attacks', 'configuration'] });
    expect(run.results.find((row) => row.check === 'security.attack.login')).toMatchObject({ state: 'error', reason: expect.stringContaining('denied') });
    expect(run.results.find((row) => row.check === 'security.logs.unreadable')?.state).not.toBe('pass');
  });

  it('creates the built-in daily profile once and does not bring it back after deletion', async () => {
    const id = await project();
    const [built] = await scans.scanProfiles(id);
    expect(built).toMatchObject({ name: scans.DAILY_NAME, builtIn: true, enabled: true, cron: '20 3 * * *', lastRunAt: null });
    expect(await scans.scanProfiles(id)).toHaveLength(1);
    expect(await scans.deleteProfile(await project(), built.id)).toBeNull();
    expect(await scans.deleteProfile(id, built.id)).toEqual({ name: scans.DAILY_NAME });
    expect(await scans.scanProfiles(id)).toEqual([]);
  });

  it('creates only one daily profile when two readers arrive at once', async () => {
    const id = await project();
    await Promise.all([scans.scanProfiles(id), scans.scanProfiles(id), scans.scanProfiles(id)]);
    expect(await prisma.securityScanProfile.count({ where: { projectId: id, builtIn: true } })).toBe(1);
  });

  it('creates, edits, pauses and starts a profile, only inside its own project', async () => {
    const id = await project();
    const other = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    const foreign = await resource(other, 'other-db', 'postgres');
    const input = core.scanProfileSchema.parse({ name: 'nightly', cron: '0 2 * * *', scope: { areas: ['access'], resourceIds: [db, foreign] }, notify: {} });
    const saved = (await scans.saveProfile(id, null, input, 'wizard'))!;
    expect(saved).toMatchObject({ name: 'nightly', builtIn: false, createdBy: 'wizard', scope: { resourceIds: [db] } });
    expect(await scans.saveProfile(other, saved.id, input, 'wizard')).toBeNull();
    expect(await scans.saveProfile(id, saved.id, { ...input, name: 'weekly', cron: '0 2 * * 1' }, 'wizard')).toMatchObject({ name: 'weekly', cron: '0 2 * * 1' });
    await scans.setProfileEnabled(id, saved.id, false);
    expect((await scans.scanProfiles(id)).find((row) => row.id === saved.id)).toMatchObject({ enabled: false, nextRunAt: null });
    expect(await scans.setProfileEnabled(other, saved.id, true)).toBeNull();
    expect(await engine.startProfile(other, saved.id, 'manual', null)).toBeNull();
    const started = (await engine.startProfile(id, saved.id, 'manual', null))!;
    await engine.scanSettled(id);
    expect(await prisma.securityScanRun.findUnique({ where: { id: started.runId } })).toMatchObject({ profileId: saved.id, name: 'weekly', trigger: 'manual', status: 'SUCCEEDED' });
    expect((await prisma.securityScanProfile.findUnique({ where: { id: saved.id } }))?.lastRunAt).not.toBeNull();
    await scans.deleteProfile(id, saved.id);
    expect(await prisma.securityScanRun.findUnique({ where: { id: started.runId } })).toMatchObject({ profileId: null });
  });

  it('does not widen a profile to the whole project when its chosen resources are unknown', async () => {
    const id = await project();
    const input = core.scanProfileSchema.parse({ name: 'one server', cron: '0 2 * * *', scope: { resourceIds: ['deleted-resource'] }, notify: {} });
    await expect(scans.saveProfile(id, null, input, 'wizard')).rejects.toThrow('security.scan.error.resources');
  });

  it('pages runs, filters them by profile and resource, and hides other projects', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    const cache = await resource(id, 'cache', 'redis');
    const first = await scan(id, { areas: ['access'], resourceIds: [db] });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await scan(id, { areas: ['access'], resourceIds: [cache] });
    const page = await scans.scanRuns(id, { limit: 1 });
    expect(page).toMatchObject({ more: true, rows: [{ id: second.id }] });
    expect(await scans.scanRuns(id, { limit: 1, before: page.rows[0].startedAt })).toMatchObject({ more: false, rows: [{ id: first.id }] });
    expect((await scans.scanRuns(id, { resourceId: db })).rows.map((row) => row.id)).toEqual([first.id]);
    expect((await scans.scanRuns(id, { profileId: 'missing' })).rows).toEqual([]);
    expect(await scans.scanRunDetail(await project(), first.id)).toBeNull();
    expect((await scans.scanRunDetail(id, first.id))?.results.length).toBe(first.results.length);
  });

  it('builds posture and plan from the latest result of each check, and drops disabled resources', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', () => [state(TRUST, 'fail'), state(ANYWHERE, 'fail', { severity: 'WARN' }), state(WEAK, 'error')]);
    await scan(id);
    fake.gather.set('orders-db', () => [state(TRUST, 'pass'), state(ANYWHERE, 'fail', { severity: 'WARN' }), state(WEAK, 'error')]);
    await scan(id);
    const found = await scans.securityPosture(id);
    expect(found.posture).toMatchObject({ passed: 1, failed: 1, share: 0.5, unread: 1, crit: 0, warn: 1 });
    expect(found.plan.map((step) => [step.check, step.term, step.targets.length])).toEqual([[ANYWHERE, 'week', 1]]);
    expect(found.plan[0].targets[0].findingId).toBe((await findings(id)).find((item) => item.ruleKey === ANYWHERE)?.id);
    expect((await scans.securityPosture(id, [])).results).toEqual([]);
    await prisma.resource.update({ where: { id: db }, data: { enabled: false } });
    expect((await scans.securityPosture(id)).results.filter((row) => row.resourceId !== null)).toEqual([]);
  });

  it('accepts and withdraws a risk from the latest result', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    fake.gather.set('orders-db', fails(TRUST));
    await scan(id);
    expect(await scans.acceptRisk(id, { resourceId: db, check: ANYWHERE, until: null, note: '' }, 'wizard')).toBeNull();
    expect(await scans.acceptRisk(id, { resourceId: db, check: TRUST, until: null, note: 'behind a tunnel' }, 'wizard')).toEqual({ check: TRUST, resource: 'orders-db' });
    expect(await statuses(id)).toEqual([`${TRUST}:RESOLVED`]);
    const covered = await scans.securityPosture(id);
    expect(covered).toMatchObject({ accepted: 1, plan: [] });
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:RESOLVED`]);
    expect(await scans.withdrawRisk(id, { resourceId: db, check: TRUST })).toBe(true);
    expect(await scans.withdrawRisk(id, { resourceId: db, check: TRUST })).toBe(false);
    await scan(id);
    expect(await statuses(id)).toEqual([`${TRUST}:OPEN`]);
  });

  it('deletes only what is older than the retention of the project and is no longer live', async () => {
    const id = await project();
    const db = await resource(id, 'orders-db', 'postgres');
    await prisma.project.update({ where: { id }, data: { securitySettings: { keepDays: 30 } } });
    const old = new Date(Date.now() - 40 * DAY);
    const fresh = new Date(Date.now() - DAY);
    const run = (startedAt: Date, status: string) => prisma.securityScanRun.create({ data: { projectId: id, name: status, trigger: 'manual', status, scope: {}, marker: 'm', startedAt } });
    const attack = (at: Date, status: string) => prisma.securityAttack.create({ data: { projectId: id, resourceId: db, type: 'database', severity: 'WARN', stage: 'attempt', status, startedAt: at, lastSeenAt: at, sources: [], routes: [], answers: {}, detail: {}, readUntil: at } });
    const block = (createdAt: Date, status: string) => prisma.securityBlock.create({ data: { projectId: id, address: '203.0.113.5', method: 'manual', target: {}, status, origin: 'user', createdAt } });
    await run(old, 'SUCCEEDED');
    const keptRuns = [await run(old, 'RUNNING'), await run(fresh, 'SUCCEEDED')];
    await attack(old, 'ENDED');
    const keptAttacks = [await attack(old, 'ACTIVE'), await attack(fresh, 'ENDED')];
    await block(old, 'EXPIRED');
    const keptBlocks = [await block(old, 'ACTIVE'), await block(fresh, 'REMOVED')];
    await scans.securityRetention();
    const ids = async (rows: Promise<{ id: string }[]>) => (await rows).map((row) => row.id).sort();
    expect(await ids(prisma.securityScanRun.findMany({ where: { projectId: id } }))).toEqual(keptRuns.map((row) => row.id).sort());
    expect(await ids(prisma.securityAttack.findMany({ where: { projectId: id } }))).toEqual(keptAttacks.map((row) => row.id).sort());
    expect(await ids(prisma.securityBlock.findMany({ where: { projectId: id } }))).toEqual(keptBlocks.map((row) => row.id).sort());
    await prisma.securityScanRun.deleteMany({ where: { projectId: id, status: 'RUNNING' } });
  });
});
