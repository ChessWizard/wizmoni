import type { Severity } from '@prisma/client';
import { allows, permits } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { onCallAt, scheduleViewOf, shiftsBetween } from '@/core/incidents/oncall';
import { silenceMatchersSchema } from '@/core/incidents/silence';
import type { ClaimedUser } from '@/services/auth/claims';
import { projectAccesses } from '@/services/auth/claims';
import { prisma } from '@/services/db/client';

export interface OnCallProject {
  id: string;
  slug: string;
  name: string;
  may: { incidents: boolean; findings: boolean; silences: boolean };
}

export interface OnCallShift {
  scheduleId: string;
  scheduleName: string;
  projectId: string;
  userId: string;
  name: string;
  until: number;
  override: boolean;
  me: boolean;
}

export interface OnCallIncident {
  id: string;
  number: number;
  projectId: string;
  title: string | null;
  leadRuleKey: string | null;
  leadParams: Record<string, string | number>;
  severity: Severity;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'MONITORING';
  startedAt: number;
  acknowledgedAt: number | null;
  owner: string | null;
  mine: boolean;
  findings: number;
  silencedUntil: number | null;
}

export interface OnCallAlert {
  id: string;
  projectId: string;
  ruleKey: string;
  params: Record<string, string | number>;
  severity: Severity;
  status: 'OPEN' | 'ACKNOWLEDGED';
  resourceName: string | null;
  since: number;
  incidentNumber: number | null;
  silenced: boolean;
}

export interface OnCallSilence {
  id: string;
  projectId: string;
  reason: string | null;
  endsAt: number;
  incidentNumber: number | null;
  findingRuleKey: string | null;
  resources: number;
  rules: number;
  createdBy: string | null;
}

export interface OnCallPayload {
  at: number;
  me: { id: string; name: string };
  projects: OnCallProject[];
  shifts: OnCallShift[];
  next: { scheduleName: string; projectId: string; from: number; to: number } | null;
  incidents: OnCallIncident[];
  alerts: OnCallAlert[];
  silences: OnCallSilence[];
}

const SEVERITY_RANK: Record<Severity, number> = { CRIT: 0, WARN: 1, INFO: 2 };
const STATUS_RANK: Record<string, number> = { OPEN: 0, ACKNOWLEDGED: 1, MONITORING: 2 };

export async function onCallPayload(user: ClaimedUser & { name: string }, now = Date.now()): Promise<OnCallPayload> {
  const accesses = await projectAccesses(user);
  const ids = [...accesses].flatMap(([id, access]) => (permits(access, 'incidents', 'view') ? [id] : []));
  const empty: OnCallPayload = { at: now, me: { id: user.id, name: user.name }, projects: [], shifts: [], next: null, incidents: [], alerts: [], silences: [] };
  if (!ids.length) return empty;
  const may = (id: string, feature: Feature) => {
    const access = accesses.get(id);
    return Boolean(access && allows(access, feature));
  };
  const at = new Date(now);
  const [projects, schedules, incidents, findings, silences] = await Promise.all([
    prisma.project.findMany({ where: { id: { in: ids } }, select: { id: true, slug: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.onCallSchedule.findMany({ where: { projectId: { in: ids } }, orderBy: { name: 'asc' } }),
    prisma.incident.findMany({
      where: { projectId: { in: ids }, status: { in: ['OPEN', 'ACKNOWLEDGED', 'MONITORING'] } },
      include: { findings: { select: { status: true } } },
      orderBy: { startedAt: 'desc' },
      take: 150,
    }),
    prisma.finding.findMany({
      where: { projectId: { in: ids }, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, severity: { in: ['CRIT', 'WARN'] } },
      include: { resource: { select: { name: true } }, incident: { select: { number: true } } },
      orderBy: { lastSeenAt: 'desc' },
      take: 150,
    }),
    prisma.silence.findMany({ where: { projectId: { in: ids }, startsAt: { lte: at }, endsAt: { gt: at } }, orderBy: { endsAt: 'asc' }, take: 150 }),
  ]);

  const shifts: OnCallShift[] = [];
  let next: OnCallPayload['next'] = null;
  for (const schedule of schedules) {
    const view = scheduleViewOf(schedule);
    if (!view) continue;
    const shift = onCallAt(view, now);
    if (shift.userId) shifts.push({ scheduleId: schedule.id, scheduleName: schedule.name, projectId: schedule.projectId, userId: shift.userId, name: '', until: shift.to, override: shift.override, me: shift.userId === user.id });
    const mine = shiftsBetween(view, now, now + 14 * 86_400_000, 60).find((item) => item.userId === user.id && item.from > now);
    if (mine && (!next || mine.from < next.from)) next = { scheduleName: schedule.name, projectId: schedule.projectId, from: mine.from, to: mine.to };
  }

  const leadIds = incidents.map((row) => row.leadFindingId).filter((id): id is string => Boolean(id));
  const userIds = [...new Set([...shifts.map((shift) => shift.userId), ...incidents.map((row) => row.ownerId), ...silences.map((row) => row.createdById)].filter((id): id is string => Boolean(id)))];
  const [leads, users] = await Promise.all([
    leadIds.length ? prisma.finding.findMany({ where: { id: { in: leadIds } }, select: { id: true, ruleKey: true, params: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const leadOf = new Map(leads.map((row) => [row.id, row]));
  const nameOf = new Map(users.map((row) => [row.id, row.name]));
  for (const shift of shifts) shift.name = nameOf.get(shift.userId) ?? '—';

  const parsedSilences = silences.map((row) => ({ row, matchers: silenceMatchersSchema.safeParse(row.matchers) }));
  const silencedIncident = new Map<string, number>();
  const silencedFinding = new Set<string>();
  for (const { row, matchers } of parsedSilences) {
    if (!matchers.success) continue;
    if (matchers.data.incidentId) silencedIncident.set(matchers.data.incidentId, Math.max(silencedIncident.get(matchers.data.incidentId) ?? 0, row.endsAt.getTime()));
    if (matchers.data.findingId) silencedFinding.add(matchers.data.findingId);
  }
  const incidentNumber = new Map(incidents.map((row) => [row.id, row.number]));
  const findingIds = parsedSilences.map(({ matchers }) => (matchers.success ? matchers.data.findingId : undefined)).filter((id): id is string => Boolean(id));
  const silencedFindings = findingIds.length ? await prisma.finding.findMany({ where: { id: { in: findingIds } }, select: { id: true, ruleKey: true } }) : [];
  const ruleOf = new Map(silencedFindings.map((row) => [row.id, row.ruleKey]));
  const unknownIncidentIds = parsedSilences
    .map(({ matchers }) => (matchers.success ? matchers.data.incidentId : undefined))
    .filter((id): id is string => Boolean(id) && !incidentNumber.has(id as string));
  if (unknownIncidentIds.length) for (const row of await prisma.incident.findMany({ where: { id: { in: unknownIncidentIds } }, select: { id: true, number: true } })) incidentNumber.set(row.id, row.number);

  return {
    at: now,
    me: { id: user.id, name: user.name },
    projects: projects.map((project) => ({ ...project, may: { incidents: may(project.id, 'incidents.act'), findings: may(project.id, 'insights.act'), silences: may(project.id, 'incidents.silences.manage') } })),
    shifts: shifts.sort((a, b) => Number(b.me) - Number(a.me) || a.scheduleName.localeCompare(b.scheduleName)),
    next,
    incidents: incidents
      .map((row) => {
        const lead = row.leadFindingId ? leadOf.get(row.leadFindingId) : undefined;
        return {
          id: row.id,
          number: row.number,
          projectId: row.projectId,
          title: row.title,
          leadRuleKey: lead?.ruleKey ?? null,
          leadParams: (lead?.params ?? {}) as Record<string, string | number>,
          severity: row.severity,
          status: row.status as OnCallIncident['status'],
          startedAt: row.startedAt.getTime(),
          acknowledgedAt: row.acknowledgedAt?.getTime() ?? null,
          owner: row.ownerId ? (nameOf.get(row.ownerId) ?? null) : null,
          mine: row.ownerId === user.id,
          findings: row.findings.filter((finding) => finding.status !== 'RESOLVED').length,
          silencedUntil: silencedIncident.get(row.id) ?? null,
        };
      })
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || b.startedAt - a.startedAt),
    alerts: findings
      .map((row) => ({
        id: row.id,
        projectId: row.projectId,
        ruleKey: row.ruleKey,
        params: (row.params ?? {}) as Record<string, string | number>,
        severity: row.severity,
        status: row.status as OnCallAlert['status'],
        resourceName: row.resource?.name ?? null,
        since: row.firstSeenAt.getTime(),
        incidentNumber: row.incident?.number ?? null,
        silenced: Boolean(row.suppressedBy) || silencedFinding.has(row.id),
      }))
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || Number(a.status === 'ACKNOWLEDGED') - Number(b.status === 'ACKNOWLEDGED') || b.since - a.since),
    silences: parsedSilences.map(({ row, matchers }) => ({
      id: row.id,
      projectId: row.projectId,
      reason: row.reason,
      endsAt: row.endsAt.getTime(),
      incidentNumber: matchers.success && matchers.data.incidentId ? (incidentNumber.get(matchers.data.incidentId) ?? null) : null,
      findingRuleKey: matchers.success && matchers.data.findingId ? (ruleOf.get(matchers.data.findingId) ?? null) : null,
      resources: matchers.success ? matchers.data.resourceIds.length : 0,
      rules: matchers.success ? matchers.data.ruleKeys.length : 0,
      createdBy: row.createdById ? (nameOf.get(row.createdById) ?? null) : null,
    })),
  };
}
