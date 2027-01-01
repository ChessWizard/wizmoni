import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CacheModule from 'next/cache';
import type { AttackReading } from '@/core/security/attacks';
import type * as SessionModule from '@/services/auth/session';
import type * as EnginesModule from '@/services/claude/engines';
import type { prisma as Client } from '@/services/db/client';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

type Role = 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';

const fake = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string; role: Role; locale: string | null },
  calls: [] as { context: string; instruction: string }[],
}));

vi.mock('next/headers', async (importOriginal) => ({ ...(await importOriginal<object>()), headers: vi.fn(async () => new Headers({ 'x-forwarded-for': '192.0.2.44' })) }));
vi.mock('@/services/auth/session', async (importOriginal) => ({ ...(await importOriginal<typeof SessionModule>()), currentUser: vi.fn(async () => fake.user) }));
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof CacheModule>()), revalidatePath: vi.fn() }));
vi.mock('@/services/panel/locale', () => ({ getLocale: vi.fn(async () => 'en'), getTheme: vi.fn(async () => 'dark') }));
vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return {
    ...original,
    assistantSettings: vi.fn(async () => {
      const settings = await original.assistantSettings();
      return { ...settings, analysis: { ...settings.analysis, engine: 'api' } };
    }),
    anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' })),
  };
});
vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiAnalysis: vi.fn(async (input: { context: string; instruction: string }) => {
    fake.calls.push({ context: input.context, instruction: input.instruction });
    return { result: { summary: 'contain it', risk: 'high', causes: [], actions: [], watch: [] }, text: '', model: 'claude-test' };
  }),
}));

const T = Date.now();

const reading = (over: Partial<AttackReading> = {}): AttackReading => ({
  type: 'sqli',
  stage: 'attempt',
  severity: 'WARN',
  requests: 60,
  firstAt: T - 60_000,
  lastAt: T - 1_000,
  peakPerMinute: 60,
  addresses: 1,
  sources: [{ address: '203.0.113.9', requests: 60, agent: 'curl/8', firstAt: T - 60_000, lastAt: T - 1_000 }],
  routes: [{ method: 'GET', path: '/items', requests: 60, answered: 0 }],
  answers: { ok: 0, redirect: 0, refused: 60, failed: 0 },
  detail: {},
  ...over,
});

describe.skipIf(!url)('the assistant and Claude on security, on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  let counter = 0;

  async function person(role: Role) {
    counter += 1;
    const created = await prisma.user.create({ data: { email: `sa-${counter}-${suffix}@example.test`, name: `person ${counter}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  async function setup(settings: Record<string, unknown> = {}) {
    counter += 1;
    const project = await prisma.project.create({ data: { slug: `sa-${counter}-${suffix}`, name: `demo-shop ${counter}`, securitySettings: settings as never } });
    projects.push(project.id);
    const add = (name: string, kind = 'api') => prisma.resource.create({ data: { projectId: project.id, kind, name, enabled: true, config: { platform: 'docker', docker: { container: name } } } });
    const api = await add('orders-api');
    const other = await add('billing-api');
    const { recordReadings } = await import('@/services/security/watch');
    await recordReadings({ id: api.id, name: api.name, projectId: project.id }, [reading()], { to: T, partial: false, now: T });
    const attack = await prisma.securityAttack.findFirstOrThrow({ where: { projectId: project.id } });
    const run = await prisma.securityScanRun.create({ data: { projectId: project.id, name: 'security.scan.dailyName', trigger: 'manual', status: 'SUCCEEDED', scope: {}, marker: `m-${counter}-${suffix}`, startedAt: new Date(T - 120_000), finishedAt: new Date(T - 60_000), resources: 2, scanned: 2, passed: 1, failed: 2, crit: 1, warn: 1 } });
    const result = (resourceId: string, resourceName: string, check: string, state: string, severity: string | null, subject = resourceName) =>
      prisma.securityScanResult.create({ data: { projectId: project.id, runId: run.id, resourceId, resourceName, resourceKind: 'api', check, area: 'runtime', subject, state, severity, params: { items: 'x', count: 1 }, evidence: {}, at: new Date(T - 60_000) } });
    await result(api.id, api.name, 'security.container.privileged', 'fail', 'CRIT');
    await result(other.id, other.name, 'security.container.limits', 'fail', 'WARN');
    await result(api.id, api.name, 'security.container.ports', 'pass', null);
    const admin = await person('ADMIN');
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'security', engine: 'api', createdById: admin.id } });
    const { consoleTools } = await import('@/services/claude/console-tools');
    const tools = consoleTools(project, session.id, admin.id);
    const read = async (input: unknown) => JSON.parse((await tools.run('get_security', input)).content);
    const propose = async (change: Record<string, unknown>) => {
      const result = await tools.run('propose_change', { reason: 'keep them out', ...change });
      if (!result.action) throw new Error(result.content);
      return result.action;
    };
    return { project, api, other, attack, run, admin, tools, read, propose };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = 'security-assistant-test-secret-long-enough';
    ({ prisma } = await import('@/services/db/client'));
  });

  beforeEach(() => {
    fake.calls.length = 0;
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.project.deleteMany({ where: { id: { in: projects } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('reads the state, the attacks, the scans and one resource of them', async () => {
    const { project, api, attack, run, read, tools } = await setup();
    const overview = await read({});
    expect(overview).toMatchObject({ page: `/p/${project.slug}/security`, state: { critical: 1, warnings: 1, passed: 1 }, activeAttacks: [{ type: 'sqli', resource: 'orders-api' }] });
    expect(overview.failed.map((item: { check: string }) => item.check)).toEqual(['security.container.privileged', 'security.container.limits']);
    expect(overview.guidance['security.container.privileged'].fixes.length).toBeGreaterThan(0);
    const one = await read({ resource: 'billing-api' });
    expect(one.failed.map((item: { resource: string }) => item.resource)).toEqual(['billing-api']);
    expect(one.attacks).toEqual([]);
    const attacks = await read({ part: 'attacks', group: 'exploit' });
    expect(attacks.attacks).toMatchObject([{ id: attack.id, page: `/p/${project.slug}/security/attacks/${attack.id}`, topSources: ['203.0.113.9'] }]);
    expect((await read({ part: 'attacks', status: 'DISMISSED' })).attacks).toEqual([]);
    expect((await read({ part: 'attack', id: attack.id })).attack).toMatchObject({ requests: 60, sources: [{ address: '203.0.113.9', requests: 60 }] });
    expect(await tools.run('get_security', { part: 'attack', id: attack.id, resource: 'billing-api' })).toMatchObject({ isError: true });
    expect((await read({ part: 'scans' })).runs).toMatchObject([{ id: run.id, critical: 1 }]);
    expect((await read({ part: 'scan', id: run.id })).failed).toHaveLength(2);
    expect((await read({ part: 'scan', id: run.id, resource: api.name })).failed).toHaveLength(1);
    expect((await read({ part: 'blocks' })).blocks).toEqual([]);
    expect(await tools.run('get_security', { part: 'everything' })).toMatchObject({ isError: true });
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'assistant.read' } })).toBeGreaterThan(5);
  });

  it('blocks and unblocks only after a person applies the card, with that person’s rights', async () => {
    const { decideAssistantActionAction } = await import('@/features/assistant/change-actions');
    const { project, attack, admin, propose, tools } = await setup({ watch: { allow: ['198.51.100.7'] } });
    expect(await tools.run('propose_change', { kind: 'security.block', reason: 'r', addresses: ['198.51.100.7'] })).toMatchObject({ isError: true });
    expect(await tools.run('propose_change', { kind: 'security.block', reason: 'r', addresses: ['10.0.0.4'] })).toMatchObject({ isError: true });
    const card = await propose({ kind: 'security.block', addresses: ['203.0.113.9'], hours: 6, attack: attack.id });
    expect(card.preview).toMatchObject({ target: 'sqli · orders-api', changes: [{ field: '203.0.113.9', to: 'blocked for 6 h' }, { field: 'where', to: expect.stringContaining('no place to block in is set up') }] });
    expect(await prisma.securityBlock.count({ where: { projectId: project.id } })).toBe(0);
    fake.user = await person('DEVELOPER');
    const refused = await propose({ kind: 'security.block', addresses: ['203.0.113.9'] });
    expect(await decideAssistantActionAction(refused.id, 'apply')).toMatchObject({ action: { status: 'FAILED', error: 'assistant.action.error.forbidden' } });
    fake.user = admin;
    expect(await decideAssistantActionAction(card.id, 'apply')).toMatchObject({ action: { status: 'APPLIED', error: null } });
    const [block] = await prisma.securityBlock.findMany({ where: { projectId: project.id } });
    expect(block).toMatchObject({ address: '203.0.113.9', status: 'ACTIVE', origin: 'user', attackId: attack.id, reason: 'keep them out' });
    expect(Math.round((block.expiresAt!.getTime() - block.createdAt.getTime()) / 3_600_000)).toBe(6);
    expect(await tools.run('propose_change', { kind: 'security.unblock', reason: 'r', addresses: ['203.0.113.200'] })).toMatchObject({ isError: true });
    const lift = await propose({ kind: 'security.unblock', addresses: ['203.0.113.9'] });
    expect(await decideAssistantActionAction(lift.id, 'apply')).toMatchObject({ action: { status: 'APPLIED' } });
    expect((await prisma.securityBlock.findUniqueOrThrow({ where: { id: block.id } })).status).toBe('REMOVED');
  });

  it('blocks in the places a person names, and knows only those there are', async () => {
    const { decideAssistantActionAction } = await import('@/features/assistant/change-actions');
    const { addPlace } = await import('@/services/security/block-places');
    const { project, admin, propose, read, tools } = await setup();
    const add = (name: string, byDefault: boolean) => addPlace(project.id, { setup: { kind: 'list', reader: 'other' }, name, byDefault }, 'wizard');
    await add('Front door', true);
    const second = await add('Admin site', false);
    const unknown = await tools.run('propose_change', { kind: 'security.block', reason: 'r', addresses: ['203.0.113.9'], places: ['Back door'] });
    expect(JSON.stringify(unknown)).toContain('The places are: Front door, Admin site.');
    const card = await propose({ kind: 'security.block', addresses: ['203.0.113.9'], places: ['admin site'] });
    expect(card.preview).toMatchObject({ changes: [{ field: '203.0.113.9' }, { field: 'where', to: 'Admin site' }] });
    fake.user = admin;
    expect(await decideAssistantActionAction(card.id, 'apply')).toMatchObject({ action: { status: 'APPLIED', error: null } });
    expect((await prisma.securityBlock.findMany({ where: { projectId: project.id } })).map((row) => [row.placeId, row.status])).toEqual([[second.id, 'WAITING']]);
    const told = await read({ part: 'blocks' });
    expect(told.places).toMatchObject([{ name: 'Front door', chosenByItself: true, addressesBlockedHere: 0, changesWaiting: 0 }, { name: 'Admin site', chosenByItself: false, addressesBlockedHere: 0, changesWaiting: 1 }]);
    expect(told.blocks).toMatchObject([{ address: '203.0.113.9', place: 'Admin site', status: 'Not blocked yet' }]);
  });

  it('dismisses an attack and creates a protection flow that is off and in dry run', async () => {
    const { decideAssistantActionAction } = await import('@/features/assistant/change-actions');
    const { project, attack, admin, propose } = await setup();
    fake.user = admin;
    const dismiss = await propose({ kind: 'security.dismiss', attack: attack.id, note: 'our own load test' });
    expect(await decideAssistantActionAction(dismiss.id, 'apply')).toMatchObject({ action: { status: 'APPLIED' } });
    expect(await prisma.securityAttack.findUniqueOrThrow({ where: { id: attack.id } })).toMatchObject({ status: 'DISMISSED', note: 'our own load test' });
    const card = await propose({ kind: 'security.flow', template: 'block' });
    expect(await decideAssistantActionAction(card.id, 'apply')).toMatchObject({ action: { status: 'APPLIED', error: null } });
    expect(await prisma.flow.findMany({ where: { projectId: project.id }, select: { name: true, enabled: true, dryRun: true } })).toEqual([{ name: 'Block attackers', enabled: false, dryRun: true }]);
  });

  it('asks Claude about an attack once, with the computed report, and finds the thread again', async () => {
    const { askAboutSecurity, securityThread } = await import('@/services/security/claude');
    const { project, attack, run, admin } = await setup();
    const wait = async (id: string) => {
      for (let turn = 0; turn < 100; turn += 1) {
        const row = await prisma.analysis.findUniqueOrThrow({ where: { id } });
        if (row.status !== 'RUNNING') return row;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('the analysis never finished');
    };
    const subject = { type: 'attack' as const, id: attack.id };
    const started = await askAboutSecurity({ projectId: project.id, subject, userId: admin.id, locale: 'tr' });
    if ('error' in started) throw new Error(started.error);
    const row = await wait(started.id);
    expect(row).toMatchObject({ kind: 'security', status: 'SUCCEEDED', summary: 'contain it' });
    expect(row.input).toMatchObject({ language: 'tr', subject, label: 'SQL enjeksiyonu denemesi · orders-api' });
    expect(fake.calls[0].instruction).toContain('security engineer');
    expect(fake.calls[0].context).toContain('203.0.113.9');
    expect(fake.calls[0].context).toContain('security.container.privileged');
    expect(await securityThread(project.id, subject)).toMatchObject({ rootId: started.id, running: false });
    expect(await securityThread(project.id, { type: 'posture', id: '' })).toMatchObject({ rootId: null });
    const { followUpAnalysis } = await import('@/services/claude/ask');
    const next = await followUpAnalysis({ analysisId: started.id, question: 'Did it work?', userId: admin.id });
    if ('error' in next) throw new Error(next.error);
    await wait(next.id);
    expect(await securityThread(project.id, subject)).toMatchObject({ rootId: started.id, followUps: 1 });
    const scan = await askAboutSecurity({ projectId: project.id, subject: { type: 'scan', id: run.id }, userId: admin.id, locale: 'en' });
    if ('error' in scan) throw new Error(scan.error);
    await wait(scan.id);
    expect(await askAboutSecurity({ projectId: project.id, subject: { type: 'scan', id: 'nope' }, userId: admin.id, locale: 'en' })).toEqual({ error: 'claudeAsk.error.missing' });
  });
});
