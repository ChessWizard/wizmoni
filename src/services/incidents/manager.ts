import type { Finding, Incident, IncidentStatus, Severity } from '@prisma/client';
import { Prisma } from '@prisma/client';
import type { CandidateIncident, ProjectGraph } from '@/core/incidents/grouping';
import { findingKind, neighborhood, pickIncident, probableRoot } from '@/core/incidents/grouping';
import type { IncidentSettings } from '@/core/incidents/settings';
import { describeError } from '@/core/format/errors';
import { ruleCategory } from '@/core/rules/catalog';
import { atLeast, severityRank } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import type { ArchiveMode } from '@/core/insights/lifecycle';
import { archiveSpanMs } from '@/core/insights/lifecycle';
import type { AnnounceKind } from '@/services/insights/findings';
import { archiveTick as findingArchiveTick, findingRoute, onFindingResolved, setFindingRouter } from '@/services/insights/findings';
import type { NotificationKind } from '@/core/notifications/types';
import { notify, setIncidentLoader } from '@/services/notifications/notify';
import { incidentMessageDetail, incidentPath } from './detail';
import type { EscalationTarget } from '@/core/incidents/escalation';
import { beginEscalation, escalationTick, pageTargets } from './escalation';
import { addEvent } from './events';
import { projectGraph } from './graph';
import { autoPostmortem } from './postmortem';
import { incidentSettings } from './settings';
import { incidentSilence, releaseTick, suppressionFor } from './suppress';

export const ACTIVE_STATUSES: IncidentStatus[] = ['OPEN', 'ACKNOWLEDGED', 'MONITORING'];
const ACTIVE_FINDING = { in: ['OPEN', 'ACKNOWLEDGED'] as ('OPEN' | 'ACKNOWLEDGED')[] };
const NOT_ARCHIVED = { archivedAt: null, archivedById: null, archivedUntil: null, archivedSeverity: null };

const lockStore = globalThis as typeof globalThis & { __wizmoniIncidentLocks?: Map<string, Promise<unknown>> };
const locks: Map<string, Promise<unknown>> = lockStore.__wizmoniIncidentLocks ?? new Map();
lockStore.__wizmoniIncidentLocks = locks;

export function withProjectLock<T>(projectId: string, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(projectId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  locks.set(projectId, next);
  void next
    .finally(() => {
      if (locks.get(projectId) === next) locks.delete(projectId);
    })
    .catch(() => undefined);
  return next;
}

function higher(a: Severity, b: Severity): Severity {
  return severityRank(a) >= severityRank(b) ? a : b;
}

function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function groupKeyOf(finding: { source: string; scopeKey: string | null }): string | null {
  if (finding.source === 'collector' || !finding.scopeKey) return null;
  return `${finding.source}:${finding.scopeKey}`;
}

async function candidates(projectId: string): Promise<(CandidateIncident & { incident: Incident })[]> {
  const rows = await prisma.incident.findMany({
    where: { projectId, status: { in: ACTIVE_STATUSES }, archivedAt: null },
    orderBy: { lastActivityAt: 'desc' },
    take: 50,
    include: { findings: { select: { resourceId: true, source: true, scopeKey: true, ruleKey: true } } },
  });
  return rows.map(({ findings, ...incident }) => ({
    id: incident.id,
    resourceIds: [...new Set([...findings.map((finding) => finding.resourceId).filter((id): id is string => Boolean(id)), ...idsOf(incident.resourceIds), ...(incident.rootResourceId ? [incident.rootResourceId] : [])])],
    groupKeys: [...new Set(findings.map(groupKeyOf).filter((key): key is string => Boolean(key)))],
    lastActivityAt: incident.lastActivityAt.getTime(),
    kinds: [...new Set(findings.map((finding) => findingKind(finding.ruleKey)))],
    incident,
  }));
}

async function nextNumber(projectId: string): Promise<number> {
  const last = await prisma.incident.findFirst({ where: { projectId }, orderBy: { number: 'desc' }, select: { number: true } });
  return (last?.number ?? 0) + 1;
}

async function createIncident(data: Omit<Prisma.IncidentUncheckedCreateInput, 'number'>): Promise<Incident> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.incident.create({ data: { ...data, number: await nextNumber(data.projectId) } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002' || attempt >= 4) throw error;
    }
  }
}

function rootOf(incident: Incident, members: { resourceId: string | null; firstSeenAt: Date }[], graph: ProjectGraph): string | null {
  const firstSeen: Record<string, number> = {};
  for (const member of members) {
    if (!member.resourceId) continue;
    firstSeen[member.resourceId] = Math.min(firstSeen[member.resourceId] ?? Infinity, member.firstSeenAt.getTime());
  }
  const declared = idsOf(incident.resourceIds);
  for (const id of declared) firstSeen[id] = Math.min(firstSeen[id] ?? Infinity, incident.startedAt.getTime());
  return probableRoot([...Object.keys(firstSeen)], graph, firstSeen);
}

export async function refreshIncident(incidentId: string): Promise<Incident | null> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return null;
  const [members, graph] = await Promise.all([
    prisma.finding.findMany({ where: { incidentId }, select: { id: true, resourceId: true, severity: true, status: true, firstSeenAt: true } }),
    projectGraph(incident.projectId),
  ]);
  const active = members.filter((member) => member.status === 'OPEN' || member.status === 'ACKNOWLEDGED');
  let severity = incident.severity;
  if (!incident.severityLocked && active.length) {
    const worst = active.map((member) => member.severity).reduce((a, b) => higher(a, b));
    severity = incident.origin === 'auto' ? worst : higher(severity, worst);
  }
  const lead = members.find((member) => member.id === incident.leadFindingId);
  const strongest = [...(active.length ? active : members)].sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.firstSeenAt.getTime() - b.firstSeenAt.getTime())[0];
  const leadFindingId = !lead || (strongest && severityRank(strongest.severity) > severityRank(lead.severity)) ? (strongest?.id ?? null) : lead.id;
  const back = incident.status === 'MONITORING' && active.length > 0;
  if (severityRank(severity) < severityRank(incident.severity)) await addEvent(incident.id, 'severity', { from: incident.severity, to: severity, settled: true });
  return prisma.incident.update({
    where: { id: incidentId },
    data: {
      severity,
      leadFindingId,
      rootResourceId: rootOf(incident, members, graph),
      ...(back ? { status: incident.acknowledgedAt ? 'ACKNOWLEDGED' : 'OPEN', monitoringAt: null, autoResolveAt: null } : {}),
    },
  });
}

interface Attached {
  incident: Incident;
  created: boolean;
  reopened: boolean;
  returned: boolean;
  previousSeverity: Severity | null;
}

async function reopen(incident: Incident, now: Date, userId: string | null, reason: string): Promise<Incident> {
  const reopened = await prisma.incident.update({
    where: { id: incident.id },
    data: {
      status: 'OPEN',
      resolvedAt: null,
      resolvedById: null,
      acknowledgedAt: null,
      acknowledgedById: null,
      monitoringAt: null,
      autoResolveAt: null,
      ...NOT_ARCHIVED,
      escalationPolicyId: incident.escalationChoice === 'policy' ? incident.escalationPolicyId : null,
      escalationStep: 0,
      escalationRound: 0,
      nextEscalationAt: null,
      lastActivityAt: now,
    },
  });
  await addEvent(incident.id, 'status', { from: incident.status, to: 'OPEN', reason }, { userId });
  return reopened;
}

async function join(incident: Incident, finding: Finding, now: Date, flags: { created: boolean; reopened: boolean }): Promise<Attached> {
  if (finding.incidentId !== incident.id) await prisma.finding.update({ where: { id: finding.id }, data: { incidentId: incident.id } });
  if (!flags.created && finding.incidentId !== incident.id) {
    await addEvent(incident.id, 'finding.joined', { findingId: finding.id, ruleKey: finding.ruleKey, subject: finding.subject, severity: finding.severity, resourceId: finding.resourceId, params: finding.params });
  } else if (finding.incidentId === incident.id && !flags.created) {
    await addEvent(incident.id, 'severity', { findingId: finding.id, ruleKey: finding.ruleKey, subject: finding.subject, severity: finding.severity, params: finding.params, auto: true });
  }
  await prisma.incident.update({ where: { id: incident.id }, data: { lastActivityAt: now } });
  const refreshed = (await refreshIncident(incident.id)) ?? incident;
  const returned = incident.status === 'MONITORING' && refreshed.status !== 'MONITORING';
  if (returned) await addEvent(incident.id, 'status', { from: 'MONITORING', to: refreshed.status, reason: 'finding' });
  return { incident: refreshed, ...flags, returned, previousSeverity: flags.created ? null : incident.severity };
}

async function attach(finding: Finding, settings: IncidentSettings, now: Date): Promise<Attached> {
  return withProjectLock(finding.projectId, async () => {
    const fresh = (await prisma.finding.findUnique({ where: { id: finding.id } })) ?? finding;
    if (fresh.incidentId) {
      const current = await prisma.incident.findUnique({ where: { id: fresh.incidentId } });
      if (current && ACTIVE_STATUSES.includes(current.status)) return join(current, fresh, now, { created: false, reopened: false });
      if (current && current.status === 'RESOLVED' && current.resolvedAt && now.getTime() - current.resolvedAt.getTime() <= settings.reopenMin * 60_000) {
        return join(await reopen(current, now, null, 'finding'), fresh, now, { created: false, reopened: true });
      }
    }
    const graph = await projectGraph(fresh.projectId);
    const related = fresh.resourceId ? neighborhood(fresh.resourceId, graph, settings.hops) : new Set<string>();
    const list = await candidates(fresh.projectId);
    const chosen = pickIncident({ resourceId: fresh.resourceId, groupKey: groupKeyOf(fresh), related, candidates: list, now: now.getTime(), windowMs: settings.groupWindowMin * 60_000, kind: findingKind(fresh.ruleKey) });
    const existing = chosen ? list.find((item) => item.id === chosen)?.incident : undefined;
    if (existing) return join(existing, fresh, now, { created: false, reopened: false });
    const incident = await createIncident({
      projectId: fresh.projectId,
      severity: fresh.severity,
      origin: 'auto',
      leadFindingId: fresh.id,
      rootResourceId: fresh.resourceId,
      startedAt: fresh.firstSeenAt < now ? fresh.firstSeenAt : now,
      lastActivityAt: now,
    });
    await prisma.finding.update({ where: { id: fresh.id }, data: { incidentId: incident.id } });
    await addEvent(incident.id, 'created', { origin: 'auto', findingId: fresh.id, ruleKey: fresh.ruleKey, subject: fresh.subject, severity: fresh.severity, resourceId: fresh.resourceId, params: fresh.params });
    return { incident: (await refreshIncident(incident.id)) ?? incident, created: true, reopened: false, returned: false, previousSeverity: null };
  });
}

function titleKeyFor(kind: AnnounceKind): string {
  return `notif.${kind}.title`;
}

async function markNotified(incident: Incident): Promise<void> {
  await prisma.incident.update({ where: { id: incident.id }, data: { notifiedSeverity: incident.severity } });
}

setFindingRouter(async ({ finding, kind, link, announce }) => {
  const now = new Date();
  const hold = await suppressionFor(finding, now);
  if (hold) {
    await prisma.finding.update({ where: { id: finding.id }, data: { suppressedBy: hold.key, announcePending: hold.announceAfter, notifiedSeverity: null } });
    if (finding.incidentId) await addEvent(finding.incidentId, 'silenced', { findingId: finding.id, by: hold.key, until: hold.until });
    return;
  }
  if (finding.suppressedBy || finding.announcePending) await prisma.finding.update({ where: { id: finding.id }, data: { suppressedBy: null, announcePending: false } });
  const settings = await incidentSettings(finding.projectId);
  if (!settings.enabled || !atLeast(finding.severity, settings.minSeverity) || ruleCategory(finding.ruleKey) === 'monitoring') {
    await announce();
    return;
  }
  const attached = await attach(finding, settings, now);
  let incident = attached.incident;
  if (incident.archivedAt) {
    const worse = incident.archivedSeverity !== null && severityRank(incident.severity) > severityRank(incident.archivedSeverity);
    if (!worse) return;
    incident = (await unarchiveIncident(incident.id, null, 'escalated')) ?? incident;
  }
  const path = await incidentPath(incident);
  const raised = attached.previousSeverity !== null && severityRank(incident.severity) > severityRank(attached.previousSeverity);
  if (settings.notifyPer === 'finding') {
    await announce(kind, link, { incidentId: incident.id });
    if (attached.created || attached.reopened || attached.returned || (raised && !incident.escalationPolicyId)) await beginEscalation(incident, now);
    return;
  }
  const silenced = await incidentSilence(incident.projectId, incident.id, now);
  if (attached.created) {
    await announce('incident.opened', path, { titleKey: titleKeyFor('incident.opened'), incidentId: incident.id });
    await markNotified(incident);
    await beginEscalation(incident, now);
    return;
  }
  if (attached.reopened) {
    if (!silenced) await announce('incident.reopened', path, { titleKey: titleKeyFor('incident.reopened'), incidentId: incident.id });
    await markNotified(incident);
    await beginEscalation(incident, now);
    return;
  }
  const above = incident.notifiedSeverity === null || severityRank(incident.severity) > severityRank(incident.notifiedSeverity);
  if (raised && above) {
    if (!silenced) await announce('incident.escalated', path, { titleKey: titleKeyFor('incident.escalated'), incidentId: incident.id });
    await markNotified(incident);
    if (!incident.escalationPolicyId || attached.returned) await beginEscalation(incident, now);
    return;
  }
  if (attached.returned) await beginEscalation(incident, now);
});

export async function announceIncident(incident: Incident, kind: NotificationKind, params: Record<string, string | number> = {}, options: { bodyKey?: string; titleKey?: string } = {}): Promise<void> {
  const lead = incident.leadFindingId ? await prisma.finding.findUnique({ where: { id: incident.leadFindingId } }) : null;
  const resource = lead?.resourceId ? await prisma.resource.findUnique({ where: { id: lead.resourceId }, select: { name: true } }) : null;
  const route = lead ? await findingRoute(lead) : null;
  await notify({
    projectId: incident.projectId,
    channelIds: route?.channelIds,
    direct: route?.channelIds !== undefined,
    kind,
    severity: incident.severity,
    titleKey: options.titleKey ?? `notif.${kind}.title`,
    bodyKey: options.bodyKey ?? `notif.${kind}.body`,
    params: { ...((lead?.params ?? {}) as Record<string, string | number>), ...(resource ? { resource: resource.name } : {}), ...params },
    link: await incidentPath(incident),
    findingId: lead?.id,
    incidentId: incident.id,
  });
}

async function userName(userId: string | null): Promise<string> {
  if (!userId) return '';
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  return user?.name ?? '';
}

export async function resolveIncident(incident: Incident, now: Date, userId: string | null, how: 'auto' | 'manual' | 'merged', mergedInto?: number): Promise<Incident> {
  const resolved = await prisma.incident.update({
    where: { id: incident.id },
    data: { status: 'RESOLVED', resolvedAt: now, resolvedById: userId, autoResolveAt: null, nextEscalationAt: null, ...NOT_ARCHIVED },
  });
  await addEvent(incident.id, 'status', { from: incident.status, to: 'RESOLVED', reason: how, ...(mergedInto ? { mergedInto } : {}) }, { userId });
  if (how === 'merged') return resolved;
  const settings = await incidentSettings(incident.projectId);
  if (settings.notifyPer === 'incident' && incident.notifiedSeverity !== null) {
    const minutes = Math.max(1, Math.round((now.getTime() - incident.startedAt.getTime()) / 60_000));
    await announceIncident(resolved, 'incident.resolved', { minutes, by: await userName(userId) }, { bodyKey: userId ? 'notif.incident.resolved.byBody' : 'notif.incident.resolved.body' }).catch(() => undefined);
  }
  void autoPostmortem(resolved, settings).catch((error) => console.error(`[wizmoni] postmortem for incident ${incident.id} failed: ${describeError(error)}`));
  return resolved;
}

onFindingResolved(async (finding) => {
  if (!finding.incidentId) return false;
  const incidentId = finding.incidentId;
  const settings = await incidentSettings(finding.projectId);
  const handled = settings.notifyPer === 'incident';
  return withProjectLock(finding.projectId, async () => {
    const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
    if (!incident) return false;
    await addEvent(incident.id, finding.status === 'ARCHIVED' ? 'finding.archived' : 'finding.resolved', { findingId: finding.id, ruleKey: finding.ruleKey, subject: finding.subject, resourceId: finding.resourceId, params: finding.params });
    if (!ACTIVE_STATUSES.includes(incident.status)) return handled;
    const active = await prisma.finding.count({ where: { incidentId: incident.id, status: ACTIVE_FINDING } });
    if (active > 0 || incident.status === 'MONITORING') {
      await refreshIncident(incident.id);
      return handled;
    }
    const now = new Date();
    if (incident.origin === 'manual') {
      await addEvent(incident.id, 'note', { auto: 'allFindingsResolved' });
      return handled;
    }
    if (settings.settleMin === 0) {
      await resolveIncident(incident, now, null, 'auto');
      return handled;
    }
    await prisma.incident.update({ where: { id: incident.id }, data: { status: 'MONITORING', monitoringAt: now, autoResolveAt: new Date(now.getTime() + settings.settleMin * 60_000), nextEscalationAt: null } });
    await addEvent(incident.id, 'status', { from: incident.status, to: 'MONITORING', reason: 'allFindingsResolved', settleMin: settings.settleMin });
    return handled;
  });
});

setIncidentLoader((incidentId) => incidentMessageDetail(incidentId));

async function settleTick(now: Date): Promise<void> {
  const due = await prisma.incident.findMany({ where: { status: 'MONITORING', autoResolveAt: { lte: now } }, take: 50 });
  for (const incident of due) {
    await withProjectLock(incident.projectId, async () => {
      const current = await prisma.incident.findUnique({ where: { id: incident.id } });
      if (!current || current.status !== 'MONITORING' || !current.autoResolveAt || current.autoResolveAt > now) return;
      const active = await prisma.finding.count({ where: { incidentId: incident.id, status: ACTIVE_FINDING } });
      if (active) {
        await refreshIncident(incident.id);
        return;
      }
      await resolveIncident(current, now, null, 'auto');
    });
  }
}

async function returnTick(now: Date): Promise<void> {
  const returned = await prisma.finding.findMany({
    where: { status: ACTIVE_FINDING, incidentId: { not: null }, incident: { status: { in: ['MONITORING', 'RESOLVED'] } } },
    orderBy: { lastSeenAt: 'asc' },
    take: 200,
  });
  const byIncident = new Map<string, Finding[]>();
  for (const finding of returned) byIncident.set(finding.incidentId as string, [...(byIncident.get(finding.incidentId as string) ?? []), finding]);
  for (const [incidentId, findings] of byIncident) {
    const projectId = findings[0].projectId;
    const settings = await incidentSettings(projectId);
    const outcome = await withProjectLock(projectId, async (): Promise<{ kind: 'returned' | 'reopened'; incident: Incident } | 'detached' | null> => {
      const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
      if (!incident) return null;
      if (incident.status === 'MONITORING') {
        await prisma.incident.update({ where: { id: incident.id }, data: { lastActivityAt: now } });
        const refreshed = await refreshIncident(incident.id);
        if (!refreshed || refreshed.status === 'MONITORING') return null;
        await addEvent(incident.id, 'status', { from: 'MONITORING', to: refreshed.status, reason: 'findingReturned', findingId: findings[0].id });
        return { kind: 'returned', incident: refreshed };
      }
      if (incident.status !== 'RESOLVED') return null;
      if (settings.enabled && incident.resolvedAt && now.getTime() - incident.resolvedAt.getTime() <= settings.reopenMin * 60_000) {
        const reopened = await reopen(incident, now, null, 'findingReturned');
        return { kind: 'reopened', incident: (await refreshIncident(reopened.id)) ?? reopened };
      }
      await prisma.finding.updateMany({ where: { id: { in: findings.map((finding) => finding.id) } }, data: { incidentId: null } });
      return 'detached';
    });
    if (outcome === 'detached') {
      for (const finding of findings) await routeAgain(finding);
      continue;
    }
    if (!outcome) continue;
    if (outcome.kind === 'reopened' && settings.notifyPer === 'incident') {
      if (!(await incidentSilence(outcome.incident.projectId, outcome.incident.id, now))) await announceIncident(outcome.incident, 'incident.reopened').catch(() => undefined);
      await markNotified(outcome.incident);
    }
    await beginEscalation(outcome.incident, now);
  }
}

async function routeAgain(finding: Finding): Promise<void> {
  const settings = await incidentSettings(finding.projectId);
  if (!settings.enabled || !atLeast(finding.severity, settings.minSeverity)) return;
  const attached = await attach({ ...finding, incidentId: null }, settings, new Date());
  if (attached.created && settings.notifyPer === 'incident') {
    await announceIncident(attached.incident, 'incident.opened', {}, { bodyKey: `rule.${finding.ruleKey}.message` }).catch(() => undefined);
    await markNotified(attached.incident);
  }
  if (attached.created) await beginEscalation(attached.incident);
}

async function archiveExpiryTick(now: Date): Promise<void> {
  await findingArchiveTick(now);
  const due = await prisma.incident.findMany({ where: { archivedUntil: { lte: now } }, select: { id: true, projectId: true }, take: 50 });
  for (const row of due) await withProjectLock(row.projectId, () => unarchiveIncident(row.id, null, 'expired'));
}

export async function archiveIncident(incidentId: string, userId: string, mode: ArchiveMode): Promise<boolean> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status === 'RESOLVED' || incident.archivedAt) return false;
  const now = new Date();
  const span = archiveSpanMs(mode);
  const claimed = await prisma.incident.updateMany({
    where: { id: incidentId, archivedAt: null, status: { not: 'RESOLVED' } },
    data: { archivedAt: now, archivedById: userId, archivedUntil: span === null ? null : new Date(now.getTime() + span), archivedSeverity: incident.severity, nextEscalationAt: null },
  });
  if (!claimed.count) return false;
  await addEvent(incidentId, 'archived', { mode }, { userId });
  return true;
}

export async function unarchiveIncident(incidentId: string, userId: string | null, reason: 'manual' | 'expired' | 'escalated'): Promise<Incident | null> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || !incident.archivedAt) return incident;
  const claimed = await prisma.incident.updateMany({ where: { id: incidentId, archivedAt: { not: null } }, data: NOT_ARCHIVED });
  if (!claimed.count) return prisma.incident.findUnique({ where: { id: incidentId } });
  const updated = await prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
  await addEvent(incidentId, 'unarchived', { reason }, { userId });
  await beginEscalation(updated);
  return prisma.incident.findUnique({ where: { id: incidentId } });
}

export async function incidentTick(now = new Date()): Promise<void> {
  await releaseTick(now).catch((error) => console.error(`[wizmoni] held findings check failed: ${describeError(error)}`));
  await archiveExpiryTick(now).catch((error) => console.error(`[wizmoni] archive expiry check failed: ${describeError(error)}`));
  await settleTick(now);
  await returnTick(now);
  await escalationTick(now);
}

export async function acknowledgeIncident(incidentId: string, userId: string | null, via: 'console' | 'link'): Promise<Incident | null> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status !== 'OPEN') return incident;
  const now = new Date();
  const claimed = await prisma.incident.updateMany({
    where: { id: incidentId, status: 'OPEN' },
    data: { status: 'ACKNOWLEDGED', acknowledgedAt: now, acknowledgedById: userId, nextEscalationAt: null, ...(incident.ownerId || !userId ? {} : { ownerId: userId }) },
  });
  if (!claimed.count) return prisma.incident.findUnique({ where: { id: incidentId } });
  const updated = await prisma.incident.findUniqueOrThrow({ where: { id: incidentId } });
  await prisma.finding.updateMany({ where: { incidentId, status: 'OPEN' }, data: { status: 'ACKNOWLEDGED', acknowledgedAt: now, acknowledgedBy: userId ?? 'link' } });
  await addEvent(incidentId, 'status', { from: 'OPEN', to: 'ACKNOWLEDGED', via }, { userId });
  const settings = await incidentSettings(incident.projectId);
  if (settings.notifyPer === 'incident' && incident.notifiedSeverity !== null) {
    await announceIncident(updated, 'incident.acknowledged', { by: (await userName(userId)) || '—' }).catch(() => undefined);
  }
  return updated;
}

export async function unacknowledgeIncident(incidentId: string, userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status !== 'ACKNOWLEDGED') return;
  const updated = await prisma.incident.update({ where: { id: incidentId }, data: { status: 'OPEN', acknowledgedAt: null, acknowledgedById: null, escalationStep: 0, escalationRound: 0 } });
  await prisma.finding.updateMany({ where: { incidentId, status: 'ACKNOWLEDGED' }, data: { status: 'OPEN', acknowledgedAt: null, acknowledgedBy: null } });
  await addEvent(incidentId, 'status', { from: 'ACKNOWLEDGED', to: 'OPEN', reason: 'manual' }, { userId });
  await beginEscalation(updated);
}

export async function resolveIncidentManually(incidentId: string, userId: string, note: string | null): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status === 'RESOLVED') return;
  await withProjectLock(incident.projectId, async () => {
    const active = await prisma.finding.findMany({ where: { incidentId, status: ACTIVE_FINDING }, select: { id: true, ruleKey: true, subject: true } });
    if (active.length) {
      await prisma.finding.updateMany({ where: { id: { in: active.map((finding) => finding.id) } }, data: { incidentId: null } });
      for (const finding of active) await addEvent(incidentId, 'finding.removed', { findingId: finding.id, ruleKey: finding.ruleKey, subject: finding.subject, reason: 'resolvedWhileActive' }, { userId });
    }
    if (note) await addEvent(incidentId, 'note', { text: note }, { userId });
    await resolveIncident(incident, new Date(), userId, 'manual');
  });
}

export async function reopenIncidentManually(incidentId: string, userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status !== 'RESOLVED') return;
  const reopened = await reopen(incident, new Date(), userId, 'manual');
  await beginEscalation(reopened);
}

export async function declareIncident(input: { projectId: string; title: string; severity: Severity; summary: string | null; resourceIds: string[]; userId: string; policyId: string | null }): Promise<Incident> {
  const now = new Date();
  const incident = await withProjectLock(input.projectId, () =>
    createIncident({
      projectId: input.projectId,
      title: input.title,
      summary: input.summary,
      severity: input.severity,
      severityLocked: true,
      origin: 'manual',
      resourceIds: input.resourceIds,
      ownerId: input.userId,
      createdById: input.userId,
      escalationPolicyId: input.policyId,
      escalationChoice: input.policyId ? 'policy' : 'off',
      startedAt: now,
      lastActivityAt: now,
    }),
  );
  await addEvent(incident.id, 'created', { origin: 'manual', title: input.title, severity: input.severity, resourceIds: input.resourceIds }, { userId: input.userId });
  const refreshed = (await refreshIncident(incident.id)) ?? incident;
  await announceIncident(refreshed, 'incident.opened', { by: await userName(input.userId), summary: input.summary ?? '' }, { bodyKey: 'notif.incident.declared.body' }).catch(() => undefined);
  await markNotified(refreshed);
  await beginEscalation(refreshed, now);
  return (await prisma.incident.findUnique({ where: { id: refreshed.id } })) ?? refreshed;
}

export async function mergeIncidents(sourceId: string, targetId: string, userId: string): Promise<void> {
  if (sourceId === targetId) return;
  const [source, target] = await Promise.all([prisma.incident.findUnique({ where: { id: sourceId } }), prisma.incident.findUnique({ where: { id: targetId } })]);
  if (!source || !target || source.projectId !== target.projectId || target.status === 'RESOLVED') return;
  await withProjectLock(source.projectId, async () => {
    await prisma.finding.updateMany({ where: { incidentId: sourceId }, data: { incidentId: targetId } });
    const declared = [...new Set([...idsOf(target.resourceIds), ...idsOf(source.resourceIds)])];
    await prisma.incident.update({ where: { id: targetId }, data: { resourceIds: declared, lastActivityAt: new Date(), ...(severityRank(source.severity) > severityRank(target.severity) && !target.severityLocked ? { severity: source.severity } : {}) } });
    await addEvent(targetId, 'merged', { from: source.number, fromId: source.id }, { userId });
    await addEvent(sourceId, 'merged', { into: target.number, intoId: target.id }, { userId });
    if (source.status !== 'RESOLVED') await resolveIncident(source, new Date(), userId, 'merged', target.number);
    await refreshIncident(targetId);
  });
}

export async function detachFinding(incidentId: string, findingId: string, userId: string): Promise<void> {
  const finding = await prisma.finding.findFirst({ where: { id: findingId, incidentId } });
  if (!finding) return;
  await prisma.finding.update({ where: { id: findingId }, data: { incidentId: null } });
  await addEvent(incidentId, 'finding.removed', { findingId, ruleKey: finding.ruleKey, subject: finding.subject, reason: 'manual' }, { userId });
  await refreshIncident(incidentId);
}

export async function setIncidentSeverity(incidentId: string, severity: Severity | null, userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return;
  if (severity === null) {
    await prisma.incident.update({ where: { id: incidentId }, data: { severityLocked: false } });
    await addEvent(incidentId, 'severity', { locked: false }, { userId });
    await refreshIncident(incidentId);
    return;
  }
  const updated = await prisma.incident.update({ where: { id: incidentId }, data: { severity, severityLocked: true } });
  await addEvent(incidentId, 'severity', { from: incident.severity, to: severity, locked: true }, { userId });
  if (severityRank(severity) > severityRank(incident.notifiedSeverity ?? 'INFO') && updated.status !== 'RESOLVED') {
    const settings = await incidentSettings(incident.projectId);
    if (settings.notifyPer === 'incident') await announceIncident(updated, 'incident.escalated', { by: await userName(userId) }).catch(() => undefined);
    await markNotified(updated);
    if (!updated.escalationPolicyId) await beginEscalation(updated);
  }
}

export async function setIncidentOwner(incidentId: string, ownerId: string | null, userId: string): Promise<void> {
  await prisma.incident.update({ where: { id: incidentId }, data: { ownerId } });
  await addEvent(incidentId, 'owner', { ownerId, name: await userName(ownerId) }, { userId });
}

export async function setIncidentTitle(incidentId: string, title: string | null, summary: string | null, userId: string): Promise<void> {
  await prisma.incident.update({ where: { id: incidentId }, data: { title, summary } });
  await addEvent(incidentId, 'title', { title, summary }, { userId });
}

export async function setIncidentPublic(incidentId: string, value: boolean, publicTitle: string | null, userId: string): Promise<void> {
  await prisma.incident.update({ where: { id: incidentId }, data: { public: value, publicTitle, statusHidden: !value } });
  await addEvent(incidentId, 'visibility', { public: value, publicTitle }, { userId });
}

export async function setIncidentPolicy(incidentId: string, choice: string, userId: string): Promise<void> {
  const policyId = choice === 'off' || choice === 'default' ? null : choice;
  const incident = await prisma.incident.update({ where: { id: incidentId }, data: { escalationPolicyId: policyId, escalationChoice: policyId ? 'policy' : choice, escalationStep: 0, escalationRound: 0, nextEscalationAt: null } });
  const policy = policyId ? await prisma.escalationPolicy.findUnique({ where: { id: policyId }, select: { name: true } }) : null;
  await addEvent(incidentId, 'escalation.policy', { policyId, name: policy?.name ?? null, choice: policyId ? 'policy' : choice }, { userId });
  if (choice !== 'off' && incident.status === 'OPEN') await beginEscalation(incident);
}

export async function addIncidentNote(incidentId: string, text: string, userId: string): Promise<void> {
  await addEvent(incidentId, 'note', { text }, { userId });
}

export async function postIncidentUpdate(incidentId: string, text: string, status: string | null, isPublic: boolean, userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident) return;
  await addEvent(incidentId, 'update', { text, status }, { userId, public: isPublic });
  await announceIncident(incident, 'incident.update', { update: text.slice(0, 1500), by: await userName(userId) }).catch(() => undefined);
}

export async function pageManually(incidentId: string, targets: EscalationTarget[], userId: string): Promise<void> {
  const incident = await prisma.incident.findUnique({ where: { id: incidentId } });
  if (!incident || incident.status === 'RESOLVED' || !targets.length) return;
  const by = await userName(userId);
  const results = await pageTargets(incident, targets, (target, name) => ({ paged: `msg:incident.paged.manual.${target.type}`, pagedName: name, pagedBy: by }));
  await addEvent(incidentId, 'escalation.paged', { manual: true, targets: results }, { userId });
}
