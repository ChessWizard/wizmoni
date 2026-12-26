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

describe.skipIf(!url)('assistant reads wizmoni and proposes changes on PostgreSQL', () => {
  let prisma: typeof Client;
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  async function user(name: string, role: Role) {
    const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role } });
    users.push(created.id);
    return { id: created.id, email: created.email, name: created.name, role, locale: null };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  it('reads findings, incidents and rules, and applies a proposal only once, with the deciding person’s rights', async () => {
    const { consoleTools } = await import('@/services/claude/console-tools');
    const { decideAssistantActionAction } = await import('@/features/assistant/change-actions');
    const { linkActions, sessionActions } = await import('@/services/assistant/actions');
    const { saveRuleAction } = await import('@/features/insights/actions');
    const project = await prisma.project.create({ data: { slug: `aa-${suffix}`, name: `assistant actions ${suffix}` } });
    projects.push(project.id);
    const admin = await user('aa-admin', 'ADMIN');
    const op = await user('aa-op', 'DEVELOPER');
    const viewer = await user('aa-viewer', 'VIEWER');
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'orders-api', config: { url: 'https://orders.example.test', password: 'hunter2' } } });
    const incident = await prisma.incident.create({ data: { projectId: project.id, number: 7, severity: 'WARN', title: 'slow orders', resourceIds: [api.id], startedAt: new Date(Date.now() - 600_000) } });
    await prisma.finding.create({ data: { projectId: project.id, resourceId: api.id, ruleKey: 'api.latency.high', fingerprint: `lat-${suffix}`, subject: 'p95', severity: 'WARN', params: { value: 900, target: 500 }, evidence: {}, incidentId: incident.id } });
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'console', engine: 'api', createdById: admin.id } });
    const tools = consoleTools(project, session.id, admin.id);
    const read = async (name: string, input: unknown) => JSON.parse((await tools.run(name, input)).content);

    const findings = await read('list_findings', {});
    expect(findings.findings).toMatchObject([{ rule: 'api.latency.high', severity: 'WARN', resource: 'orders-api', incident: 7 }]);
    expect((await read('list_incidents', {})).incidents).toMatchObject([{ number: 7, title: 'slow orders', status: 'OPEN' }]);
    expect((await read('get_incident', { incident: 7 })).findings).toHaveLength(1);
    expect(await tools.run('get_incident', { incident: 99 })).toMatchObject({ isError: true });
    expect((await read('list_rules', { rule: 'api.latency' })).rules.map((rule: { key: string }) => rule.key)).toEqual(['api.latency.high']);
    const resource = await read('get_resource', { resource: 'orders-api' });
    expect(resource.config.health).toMatchObject({ method: 'GET', timeoutMs: 5000 });
    expect(JSON.stringify(resource)).not.toContain('hunter2');
    expect((await read('get_status_page', {})).exists).toBe(false);

    expect(await tools.run('propose_change', { kind: 'rule.update', rule: 'api.latency.high' })).toMatchObject({ isError: true });
    expect(await tools.run('propose_change', { kind: 'resource.update', reason: 'r', resource: 'orders-api', config: { headers: [] } })).toMatchObject({ isError: true });
    expect(await tools.run('propose_change', { kind: 'rule.update', reason: 'r', rule: 'api.latency.high', params: { minRequests: 100 } })).toMatchObject({ isError: true });

    const propose = async (change: Record<string, unknown>) => {
      const result = await tools.run('propose_change', change);
      if (!result.action) throw new Error(result.content);
      return result.action;
    };
    const rule = { kind: 'rule.update', reason: 'quiet nights', rule: 'api.latency.high', params: { minRequests: 300 } };

    const byOperator = await propose(rule);
    expect(byOperator).toMatchObject({ status: 'PENDING', preview: { target: 'api.latency.high' } });
    fake.user = viewer;
    await expect(decideAssistantActionAction(byOperator.id, 'apply')).rejects.toThrow('forbidden');
    fake.user = op;
    expect(await decideAssistantActionAction(byOperator.id, 'apply')).toMatchObject({ action: { status: 'FAILED', error: 'assistant.action.error.forbidden' } });

    const stale = await propose(rule);
    fake.user = admin;
    await saveRuleAction(project.id, 'api.latency.high', true, { minRequests: 150 });
    expect(await decideAssistantActionAction(stale.id, 'apply')).toMatchObject({ action: { status: 'FAILED', error: 'assistant.action.error.stale' } });

    const fresh = await propose(rule);
    expect(await decideAssistantActionAction(fresh.id, 'apply')).toMatchObject({ action: { status: 'APPLIED', error: null } });
    expect(await decideAssistantActionAction(fresh.id, 'apply')).toEqual({ error: 'assistant.action.error.decided' });
    const override = await prisma.ruleOverride.findUniqueOrThrow({ where: { projectId_ruleKey: { projectId: project.id, ruleKey: 'api.latency.high' } } });
    expect(override.params).toMatchObject({ minRequests: 300 });
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'assistant.action.applied' } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { projectId: project.id, kind: 'assistant.action.failed' } })).toBe(2);

    const acknowledge = await propose({ kind: 'incident.acknowledge', reason: 'I am on it', incident: 7 });
    fake.user = op;
    expect(await decideAssistantActionAction(acknowledge.id, 'reject')).toMatchObject({ action: { status: 'REJECTED' } });
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } })).acknowledgedAt).toBeNull();
    const again = await propose({ kind: 'incident.acknowledge', reason: 'I am on it', incident: 7 });
    expect(await decideAssistantActionAction(again.id, 'apply')).toMatchObject({ action: { status: 'APPLIED' } });
    expect((await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } })).acknowledgedAt).not.toBeNull();

    const old = await propose({ kind: 'incident.resolve', reason: 'done', incident: 7 });
    await prisma.assistantAction.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect(await decideAssistantActionAction(old.id, 'apply')).toEqual({ error: 'assistant.action.error.expired' });

    const message = await prisma.chatMessage.create({ data: { sessionId: session.id, role: 'assistant', content: 'proposed' } });
    await linkActions(session.id, message.id, [fresh.id, again.id]);
    expect((await sessionActions(session.id)).get(message.id)?.map((action) => action.status)).toEqual(['APPLIED', 'APPLIED']);
  });
  it('applies status page, incident display and resource proposals without losing the settings they leave alone', async () => {
    const { consoleTools } = await import('@/services/claude/console-tools');
    const { decideAssistantActionAction } = await import('@/features/assistant/change-actions');
    const { saveStatusPageAction } = await import('@/features/status/actions');
    const { statusSettings } = await import('@/services/status/page');
    const project = await prisma.project.create({ data: { slug: `ab-${suffix}`, name: `assistant apply ${suffix}` } });
    projects.push(project.id);
    const admin = await user('ab-admin', 'ADMIN');
    fake.user = admin;
    const api = await prisma.resource.create({ data: { projectId: project.id, kind: 'api', name: 'edge', config: {}, intervalSec: 10 } });
    const slug = `ab-page-${suffix}`;
    expect(
      await saveStatusPageAction(project.id, {
        enabled: true,
        slug,
        title: 'Edge',
        description: 'Public',
        uptimeDays: 30,
        historyDays: 14,
        autoIncidents: 'WARN',
        components: [{ id: 'm', name: 'Messaging API', group: 'Core', source: { type: 'resource', id: api.id }, automatic: true }],
      }),
    ).toEqual({ ok: true });
    const incident = await prisma.incident.create({ data: { projectId: project.id, number: 46, severity: 'CRIT', title: 'forecast', resourceIds: [api.id], startedAt: new Date(Date.now() - 600_000) } });
    const session = await prisma.chatSession.create({ data: { projectId: project.id, title: 'console', engine: 'api', createdById: admin.id } });
    const tools = consoleTools(project, session.id, admin.id);
    const apply = async (change: Record<string, unknown>) => {
      const result = await tools.run('propose_change', change);
      if (!result.action) throw new Error(result.content);
      return decideAssistantActionAction(result.action.id, 'apply');
    };

    const page = JSON.parse((await tools.run('get_status_page', {})).content);
    expect(page).toMatchObject({ exists: true, autoIncidents: 'WARN', components: [{ id: 'm', name: 'Messaging API' }] });

    expect(await apply({ kind: 'statusPage.update', reason: 'only real outages', autoIncidents: 'CRIT', components: [{ component: 'messaging api', graceMin: 5 }] })).toMatchObject({ action: { status: 'APPLIED' } });
    const settings = await statusSettings(project);
    expect(settings).toMatchObject({ autoIncidents: 'CRIT', title: 'Edge', description: 'Public', slug, enabled: true });
    expect(settings.components[0]).toMatchObject({ id: 'm', group: 'Core', automatic: true, signals: { graceMin: 5 } });

    expect(await apply({ kind: 'incident.statusDisplay', reason: 'internal forecast', incident: 46, shown: false })).toMatchObject({ action: { status: 'APPLIED' } });
    expect(await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } })).toMatchObject({ statusHidden: true, severity: 'CRIT' });

    expect(await apply({ kind: 'resource.update', reason: 'less load', resource: 'edge', intervalSec: 30, config: { latencyMs: 3000 } })).toMatchObject({ action: { status: 'APPLIED' } });
    const saved = await prisma.resource.findUniqueOrThrow({ where: { id: api.id } });
    expect(saved).toMatchObject({ intervalSec: 30, name: 'edge', enabled: true });
    expect(saved.config).toMatchObject({ latencyMs: 3000 });
  });
});
