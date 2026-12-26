import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as EscalationModule from '@/services/incidents/escalation';
import type * as FindingsModule from '@/services/insights/findings';
import type * as ManagerModule from '@/services/incidents/manager';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const MIN = 60_000;

interface Received {
  event: string;
  body: Record<string, unknown>;
}

describe.skipIf(!url)('incident management on PostgreSQL', () => {
  let prisma: typeof Client;
  let manager: typeof ManagerModule;
  let escalation: typeof EscalationModule;
  let findings: typeof FindingsModule;
  let server: http.Server | null = null;
  let projectId = '';
  let channelId = '';
  let ayse = '';
  let burak = '';
  let night = '';
  let fallback = '';
  const received: Received[] = [];
  const pages: { userId: string; incidentId: string; title: string }[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;
  const slug = `incidents-pg-${suffix}`;

  const incident = (id: string) => prisma.incident.findUniqueOrThrow({ where: { id } });
  const events = (id: string, kind: string) => prisma.incidentEvent.findMany({ where: { incidentId: id, kind }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  const declare = (title: string, severity: 'WARN' | 'CRIT', policyId: string | null, userId = ayse) =>
    manager.declareIncident({ projectId, title, severity, summary: null, resourceIds: [], userId, policyId });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.ANTHROPIC_API_KEY = '';
    process.env.AUTH_SECRET = 'incidents-test-secret-long-enough-for-wizmoni';
    ({ prisma } = await import('@/services/db/client'));
    manager = await import('@/services/incidents/manager');
    escalation = await import('@/services/incidents/escalation');
    findings = await import('@/services/insights/findings');
    const { saveIncidentSettings } = await import('@/services/incidents/settings');
    const { mailConfigured } = await import('@/services/mail/settings');
    const { anthropicKey } = await import('@/services/settings/settings');
    const { channelSecretOf } = await import('@/core/notifications/channels');
    const { encryptSecret } = await import('@/services/auth/crypto');
    expect(await mailConfigured()).toBe(false);
    expect((await anthropicKey()).key).toBeNull();

    server = http.createServer((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => {
        body += chunk;
      });
      request.on('end', () => {
        received.push({ event: String(request.headers['x-wizmoni-event'] ?? ''), body: JSON.parse(body) as Record<string, unknown> });
        response.writeHead(204);
        response.end();
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const hookUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/page`;

    await prisma.project.deleteMany({ where: { slug: { startsWith: 'incidents-pg-' } } });
    await prisma.user.deleteMany({ where: { OR: [{ email: { startsWith: 'ayse-' } }, { email: { startsWith: 'burak-' } }], AND: { email: { endsWith: '@example.com' } } } });
    const project = await prisma.project.create({ data: { slug, name: 'Incidents PG' } });
    projectId = project.id;
    await saveIncidentSettings(projectId, { settleMin: 5, reopenMin: 30, autoPostmortem: 'off' });
    ayse = (await prisma.user.create({ data: { email: `ayse-${suffix}@example.com`, name: 'Ayşe', passwordHash: 'x', allProjects: true } })).id;
    burak = (await prisma.user.create({ data: { email: `burak-${suffix}@example.com`, name: 'Burak', passwordHash: 'x', allProjects: true, locale: 'tr' } })).id;
    channelId = (
      await prisma.notificationChannel.create({
        data: { projectId, kind: 'webhook', name: 'Pager hook', minSeverity: 'CRIT', kinds: ['backup.failed'], secret: encryptSecret(channelSecretOf({ kind: 'webhook', url: hookUrl, signingSecret: '', headers: [] })) },
      })
    ).id;
    night = (
      await prisma.escalationPolicy.create({
        data: {
          projectId,
          name: 'Night',
          minSeverity: 'CRIT',
          repeat: 0,
          steps: [
            { delayMin: 0, targets: [{ type: 'channel', id: channelId }] },
            { delayMin: 10, targets: [{ type: 'user', id: ayse }] },
          ],
        },
      })
    ).id;
    fallback = (
      await prisma.escalationPolicy.create({
        data: { projectId, name: 'Default', minSeverity: 'CRIT', isDefault: true, repeat: 0, steps: [{ delayMin: 0, targets: [{ type: 'user', id: burak }] }] },
      })
    ).id;
    escalation.addPager('test', async (user, page) => {
      pages.push({ userId: user.id, incidentId: page.incidentId, title: page.title });
      return true;
    });
  });

  afterAll(async () => {
    if (prisma && projectId) await prisma.project.delete({ where: { id: projectId } }).catch(() => undefined);
    if (prisma) await prisma.user.deleteMany({ where: { id: { in: [ayse, burak].filter(Boolean) } } });
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    process.env.AUTH_SECRET = originalSecret;
  });

  it('numbers declared incidents and starts a chosen policy whatever the severity', async () => {
    const chosen = await declare('Checkout is slow', 'WARN', night);
    const unescalated = await declare('Payments look odd', 'CRIT', null);
    expect([chosen.number, unescalated.number]).toEqual([1, 2]);
    expect(chosen).toMatchObject({ status: 'OPEN', origin: 'manual', severityLocked: true, ownerId: ayse, escalationChoice: 'policy', escalationPolicyId: night });
    expect(chosen.nextEscalationAt).not.toBeNull();
    expect(unescalated).toMatchObject({ escalationChoice: 'off', escalationPolicyId: null, nextEscalationAt: null });
    expect((await events(chosen.id, 'created'))[0].detail).toMatchObject({ origin: 'manual', title: 'Checkout is slow' });
    expect(received).toEqual([]);
  });

  it('pages the channel, then the person, then reports the policy as exhausted', async () => {
    const first = await prisma.incident.findFirstOrThrow({ where: { projectId, number: 1 } });
    const tickAt = new Date();
    await escalation.escalationTick(tickAt);
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ event: 'incident.page', body: { kind: 'incident.page', incidentId: first.id, title: 'You are paged for incident #1: Checkout is slow' } });
    const afterChannel = await incident(first.id);
    expect(afterChannel.escalationStep).toBe(1);
    expect(afterChannel.nextEscalationAt?.getTime()).toBe(tickAt.getTime() + 10 * MIN);
    const [channelPage] = await events(first.id, 'escalation.paged');
    expect(channelPage.detail).toMatchObject({ policy: 'Night', step: 1, round: 1, targets: [{ type: 'channel', id: channelId, name: 'Pager hook', via: ['channel'], error: null }] });

    await escalation.escalationTick(new Date(Date.now() + 11 * MIN));
    expect(pages).toEqual([{ userId: ayse, incidentId: first.id, title: 'You are paged for incident #1: Checkout is slow' }]);
    const paged = await events(first.id, 'escalation.paged');
    expect(paged[1].detail).toMatchObject({ step: 2, targets: [{ type: 'user', id: ayse, name: 'Ayşe', via: ['test'], error: null }] });
    expect((await events(first.id, 'escalation.exhausted'))[0].detail).toEqual({ policy: 'Night', steps: 2, rounds: 1 });
    expect((await incident(first.id)).nextEscalationAt).toBeNull();
    await escalation.escalationTick(new Date(Date.now() + 60 * MIN));
    expect(pages).toHaveLength(1);
    expect(received).toHaveLength(1);
  });

  it('lets only one of two simultaneous acknowledgements through', async () => {
    const declared = await declare('Queue is backing up', 'WARN', night, burak);
    const [one, two] = await Promise.all([manager.acknowledgeIncident(declared.id, ayse, 'console'), manager.acknowledgeIncident(declared.id, null, 'link')]);
    expect([one?.status, two?.status]).toEqual(['ACKNOWLEDGED', 'ACKNOWLEDGED']);
    const acknowledged = await incident(declared.id);
    expect(acknowledged.ownerId).toBe(burak);
    expect(acknowledged.nextEscalationAt).toBeNull();
    expect((await events(declared.id, 'status')).map((event) => (event.detail as { to: string }).to)).toEqual(['ACKNOWLEDGED']);
    expect(await manager.acknowledgeIncident(declared.id, burak, 'console')).toMatchObject({ acknowledgedById: acknowledged.acknowledgedById });

    await manager.unacknowledgeIncident(declared.id, burak);
    const reopened = await incident(declared.id);
    expect(reopened).toMatchObject({ status: 'OPEN', acknowledgedAt: null, escalationStep: 0, escalationPolicyId: night });
    expect(reopened.nextEscalationAt).not.toBeNull();
    await manager.resolveIncidentManually(declared.id, burak, null);
  });

  it('switches between the default policy, a chosen one and none', async () => {
    const declared = await declare('Slow search', 'WARN', null);
    await manager.setIncidentPolicy(declared.id, 'default', ayse);
    expect(await incident(declared.id)).toMatchObject({ escalationChoice: 'default', escalationPolicyId: null, nextEscalationAt: null });

    await manager.setIncidentSeverity(declared.id, 'CRIT', ayse);
    const raised = await incident(declared.id);
    expect(raised).toMatchObject({ severity: 'CRIT', escalationChoice: 'default', escalationPolicyId: fallback });
    expect(raised.nextEscalationAt).not.toBeNull();

    await manager.setIncidentPolicy(declared.id, night, ayse);
    expect(await incident(declared.id)).toMatchObject({ escalationChoice: 'policy', escalationPolicyId: night, escalationStep: 0 });

    await manager.setIncidentPolicy(declared.id, 'off', ayse);
    expect(await incident(declared.id)).toMatchObject({ escalationChoice: 'off', escalationPolicyId: null, nextEscalationAt: null });
    expect((await events(declared.id, 'escalation.policy')).map((event) => event.detail)).toEqual([
      { policyId: null, name: null, choice: 'default' },
      { policyId: night, name: 'Night', choice: 'policy' },
      { policyId: null, name: null, choice: 'off' },
    ]);
    await manager.resolveIncidentManually(declared.id, ayse, null);
  });

  it('keeps a chosen policy on reopen and takes the current default otherwise', async () => {
    const first = await prisma.incident.findFirstOrThrow({ where: { projectId, number: 1 } });
    await manager.resolveIncidentManually(first.id, ayse, 'Rolled back the deploy');
    const resolved = await incident(first.id);
    expect(resolved).toMatchObject({ status: 'RESOLVED', resolvedById: ayse, nextEscalationAt: null });
    expect((await events(first.id, 'note')).map((event) => event.detail)).toEqual([{ text: 'Rolled back the deploy' }]);
    await manager.reopenIncidentManually(first.id, burak);
    const reopened = await incident(first.id);
    expect(reopened).toMatchObject({ status: 'OPEN', resolvedAt: null, escalationChoice: 'policy', escalationPolicyId: night, escalationStep: 0 });
    expect(reopened.nextEscalationAt).not.toBeNull();
    await manager.resolveIncidentManually(first.id, ayse, null);

    const declared = await declare('Disk filling', 'CRIT', null);
    await manager.setIncidentPolicy(declared.id, 'default', ayse);
    expect((await incident(declared.id)).escalationPolicyId).toBe(fallback);
    await manager.resolveIncidentManually(declared.id, ayse, null);
    const replacement = await prisma.escalationPolicy.create({ data: { projectId, name: 'Weekend', minSeverity: 'WARN', repeat: 0, steps: [{ delayMin: 5, targets: [{ type: 'user', id: ayse }] }] } });
    await prisma.escalationPolicy.update({ where: { id: fallback }, data: { isDefault: false } });
    await prisma.escalationPolicy.update({ where: { id: replacement.id }, data: { isDefault: true } });
    await manager.reopenIncidentManually(declared.id, ayse);
    expect(await incident(declared.id)).toMatchObject({ status: 'OPEN', escalationChoice: 'default', escalationPolicyId: replacement.id });
    await manager.resolveIncidentManually(declared.id, ayse, null);
  });

  it('groups findings of related resources, settles, reopens when one returns and detaches on a manual resolve', async () => {
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'checkout-api', config: {} } });
    const redis = await prisma.resource.create({ data: { projectId, kind: 'redis', name: 'redis-primary', config: {} } });
    const { createRelation } = await import('@/services/relations/repo');
    await createRelation(projectId, { kind: 'uses', fromId: api.id, toId: redis.id, config: { note: '' } });
    const report = (resource: { id: string; name: string }, hits: { ruleKey: string; severity: 'WARN' | 'CRIT' }[]) =>
      findings.reconcileFindings({
        projectId,
        projectSlug: slug,
        resourceId: resource.id,
        resourceName: resource.name,
        hits: hits.map((hit) => ({ ...hit, subject: 'server', params: { value: 97 }, evidence: {} })),
        collectionFailed: false,
      });

    await report(redis, [{ ruleKey: 'redis.memory.high', severity: 'CRIT' }]);
    await report(api, [{ ruleKey: 'api.errors.high', severity: 'WARN' }]);
    const grouped = await prisma.incident.findFirstOrThrow({ where: { projectId, origin: 'auto' }, include: { findings: true } });
    expect(grouped.findings.map((finding) => finding.ruleKey).sort()).toEqual(['api.errors.high', 'redis.memory.high']);
    expect(grouped).toMatchObject({ status: 'OPEN', severity: 'CRIT', rootResourceId: redis.id, escalationChoice: 'default' });
    expect(grouped.escalationPolicyId).not.toBeNull();
    expect(await events(grouped.id, 'finding.joined')).toHaveLength(1);

    for (let pass = 0; pass < 3; pass += 1) {
      await report(redis, []);
      await report(api, []);
    }
    const settling = await incident(grouped.id);
    expect(settling.status).toBe('MONITORING');
    expect(settling.nextEscalationAt).toBeNull();
    expect((settling.autoResolveAt?.getTime() ?? 0) - Date.now()).toBeGreaterThan(4 * MIN);

    await manager.incidentTick(new Date(Date.now() + 6 * MIN));
    expect(await incident(grouped.id)).toMatchObject({ status: 'RESOLVED', resolvedById: null });
    expect((await events(grouped.id, 'status')).map((event) => (event.detail as { reason?: string }).reason)).toEqual(['allFindingsResolved', 'auto']);

    await report(redis, [{ ruleKey: 'redis.memory.high', severity: 'CRIT' }]);
    await manager.incidentTick(new Date(Date.now() + 7 * MIN));
    const back = await incident(grouped.id);
    expect(back.status).toBe('OPEN');
    expect((await events(grouped.id, 'status')).at(-1)?.detail).toMatchObject({ from: 'RESOLVED', to: 'OPEN', reason: 'findingReturned' });

    await manager.resolveIncidentManually(grouped.id, ayse, null);
    expect(await prisma.finding.count({ where: { incidentId: grouped.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] } } })).toBe(0);
    expect((await events(grouped.id, 'finding.removed')).map((event) => (event.detail as { reason: string }).reason)).toEqual(['resolvedWhileActive']);
  });
  it('lowers an automatic incident to its worst open finding once the worse ones resolve', async () => {
    const api = await prisma.resource.create({ data: { projectId, kind: 'api', name: 'orders-api', config: {} } });
    const cache = await prisma.resource.create({ data: { projectId, kind: 'redis', name: 'orders-cache', config: {} } });
    const { createRelation } = await import('@/services/relations/repo');
    await createRelation(projectId, { kind: 'uses', fromId: api.id, toId: cache.id, config: { note: '' } });
    const report = (resource: { id: string; name: string }, hits: { ruleKey: string; severity: 'WARN' | 'CRIT' }[]) =>
      findings.reconcileFindings({
        projectId,
        projectSlug: slug,
        resourceId: resource.id,
        resourceName: resource.name,
        hits: hits.map((hit) => ({ ...hit, subject: 'server', params: { value: 97 }, evidence: {} })),
        collectionFailed: false,
      });

    await report(cache, [{ ruleKey: 'redis.memory.high', severity: 'CRIT' }]);
    await report(api, [{ ruleKey: 'api.errors.high', severity: 'WARN' }]);
    const opened = await prisma.incident.findFirstOrThrow({ where: { projectId, origin: 'auto', rootResourceId: cache.id, status: { not: 'RESOLVED' } } });
    expect(opened.severity).toBe('CRIT');

    for (let pass = 0; pass < 3; pass += 1) {
      await report(cache, []);
      await report(api, [{ ruleKey: 'api.errors.high', severity: 'WARN' }]);
    }
    const settled = await incident(opened.id);
    expect(settled).toMatchObject({ status: 'OPEN', severity: 'WARN' });
    expect((await events(opened.id, 'severity')).map((event) => event.detail)).toContainEqual({ from: 'CRIT', to: 'WARN', settled: true });

    await manager.setIncidentSeverity(opened.id, 'CRIT', ayse);
    await report(api, [{ ruleKey: 'api.errors.high', severity: 'WARN' }]);
    expect((await incident(opened.id)).severity).toBe('CRIT');
    await manager.resolveIncidentManually(opened.id, ayse, null);
  });
});
