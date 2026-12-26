import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as FindingsModule from '@/services/insights/findings';
import type * as ManagerModule from '@/services/incidents/manager';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const HOUR = 3_600_000;

type Level = 'INFO' | 'WARN' | 'CRIT';

describe.skipIf(!url)('trustworthy findings on PostgreSQL', () => {
  let prisma: typeof Client;
  let findings: typeof FindingsModule;
  let manager: typeof ManagerModule;
  const suffix = Math.random().toString(36).slice(2, 8);
  const originalSecret = process.env.AUTH_SECRET;
  const quiet = { id: '', slug: `trust-pg-quiet-${suffix}` };
  const paged = { id: '', slug: `trust-pg-paged-${suffix}` };
  let userId = '';
  const cache = { id: '', name: 'cache' };
  const sessions = { id: '', name: 'sessions' };
  const api = { id: '', name: 'orders-api' };

  const hit = (ruleKey: string, severity: Level, subject = 'server') => ({ ruleKey, severity, subject, params: { error: 'connect ECONNREFUSED 10.20.0.4:6379' }, evidence: {} });
  const report = (project: { id: string; slug: string }, resource: { id: string; name: string }, hits: ReturnType<typeof hit>[]) =>
    findings.reconcileFindings({ projectId: project.id, projectSlug: project.slug, resourceId: resource.id, resourceName: resource.name, hits, collectionFailed: false });
  const times = async (count: number, work: () => Promise<void>) => {
    for (let index = 0; index < count; index += 1) await work();
  };
  const finding = (resourceId: string, ruleKey: string) => prisma.finding.findFirst({ where: { resourceId, ruleKey } });
  const notes = (findingId: string, kind: string) => prisma.notification.findMany({ where: { findingId, kind }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.ANTHROPIC_API_KEY = '';
    process.env.AUTH_SECRET = 'trust-lifecycle-test-secret-long-enough-for-wizmoni';
    ({ prisma } = await import('@/services/db/client'));
    findings = await import('@/services/insights/findings');
    manager = await import('@/services/incidents/manager');
    const { saveIncidentSettings } = await import('@/services/incidents/settings');
    const { mailConfigured } = await import('@/services/mail/settings');
    expect(await mailConfigured()).toBe(false);
    findings.forgetCandidates();

    await prisma.project.deleteMany({ where: { slug: { startsWith: 'trust-pg-' } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: 'trust-pg-' }, AND: { email: { endsWith: '@example.com' } } } });
    userId = (await prisma.user.create({ data: { email: `trust-pg-${suffix}@example.com`, name: 'Deniz', passwordHash: 'x', allProjects: true } })).id;
    quiet.id = (await prisma.project.create({ data: { slug: quiet.slug, name: 'Trust quiet' } })).id;
    paged.id = (await prisma.project.create({ data: { slug: paged.slug, name: 'Trust paged' } })).id;
    await saveIncidentSettings(quiet.id, { enabled: false });
    await saveIncidentSettings(paged.id, { settleMin: 5, reopenMin: 30, autoPostmortem: 'off' });
    cache.id = (await prisma.resource.create({ data: { projectId: quiet.id, kind: 'redis', name: cache.name, config: {} } })).id;
    sessions.id = (await prisma.resource.create({ data: { projectId: quiet.id, kind: 'redis', name: sessions.name, config: {} } })).id;
    api.id = (await prisma.resource.create({ data: { projectId: paged.id, kind: 'api', name: api.name, config: {} } })).id;
    const quick = { confirmFrames: 3, confirmMin: 0 };
    await prisma.ruleOverride.createMany({
      data: [
        { projectId: quiet.id, ruleKey: 'redis.down', params: quick },
        { projectId: quiet.id, ruleKey: 'redis.unreadable', params: quick },
        { projectId: paged.id, ruleKey: 'api.platform.unreachable', params: { confirmFrames: 1, confirmMin: 0 } },
      ],
    });
    findings.invalidateOverrides(quiet.id);
    findings.invalidateOverrides(paged.id);
  });

  afterAll(async () => {
    if (prisma) await prisma.project.deleteMany({ where: { id: { in: [quiet.id, paged.id].filter(Boolean) } } }).catch(() => undefined);
    if (prisma && userId) await prisma.user.deleteMany({ where: { id: userId } });
    process.env.AUTH_SECRET = originalSecret;
  });

  it('keeps a single bad reading as a candidate and opens the finding once it is confirmed', async () => {
    await report(quiet, cache, [hit('redis.down', 'CRIT')]);
    expect(await prisma.finding.count({ where: { resourceId: cache.id } })).toBe(0);
    expect(findings.pendingConfirmations(quiet.id, 'collector', cache.id)).toEqual([{ group: 'reach|server', candidate: expect.objectContaining({ streak: 1 }) }]);
    await report(quiet, cache, []);
    expect(findings.pendingConfirmations(quiet.id, 'collector', cache.id)).toEqual([]);

    await report(quiet, cache, [hit('redis.unreadable', 'WARN')]);
    await report(quiet, cache, [hit('redis.down', 'CRIT')]);
    expect(await prisma.finding.count({ where: { resourceId: cache.id } })).toBe(0);
    await report(quiet, cache, [hit('redis.down', 'CRIT')]);
    const opened = await finding(cache.id, 'redis.down');
    expect(opened).toMatchObject({ status: 'OPEN', severity: 'CRIT', occurrences: 3, confirmation: { mode: 'sustained', frames: 3, minutes: 0, seen: 3 } });
    expect(opened?.confirmedAt).toBeInstanceOf(Date);
    expect(opened && opened.firstSeenAt.getTime()).toBeLessThanOrEqual(opened?.confirmedAt?.getTime() ?? 0);
    expect(await finding(cache.id, 'redis.unreadable')).toBeNull();
    expect(await notes(opened?.id ?? '', 'finding.opened')).toHaveLength(1);
  });

  it('resolves by hand with a note, says who resolved it, and announces the condition coming back', async () => {
    const open = await finding(cache.id, 'redis.down');
    expect(await findings.resolveFindings([open?.id ?? ''], userId, 'Restarted the primary')).toBe(1);
    const resolved = await finding(cache.id, 'redis.down');
    expect(resolved).toMatchObject({ status: 'RESOLVED', resolvedBy: userId, resolveNote: 'Restarted the primary' });
    const notice = await notes(open?.id ?? '', 'finding.resolved');
    expect(notice).toHaveLength(1);
    expect(notice[0]).toMatchObject({ bodyKey: 'notif.finding.resolved.byBody', params: expect.objectContaining({ by: 'Deniz', resource: 'cache' }) });
    expect(findings.pendingConfirmations(quiet.id, 'collector', cache.id)).toEqual([]);
    expect(await prisma.finding.count({ where: { resourceId: cache.id } })).toBe(1);

    await times(2, () => report(quiet, cache, [hit('redis.down', 'CRIT')]));
    expect((await finding(cache.id, 'redis.down'))?.status).toBe('RESOLVED');
    await report(quiet, cache, [hit('redis.down', 'CRIT')]);
    const back = await finding(cache.id, 'redis.down');
    expect(back).toMatchObject({ id: open?.id, status: 'OPEN', reopens: 1, resolvedBy: null, resolveNote: null, resolvedAt: null });
    expect(await notes(open?.id ?? '', 'finding.opened')).toHaveLength(2);
  });

  it('reopens a finding that cleared by itself quietly when it flaps back, and speaks up only when it gets worse', async () => {
    await report(quiet, sessions, [hit('redis.memory.high', 'WARN')]);
    const first = await finding(sessions.id, 'redis.memory.high');
    expect(first).toMatchObject({ status: 'OPEN', severity: 'WARN' });
    await times(3, () => report(quiet, sessions, []));
    expect(await finding(sessions.id, 'redis.memory.high')).toMatchObject({ status: 'RESOLVED', resolvedBy: null });
    expect(await notes(first?.id ?? '', 'finding.resolved')).toEqual([expect.objectContaining({ bodyKey: 'notif.finding.resolved.body' })]);

    await report(quiet, sessions, [hit('redis.memory.high', 'WARN')]);
    expect(await finding(sessions.id, 'redis.memory.high')).toMatchObject({ id: first?.id, status: 'OPEN', reopens: 1 });
    expect(await notes(first?.id ?? '', 'finding.opened')).toHaveLength(1);
    expect(await notes(first?.id ?? '', 'finding.escalated')).toHaveLength(0);
    await report(quiet, sessions, [hit('redis.memory.high', 'CRIT')]);
    expect(await notes(first?.id ?? '', 'finding.escalated')).toHaveLength(1);
    expect(await prisma.finding.count({ where: { resourceId: sessions.id, ruleKey: 'redis.memory.high' } })).toBe(1);
  });

  it('archives a finding until it gets worse, keeps it quiet meanwhile and brings it back on a worse reading', async () => {
    const memory = hit('redis.memory.high', 'CRIT');
    await report(quiet, sessions, [hit('redis.fragmentation', 'WARN'), memory]);
    const open = await finding(sessions.id, 'redis.fragmentation');
    expect(open?.status).toBe('OPEN');
    expect(await findings.archiveFindings([open?.id ?? ''], userId, 'escalates')).toBe(1);
    expect(await finding(sessions.id, 'redis.fragmentation')).toMatchObject({ status: 'ARCHIVED', archivedBy: userId, archivedSeverity: 'WARN', archivedUntil: null });

    await report(quiet, sessions, [hit('redis.fragmentation', 'WARN'), memory]);
    await times(4, () => report(quiet, sessions, [memory]));
    expect((await finding(sessions.id, 'redis.fragmentation'))?.status).toBe('ARCHIVED');
    const quietBefore = await prisma.notification.count({ where: { findingId: open?.id } });

    await report(quiet, sessions, [hit('redis.fragmentation', 'CRIT'), memory]);
    expect(await finding(sessions.id, 'redis.fragmentation')).toMatchObject({ status: 'OPEN', severity: 'CRIT', archivedAt: null, archivedSeverity: null });
    expect(await prisma.notification.count({ where: { findingId: open?.id } })).toBe(quietBefore + 1);
    expect(await notes(open?.id ?? '', 'finding.escalated')).toHaveLength(1);
  });

  it('archives for a while: a finding still seen comes back, a finding that went quiet resolves without a word', async () => {
    const live = await finding(sessions.id, 'redis.memory.high');
    expect(await findings.archiveFindings([live?.id ?? ''], userId, '24h')).toBe(1);
    const archived = await finding(sessions.id, 'redis.memory.high');
    expect(archived?.archivedUntil && archived.archivedUntil.getTime() - Date.now()).toBeGreaterThan(23 * HOUR);
    await prisma.finding.update({ where: { id: live?.id }, data: { archivedUntil: new Date(Date.now() - 1_000) } });
    expect(await findings.archiveTick()).toBeGreaterThanOrEqual(1);
    expect(await finding(sessions.id, 'redis.memory.high')).toMatchObject({ status: 'OPEN', archivedAt: null });

    const stale = await finding(sessions.id, 'redis.fragmentation');
    expect(await findings.archiveFindings([stale?.id ?? ''], userId, '1h')).toBe(1);
    const resolvedNotes = (await notes(stale?.id ?? '', 'finding.resolved')).length;
    expect(await findings.archiveTick(new Date(Date.now() + 2 * HOUR))).toBeGreaterThanOrEqual(1);
    expect(await finding(sessions.id, 'redis.fragmentation')).toMatchObject({ status: 'RESOLVED', resolvedBy: null, archivedAt: null });
    expect(await notes(stale?.id ?? '', 'finding.resolved')).toHaveLength(resolvedNotes);
  });

  it('reopens resolved and archived findings by hand and never deletes one', async () => {
    const resolved = await finding(sessions.id, 'redis.fragmentation');
    const open = await finding(sessions.id, 'redis.memory.high');
    await findings.archiveFindings([open?.id ?? ''], userId, '7d');
    expect(await findings.reopenFindings([resolved?.id ?? '', open?.id ?? ''])).toBe(2);
    expect(await finding(sessions.id, 'redis.fragmentation')).toMatchObject({ status: 'OPEN', resolvedAt: null, resolvedBy: null });
    expect(await finding(sessions.id, 'redis.memory.high')).toMatchObject({ status: 'OPEN', archivedAt: null, archivedUntil: null });
    expect(await findings.resolveFindings([open?.id ?? ''], userId, null)).toBe(1);
    expect(await findings.reopenFindings([open?.id ?? ''])).toBe(1);
    expect(await prisma.finding.count({ where: { projectId: quiet.id } })).toBe(3);
  });

  it('never opens an incident for a monitoring finding', async () => {
    await report(paged, api, [hit('api.platform.unreachable', 'WARN', 'platform')]);
    const gap = await finding(api.id, 'api.platform.unreachable');
    expect(gap).toMatchObject({ status: 'OPEN', incidentId: null });
    expect(await notes(gap?.id ?? '', 'finding.opened')).toHaveLength(1);
    expect(await prisma.incident.count({ where: { projectId: paged.id } })).toBe(0);

    await report(paged, api, [hit('api.platform.unreachable', 'WARN', 'platform'), hit('api.errors.high', 'WARN', 'traffic')]);
    const errors = await finding(api.id, 'api.errors.high');
    expect(errors?.incidentId).toEqual(expect.any(String));
    expect(await prisma.incident.count({ where: { projectId: paged.id } })).toBe(1);
  });

  it('archives an incident, keeps it quiet, and brings it back when it gets worse', async () => {
    const errors = await finding(api.id, 'api.errors.high');
    const incidentId = errors?.incidentId ?? '';
    expect(await manager.archiveIncident(incidentId, userId, 'escalates')).toBe(true);
    expect(await manager.archiveIncident(incidentId, userId, 'escalates')).toBe(false);
    expect(await prisma.incident.findUnique({ where: { id: incidentId } })).toMatchObject({ archivedById: userId, archivedSeverity: 'WARN', archivedUntil: null, nextEscalationAt: null });

    await report(paged, api, [hit('api.platform.unreachable', 'WARN', 'platform'), hit('api.errors.high', 'WARN', 'traffic')]);
    expect((await prisma.incident.findUnique({ where: { id: incidentId } }))?.archivedAt).toBeInstanceOf(Date);

    await report(paged, api, [hit('api.platform.unreachable', 'WARN', 'platform'), hit('api.errors.high', 'CRIT', 'traffic')]);
    const back = await prisma.incident.findUnique({ where: { id: incidentId } });
    expect(back).toMatchObject({ archivedAt: null, severity: 'CRIT' });
    const events = await prisma.incidentEvent.findMany({ where: { incidentId, kind: { in: ['archived', 'unarchived'] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
    expect(events.map((event) => [event.kind, (event.detail as { reason?: string; mode?: string }).reason ?? (event.detail as { mode?: string }).mode])).toEqual([
      ['archived', 'escalates'],
      ['unarchived', 'escalated'],
    ]);
    expect(await prisma.incident.count({ where: { projectId: paged.id } })).toBe(1);
  });
});
