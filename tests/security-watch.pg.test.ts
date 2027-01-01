import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as AttacksModule from '@/services/security/attacks';
import type * as WatchModule from '@/services/security/watch';
import type * as LogsModule from '@/services/logs/read';
import type { AttackChange } from '@/services/security/watch';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  logs: new Map<string, { at: number; text: string }[] | Error>(),
  read: [] as string[],
  acl: [] as unknown[],
}));

vi.mock('@/services/logs/read', async (importOriginal) => ({
  ...(await importOriginal<typeof LogsModule>()),
  hasLogs: vi.fn(async () => false),
  readLogs: vi.fn(async (resource: { name: string }, query: { from: number; to: number }) => {
    fake.read.push(resource.name);
    const value = fake.logs.get(resource.name) ?? [];
    if (value instanceof Error) throw value;
    return { entries: value.filter((line) => line.at >= query.from && line.at <= query.to), notes: [], truncated: false, origin: 'test' };
  }),
}));

vi.mock('@/services/redis/client', () => ({
  RespError: class RespError extends Error {},
  redisCommands: vi.fn(async () => ({ replies: [fake.acl] })),
}));

const MINUTE = 60_000;
const T = Date.parse('2026-12-20T12:00:00Z');
const ATTACKER = '203.0.113.9';

interface Line {
  method?: string;
  path?: string;
  status?: number;
  ip?: string;
  agent?: string;
}

function lines(count: number, at: number, line: Line = {}): { at: number; text: string }[] {
  const { method = 'POST', path = '/login', status = 401, ip = ATTACKER, agent = 'Mozilla/5.0' } = line;
  return Array.from({ length: count }, (_, index) => ({ at: at + index * 100, text: JSON.stringify({ method, path, status, ip, userAgent: agent }) }));
}

describe.skipIf(!url)('attack watching on PostgreSQL', () => {
  let prisma: typeof Client;
  let watch: typeof WatchModule;
  let attacks: typeof AttacksModule;
  const projects: string[] = [];
  const changes: AttackChange[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;
  let off = () => {};

  async function setup(name = 'orders-api', settings: Record<string, unknown> = {}) {
    counter += 1;
    const project = await prisma.project.create({ data: { slug: `watch-${counter}-${suffix}`, name: `demo-shop ${counter}`, securitySettings: { watch: settings as Record<string, never> } } });
    projects.push(project.id);
    const resource = await add(project.id, name);
    return { projectId: project.id, ...resource };
  }

  async function add(projectId: string, name: string, enabled = true) {
    const created = await prisma.resource.create({ data: { projectId, kind: 'api', name, enabled, config: { platform: 'docker', docker: { container: name } } } });
    return { id: created.id, name };
  }

  async function read(projectId: string, to: number, span = 5 * MINUTE) {
    const { listResources } = await import('@/services/resources/repo');
    const { securitySettings } = await import('@/services/security/scan');
    const settings = (await securitySettings(projectId)).watch;
    for (const resource of await listResources(projectId)) await watch.watchResource(resource, settings, { from: to - span, to }, to);
  }

  const stored = (projectId: string) => prisma.securityAttack.findMany({ where: { projectId }, orderBy: [{ startedAt: 'asc' }, { type: 'asc' }] });
  const findings = async (projectId: string) => (await prisma.finding.findMany({ where: { projectId, source: 'security' }, orderBy: { ruleKey: 'asc' } })).map((item) => `${item.ruleKey}:${item.status}`);
  const told = (projectId: string) => changes.filter((item) => item.projectId === projectId).map((item) => `${item.change}:${item.attack.stage}:${item.attack.severity}`);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'security-watch-test-secret-long-enough';
    ({ prisma } = await import('@/services/db/client'));
    watch = await import('@/services/security/watch');
    attacks = await import('@/services/security/attacks');
  });

  beforeEach(() => {
    fake.logs.clear();
    fake.read.length = 0;
    fake.acl = [];
    changes.length = 0;
    off = watch.onAttack(async (change) => void changes.push(change));
  });

  afterEach(() => off());

  afterAll(async () => {
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  it('opens an attack from a reading, raises a finding and announces it once', async () => {
    const { projectId, name } = await setup();
    fake.logs.set(name, lines(30, T - MINUTE));
    await read(projectId, T);
    const [attack, ...rest] = await stored(projectId);
    expect(rest).toEqual([]);
    expect(attack).toMatchObject({ type: 'bruteforce', status: 'ACTIVE', stage: 'attempt', severity: 'WARN', requests: 30, addresses: 1, endedAt: null });
    expect(await findings(projectId)).toEqual(['security.attack.login:OPEN']);
    expect(told(projectId)).toEqual(['started:attempt:WARN']);
  });

  it('extends the same attack with a later reading and does not announce it again', async () => {
    const { projectId, name } = await setup();
    fake.logs.set(name, [...lines(30, T - MINUTE), ...lines(20, T + 4 * MINUTE, { ip: '198.51.100.4' })]);
    await read(projectId, T);
    await read(projectId, T + 5 * MINUTE);
    const rows = await stored(projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ requests: 50, addresses: 2 });
    expect(rows[0].startedAt.getTime()).toBe(T - MINUTE);
    expect(rows[0].lastSeenAt.getTime()).toBeGreaterThanOrEqual(T + 4 * MINUTE);
    expect(told(projectId)).toEqual(['started:attempt:WARN']);
  });

  it('ends an attack after the quiet time, resolves its finding and treats the next one as new', async () => {
    const { projectId, name } = await setup();
    fake.logs.set(name, lines(30, T - MINUTE));
    await watch.watchProject(projectId, T);
    await watch.watchProject(projectId, T + 20 * MINUTE);
    expect((await stored(projectId))[0].status).toBe('ACTIVE');
    await watch.watchProject(projectId, T + 35 * MINUTE);
    const [ended] = await stored(projectId);
    expect(ended.status).toBe('ENDED');
    expect(ended.endedAt).toEqual(ended.lastSeenAt);
    expect(await findings(projectId)).toEqual(['security.attack.login:RESOLVED']);
    fake.logs.set(name, lines(30, T + 39 * MINUTE));
    await watch.watchProject(projectId, T + 40 * MINUTE);
    expect((await stored(projectId)).map((row) => row.status)).toEqual(['ENDED', 'ACTIVE']);
    expect(told(projectId)).toEqual(['started:attempt:WARN', 'started:attempt:WARN']);
  });

  it('opens a new attack after a long silence even when nothing closed the old one in between', async () => {
    const { projectId, name } = await setup();
    fake.logs.set(name, lines(30, T - MINUTE));
    await watch.watchProject(projectId, T);
    fake.logs.set(name, lines(30, T + 119 * MINUTE));
    await watch.watchProject(projectId, T + 120 * MINUTE);
    expect((await stored(projectId)).map((row) => [row.status, row.requests])).toEqual([
      ['ENDED', 30],
      ['ACTIVE', 30],
    ]);
  });

  it('keeps a dismissed attack closed while it goes on, and only its own project can dismiss it', async () => {
    const { projectId, name } = await setup();
    const other = await setup();
    fake.logs.set(name, [...lines(30, T - MINUTE), ...lines(30, T + 4 * MINUTE)]);
    await read(projectId, T);
    const [attack] = await stored(projectId);
    expect(await watch.closeAttack(other.projectId, attack.id, 'wizard', 'no', T)).toBeNull();
    await watch.closeAttack(projectId, attack.id, 'wizard', 'load test', T + 1_000);
    expect(await findings(projectId)).toEqual(['security.attack.login:RESOLVED']);
    await read(projectId, T + 5 * MINUTE);
    const rows = await stored(projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'DISMISSED', closedBy: 'wizard', note: 'load test', requests: 60 });
    expect(await findings(projectId)).toEqual(['security.attack.login:RESOLVED']);
    expect(told(projectId)).toEqual(['started:attempt:WARN']);
  });

  it('raises severity when an attempt becomes a breach and announces the breach once', async () => {
    const { projectId, name } = await setup();
    const breach = (at: number) => [...lines(30, at), ...lines(1, at + 10_000, { status: 200 })];
    fake.logs.set(name, [...lines(30, T - MINUTE), ...breach(T + 3 * MINUTE), ...breach(T + 8 * MINUTE)]);
    await read(projectId, T);
    await read(projectId, T + 5 * MINUTE);
    await read(projectId, T + 10 * MINUTE);
    const rows = await stored(projectId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ stage: 'breach', severity: 'CRIT' });
    expect(told(projectId)).toEqual(['started:attempt:WARN', 'escalated:breach:CRIT']);
    expect(await findings(projectId)).toEqual(['security.attack.breach:OPEN', 'security.attack.login:RESOLVED']);
  });

  it('reopens the matter when a dismissed attempt turns into a breach', async () => {
    const { projectId, name } = await setup();
    fake.logs.set(name, [...lines(30, T - MINUTE), ...lines(30, T + 3 * MINUTE), ...lines(1, T + 3 * MINUTE + 10_000, { status: 200 })]);
    await read(projectId, T);
    await watch.closeAttack(projectId, (await stored(projectId))[0].id, 'wizard', '', T + 1_000);
    await read(projectId, T + 5 * MINUTE);
    expect((await stored(projectId)).map((row) => [row.status, row.stage])).toEqual([
      ['DISMISSED', 'attempt'],
      ['ACTIVE', 'breach'],
    ]);
    expect(told(projectId)).toEqual(['started:attempt:WARN', 'started:breach:CRIT']);
  });

  it('ignores allow-listed addresses and ranges', async () => {
    const { projectId, name } = await setup('orders-api', { allow: ['203.0.113.0/24', '2001:db8::/32'] });
    fake.logs.set(name, [...lines(30, T - MINUTE), ...lines(30, T - MINUTE, { ip: '2001:db8::7' })]);
    await read(projectId, T);
    expect(await stored(projectId)).toEqual([]);
    expect(told(projectId)).toEqual([]);
  });

  it('uses the limits of the settings', async () => {
    const strict = await setup('strict-api', { limits: { loginFailures: 100 } });
    const loose = await setup('loose-api', { limits: { loginFailures: 6 } });
    fake.logs.set('strict-api', lines(30, T - MINUTE));
    fake.logs.set('loose-api', lines(7, T - MINUTE));
    await read(strict.projectId, T);
    await read(loose.projectId, T);
    expect(await stored(strict.projectId)).toEqual([]);
    expect((await stored(loose.projectId)).map((row) => row.type)).toEqual(['bruteforce']);
  });

  it('leaves out switched-off attack types and the requests of its own scans', async () => {
    const quiet = await setup('quiet-api', { off: ['bruteforce'] });
    const own = await setup('own-api');
    await prisma.securityScanRun.create({ data: { projectId: own.projectId, name: 'scan', trigger: 'manual', status: 'SUCCEEDED', scope: {}, marker: 'feedc0de0123456789', startedAt: new Date(T - 2 * MINUTE) } });
    fake.logs.set('quiet-api', lines(30, T - MINUTE));
    fake.logs.set('own-api', lines(30, T - MINUTE, { agent: 'wizmoni-scan/feedc0de0123456789' }));
    await read(quiet.projectId, T);
    await read(own.projectId, T);
    expect(await stored(quiet.projectId)).toEqual([]);
    expect(await stored(own.projectId)).toEqual([]);
  });

  it('keeps a minor attack out of the findings and announces it only once it matters', async () => {
    const { projectId, name } = await setup();
    const probe = { method: 'GET', path: '/.env', status: 404 };
    fake.logs.set(name, [...lines(2, T - MINUTE, probe), ...lines(30, T + 4 * MINUTE, probe)]);
    await read(projectId, T);
    expect((await stored(projectId)).map((row) => [row.type, row.severity])).toEqual([['secrets', 'INFO']]);
    expect(await findings(projectId)).toEqual([]);
    expect(told(projectId)).toEqual([]);
    await read(projectId, T + 5 * MINUTE);
    expect(told(projectId)).toEqual(['escalated:attempt:WARN']);
    expect(await findings(projectId)).toEqual(['security.attack.probe:OPEN']);
  });

  it('reads only enabled resources that are not left out, and nothing when watching is off', async () => {
    const { projectId } = await setup('watched-api');
    const left = await add(projectId, 'left-api');
    await add(projectId, 'disabled-api', false);
    await prisma.project.update({ where: { id: projectId }, data: { securitySettings: { watch: { leftOut: [left.id] } } } });
    await watch.watchProject(projectId, T);
    expect(fake.read).toEqual(['watched-api']);
    const off = await setup('off-api', { enabled: false });
    expect(await watch.watchProject(off.projectId, T)).toBe(false);
    expect(fake.read).toEqual(['watched-api']);
  });

  it('keeps an attack active and notes why when the logs cannot be read', async () => {
    const { projectId, id, name } = await setup();
    fake.logs.set(name, lines(30, T - MINUTE));
    await watch.watchProject(projectId, T);
    fake.logs.set(name, new Error('logging permission denied'));
    await watch.watchProject(projectId, T + 5 * MINUTE);
    expect((await stored(projectId))[0].status).toBe('ACTIVE');
    expect(watch.watchStateOf(id)).toMatchObject({ at: T + 5 * MINUTE, error: expect.stringContaining('denied') });
    expect(await findings(projectId)).toEqual(['security.attack.login:OPEN']);
  });

  it('opens a database login attack from the Redis ACL log', async () => {
    const { projectId, id } = await setup();
    await prisma.resource.update({ where: { id }, data: { kind: 'redis', name: 'cache', config: { address: 'redis://192.0.2.10:6379' } } });
    fake.acl = [['count', 40, 'reason', 'auth', 'username', 'default', 'age-seconds', '1', 'client-info', `id=5 addr=${ATTACKER}:51000 db=0`]];
    await read(projectId, Date.now() + 1_000);
    const rows = await stored(projectId);
    expect(rows.map((row) => [row.type, row.requests, row.severity])).toEqual([['database', 40, 'CRIT']]);
    expect((rows[0].sources as { address: string }[])[0].address).toBe(ATTACKER);
  });

  it('keeps announcing to the other listeners when one of them throws, and stops after unsubscribe', async () => {
    const { projectId, name } = await setup();
    off();
    const failing = watch.onAttack(async () => {
      throw new Error('listener failed');
    });
    off = watch.onAttack(async (change) => void changes.push(change));
    fake.logs.set(name, lines(30, T - MINUTE));
    await read(projectId, T);
    failing();
    off();
    const next = await setup('second-api');
    fake.logs.set('second-api', lines(30, T - MINUTE));
    await read(next.projectId, T);
    expect(changes.map((item) => item.resourceName)).toEqual([name]);
  });

  it('lists attacks with filters and pages, newest first', async () => {
    const { projectId, id } = await setup();
    const other = await add(projectId, 'second-api');
    const make = (resourceId: string, type: string, severity: string, status: string, minute: number) => prisma.securityAttack.create({ data: { projectId, resourceId, type, severity, stage: 'attempt', status, startedAt: new Date(T), lastSeenAt: new Date(T + minute * MINUTE), sources: [], routes: [], answers: {}, detail: {}, readUntil: new Date(T) } });
    const a = await make(id, 'bruteforce', 'WARN', 'ENDED', 1);
    const b = await make(id, 'secrets', 'INFO', 'ACTIVE', 2);
    const c = await make(other.id, 'sqli', 'CRIT', 'ACTIVE', 3);
    const d = await make(other.id, 'flood', 'WARN', 'DISMISSED', 4);
    const list = async (filter: Parameters<typeof attacks.listAttacks>[1]) => (await attacks.listAttacks(projectId, filter)).rows.map((row) => row.id);
    expect(await list({})).toEqual([d.id, c.id, b.id, a.id]);
    expect(await list({ status: 'ACTIVE' })).toEqual([c.id, b.id]);
    expect(await list({ group: 'login' })).toEqual([a.id]);
    expect(await list({ minSeverity: 'WARN' })).toEqual([d.id, c.id, a.id]);
    expect(await list({ resourceId: other.id })).toEqual([d.id, c.id]);
    expect(await list({ resourceId: [] })).toEqual([]);
    const first = await attacks.listAttacks(projectId, { limit: 3 });
    expect(first.more).toBe(true);
    expect(await attacks.listAttacks(projectId, { limit: 3, before: first.rows[2].lastSeenAt })).toMatchObject({ more: false, rows: [{ id: a.id, resourceName: 'orders-api', group: 'login' }] });
    expect((await attacks.activeAttacks(projectId)).map((row) => row.id)).toEqual([c.id, b.id]);
    expect((await attacks.listAttacks((await setup()).projectId)).rows).toEqual([]);
  });
});
