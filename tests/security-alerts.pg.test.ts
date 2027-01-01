import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttackReading } from '@/core/security/attacks';
import type { prisma as Client } from '@/services/db/client';
import type * as AlertsModule from '@/services/security/alerts';
import type * as DeliverModule from '@/services/notifications/deliver';
import type * as FlowsModule from '@/services/flows/runner';
import type * as WatchModule from '@/services/security/watch';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

interface Sent {
  to: string;
  kind: string;
  severity: string;
  title: string;
  text: string;
}

const fake = vi.hoisted(() => ({ sent: [] as Sent[], posted: [] as { url: string; body: Record<string, unknown> }[] }));

vi.mock('@/services/notifications/deliver', async (importOriginal) => ({
  ...(await importOriginal<typeof DeliverModule>()),
  deliver: vi.fn(async (config: { url: string }, message: { title: string }, context: { kind: string; severity: string }) => {
    fake.sent.push({ to: config.url.split('/').pop() ?? '', kind: context.kind, severity: context.severity, title: message.title, text: JSON.stringify(message) });
  }),
}));

const T = Date.now();

function reading(over: Partial<AttackReading> = {}): AttackReading {
  return {
    type: 'sqli',
    stage: 'attempt',
    severity: 'WARN',
    requests: 60,
    firstAt: T - 60_000,
    lastAt: T - 1_000,
    peakPerMinute: 60,
    addresses: 2,
    sources: [
      { address: '203.0.113.9', requests: 50, agent: 'curl/8', firstAt: T - 60_000, lastAt: T - 1_000 },
      { address: '203.0.113.10', requests: 10, agent: 'curl/8', firstAt: T - 60_000, lastAt: T - 1_000 },
    ],
    routes: [{ method: 'GET', path: '/items', requests: 60, answered: 0 }],
    answers: { ok: 0, redirect: 0, refused: 60, failed: 0 },
    detail: {},
    ...over,
  };
}

describe.skipIf(!url)('security alerts and protection flows on PostgreSQL', () => {
  let prisma: typeof Client;
  let watch: typeof WatchModule;
  let flows: typeof FlowsModule;
  let alerts: typeof AlertsModule;
  let encrypt: (value: string) => string;
  const projects: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;

  async function setup(settings: Record<string, unknown> = {}) {
    counter += 1;
    const project = await prisma.project.create({ data: { slug: `alerts-${counter}-${suffix}`, name: `demo-shop ${counter}`, securitySettings: settings as never } });
    projects.push(project.id);
    const resource = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', enabled: true, config: { platform: 'docker', docker: { container: 'orders-api' } } } });
    return { projectId: project.id, resource: { id: resource.id, name: resource.name, projectId: project.id } };
  }

  const channel = (projectId: string, name: string, over: Record<string, unknown> = {}) =>
    prisma.notificationChannel.create({ data: { projectId, kind: 'webhook', name, secret: encrypt(JSON.stringify({ kind: 'webhook', url: `https://hooks.example.test/${name}`, headers: [] })), minSeverity: 'INFO', ...over } });

  async function place(projectId: string, name: string, byDefault = true) {
    const { addPlace } = await import('@/services/security/block-places');
    return addPlace(projectId, { setup: { kind: 'list', reader: 'other' }, name, byDefault }, 'wizard');
  }

  const flow = (projectId: string, trigger: object, action: object, over: Record<string, unknown> = {}) => {
    counter += 1;
    return prisma.flow.create({ data: { projectId, name: `flow ${counter}`, trigger, action, token: `token-${counter}-${suffix}`, enabled: true, dryRun: false, cooldownSec: 300, ...over } });
  };

  const seen = (resource: { id: string; name: string; projectId: string }, item: AttackReading, now = T) => watch.recordReadings(resource, [item], { to: now, partial: false, now });
  const runs = async (projectId: string) => {
    await flows.flowsSettled();
    return prisma.flowRun.findMany({ where: { projectId }, orderBy: { at: 'asc' } });
  };
  const sentTo = (name: string) => fake.sent.filter((item) => item.to === name);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'security-alerts-test-secret-long-enough';
    ({ prisma } = await import('@/services/db/client'));
    await import('@/services/security/register');
    watch = await import('@/services/security/watch');
    flows = await import('@/services/flows/runner');
    alerts = await import('@/services/security/alerts');
    ({ encryptSecret: encrypt } = await import('@/services/auth/crypto'));
    vi.stubGlobal('fetch', async (target: string | URL | Request, init?: RequestInit) => {
      fake.posted.push({ url: String(target), body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
      return new Response('{}', { status: 200 });
    });
  });

  beforeEach(() => {
    fake.sent.length = 0;
    fake.posted.length = 0;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.$disconnect();
  });

  it('sends an attack to channels that take security messages, with its sources', async () => {
    const { projectId, resource } = await setup();
    await channel(projectId, 'attacks-only', { kinds: ['security.attack'] });
    await channel(projectId, 'backups-only', { kinds: ['backup.failed'] });
    await channel(projectId, 'everything');
    await seen(resource, reading());
    expect(sentTo('attacks-only')).toHaveLength(1);
    expect(sentTo('attacks-only')[0].text).toContain('203.0.113.9 (50)');
    expect(sentTo('backups-only')).toEqual([]);
    expect(sentTo('everything')).toHaveLength(1);
  });

  it('keeps quiet below the chosen severity, also when the attack ends', async () => {
    const { projectId, resource } = await setup({ watch: { minSeverity: 'CRIT' } });
    await channel(projectId, 'everything');
    await seen(resource, reading());
    await watch.recordReadings(resource, [], { to: T + 3_600_000, partial: false, now: T + 3_600_000 });
    expect(await prisma.finding.count({ where: { projectId, status: 'RESOLVED' } })).toBe(1);
    expect(fake.sent).toEqual([]);
    expect(await prisma.incident.count({ where: { projectId } })).toBe(0);
  });

  it('sends only to the channels chosen for attacks, whatever their own filter says', async () => {
    const { projectId, resource } = await setup();
    const chosen = await channel(projectId, 'on-call', { minSeverity: 'CRIT', kinds: ['backup.failed'] });
    await channel(projectId, 'everything');
    await prisma.project.update({ where: { id: projectId }, data: { securitySettings: { watch: { channelIds: [chosen.id] } } } });
    await seen(resource, reading());
    expect(sentTo('on-call')).toHaveLength(1);
    expect(sentTo('everything')).toEqual([]);
  });

  async function report(projectId: string, resourceId: string, severities: ('INFO' | 'WARN' | 'CRIT')[], notify: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
    const { scanNotifySchema } = await import('@/core/security/scans');
    const run = await prisma.securityScanRun.create({ data: { projectId, name: 'security.scan.dailyName', trigger: 'manual', status: 'SUCCEEDED', scope: {}, marker: `m${counter}`, crit: 1, warn: 2, info: 3, ...over } });
    const opened = await Promise.all(
      severities.map((severity, index) =>
        prisma.finding.create({ data: { projectId, resourceId, ruleKey: ['security.container.privileged', 'security.container.ports', 'security.container.limits'][index % 3], subject: `scan ${index}`, severity, params: { items: 'a', count: 1 }, evidence: {}, source: 'security', scopeKey: `scan:${resourceId}`, fingerprint: `${run.id}-${index}` } }),
      ),
    );
    return { run, notify: scanNotifySchema.parse(notify), opened, resolved: [], escalated: [] };
  }

  it('sends one message for a scan, listing what is new', async () => {
    const { projectId, resource } = await setup();
    await channel(projectId, 'everything', { locale: 'tr' });
    await alerts.announceScan(await report(projectId, resource.id, ['WARN', 'CRIT', 'INFO']));
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({ kind: 'security.scan', severity: 'CRIT', title: 'Güvenlik taraması: 2 yeni sorun' });
    expect(fake.sent[0].text).toContain('Günlük güvenlik taraması');
    expect(fake.sent[0].text).not.toContain('msg:');
  });

  it('says nothing when a scan finds nothing new, unless asked to, and always reports a failed one', async () => {
    const { projectId, resource } = await setup();
    await channel(projectId, 'everything');
    await alerts.announceScan(await report(projectId, resource.id, []));
    await alerts.announceScan(await report(projectId, resource.id, ['INFO']));
    expect(fake.sent).toEqual([]);
    await alerts.announceScan(await report(projectId, resource.id, [], { onlyNew: false }));
    expect(fake.sent.map((item) => item.severity)).toEqual(['INFO']);
    await alerts.announceScan(await report(projectId, resource.id, [], {}, { status: 'FAILED' }));
    expect(fake.sent.map((item) => item.severity)).toEqual(['INFO', 'WARN']);
    await alerts.announceScan(await report(projectId, resource.id, ['CRIT'], { off: true }));
    expect(fake.sent).toHaveLength(2);
  });

  it('blocks the attackers once, then only the addresses that join', async () => {
    const { projectId, resource } = await setup({ watch: { allow: ['203.0.113.77'] } });
    await place(projectId, 'Front door');
    await flow(projectId, { type: 'attack', minSeverity: 'WARN' }, { type: 'block', minRequests: 20 });
    await seen(resource, reading());
    expect((await runs(projectId)).map((run) => run.outcome)).toEqual(['ACTED']);
    const blocked = () => prisma.securityBlock.findMany({ where: { projectId }, orderBy: { createdAt: 'asc' } }).then((rows) => rows.map((row) => `${row.address}:${row.origin}`));
    expect(await blocked()).toEqual(['203.0.113.9:flow']);
    const joined = { address: '198.51.100.4', requests: 30, agent: '', firstAt: T, lastAt: T + 1_000 };
    const trusted = { address: '203.0.113.77', requests: 30, agent: '', firstAt: T, lastAt: T + 1_000 };
    await seen(resource, reading({ firstAt: T, lastAt: T + 1_000, sources: [joined, trusted] }), T + 5_000);
    await runs(projectId);
    expect(await blocked()).toEqual(['203.0.113.9:flow', '198.51.100.4:flow']);
  });

  it('only shows what it would block in a dry run', async () => {
    const { projectId, resource } = await setup();
    await place(projectId, 'Front door');
    await flow(projectId, { type: 'attack' }, { type: 'block' }, { dryRun: true });
    await seen(resource, reading());
    const [run] = await runs(projectId);
    expect(run).toMatchObject({ outcome: 'DRY_RUN', reasonKey: 'flow.reason.block' });
    expect(JSON.stringify(run)).toContain('Front door');
    expect(await prisma.securityBlock.count({ where: { projectId } })).toBe(0);
  });

  it('blocks only in the places chosen for the flow, and says when there is none', async () => {
    const { projectId, resource } = await setup();
    const without = await flow(projectId, { type: 'attack' }, { type: 'block' });
    await seen(resource, reading());
    expect((await runs(projectId)).map((run) => [run.outcome, run.reasonKey])).toEqual([['SKIPPED', 'flow.reason.blockNotReady']]);
    await prisma.flow.update({ where: { id: without.id }, data: { enabled: false } });
    await place(projectId, 'Front door');
    const second = await place(projectId, 'Admin site', false);
    await flow(projectId, { type: 'attack' }, { type: 'block', placeIds: [second.id] });
    await seen(resource, reading({ type: 'admin', routes: [{ method: 'GET', path: '/admin', requests: 60, answered: 0 }] }), T + 5_000);
    await runs(projectId);
    expect((await prisma.securityBlock.findMany({ where: { projectId } })).map((row) => [row.placeId, row.origin])).toEqual([[second.id, 'flow']]);
  });

  it('fires only for the chosen kinds, stage and resources', async () => {
    const { projectId, resource } = await setup();
    await flow(projectId, { type: 'attack', groups: ['login'] }, { type: 'webhook', url: 'https://ops.example.test/a' });
    await flow(projectId, { type: 'attack', minStage: 'breach' }, { type: 'webhook', url: 'https://ops.example.test/b' });
    await flow(projectId, { type: 'attack', resourceIds: ['someone-else'] }, { type: 'webhook', url: 'https://ops.example.test/c' });
    await flow(projectId, { type: 'attack', groups: ['exploit'], resourceIds: [resource.id] }, { type: 'webhook', url: 'https://ops.example.test/d' });
    await seen(resource, reading());
    await runs(projectId);
    expect(fake.posted.map((item) => item.url)).toEqual(['https://ops.example.test/d']);
    expect(fake.posted[0].body).toMatchObject({ cause: 'attack', attack: { type: 'sqli', resource: { name: 'orders-api' }, sources: [{ address: '203.0.113.9', requests: 50 }, { address: '203.0.113.10' }] } });
  });

  it('fills the message of a flow with the attack', async () => {
    const { projectId, resource } = await setup();
    await channel(projectId, 'everything', { kinds: ['flow.acted'] });
    await flow(projectId, { type: 'attack' }, { type: 'notify', severity: 'CRIT', message: '{{attack.type}} on {{attack.resource}} from {{attack.sources}}' });
    await seen(resource, reading());
    await runs(projectId);
    expect(fake.sent[0].text).toContain('orders-api from 203.0.113.9, 203.0.113.10');
  });

  it('reacts to a finished scan with a new problem, but not to a scan a flow started', async () => {
    const { projectId, resource } = await setup();
    await flow(projectId, { type: 'scan', minSeverity: 'CRIT' }, { type: 'webhook', url: 'https://ops.example.test/scan' }, { cooldownSec: 0 });
    const { onScanDone } = flows;
    await onScanDone(await report(projectId, resource.id, ['WARN']));
    await onScanDone(await report(projectId, resource.id, ['CRIT'], {}, { trigger: 'flow' }));
    await runs(projectId);
    expect(fake.posted).toEqual([]);
    await onScanDone(await report(projectId, resource.id, ['CRIT']));
    await runs(projectId);
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0].body).toMatchObject({ cause: 'scan', scan: { status: 'SUCCEEDED', critical: 1 } });
  });

  it('starts a scan of the attacked resource only', async () => {
    const { projectId, resource } = await setup();
    await prisma.resource.create({ data: { projectId, kind: 'worker', name: 'mailer', enabled: true, config: {} } });
    const made = await flow(projectId, { type: 'attack' }, { type: 'scan' }, { dryRun: true });
    await seen(resource, reading());
    const [run] = await runs(projectId);
    expect(run).toMatchObject({ flowId: made.id, reasonKey: 'flow.reason.scanResource' });
    expect((run.detail as { params: Record<string, string> }).params.resource).toBe('orders-api');
  });
});
