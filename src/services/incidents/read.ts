import type { Incident, IncidentStatus, Prisma, Severity } from '@prisma/client';
import { escalationPlan, readSteps as readPolicySteps } from '@/core/incidents/escalation';
import type { EscalationStep } from '@/core/incidents/escalation';
import { affectedBy } from '@/core/incidents/grouping';
import type { Shift } from '@/core/incidents/oncall';
import { onCallAt, scheduleViewOf, shiftsBetween } from '@/core/incidents/oncall';
import type { Rotation, ScheduleOverride } from '@/core/incidents/oncall';
import type { RunbookMatch, RunbookStep, RunbookSubject } from '@/core/incidents/runbooks';
import { matchingRunbooks, readMatch, readSteps, stepProgress } from '@/core/incidents/runbooks';
import type { MaintenanceSchedule, SilenceMatchers, Span } from '@/core/incidents/silence';
import { nextMaintenance, readSchedule, silenceMatchersSchema } from '@/core/incidents/silence';
import { ruleByKey } from '@/core/rules/catalog';
import { DAY_MS } from '@/core/time/zone';
import type { DeployView } from '@/core/deploys/model';
import { suspects } from '@/core/deploys/model';
import { prisma } from '@/services/db/client';
import { incidentChanges } from '@/services/deploys/record';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';
import { projectGraph } from './graph';
import { incidentSilence } from './suppress';

export type IncidentFilter = 'active' | 'resolved' | 'archived' | 'all';

export interface IncidentItem {
  id: string;
  number: number;
  title: string | null;
  leadRuleKey: string | null;
  leadParams: Record<string, string | number>;
  severity: Severity;
  status: IncidentStatus;
  origin: string;
  rootName: string | null;
  findings: number;
  activeFindings: number;
  owner: string | null;
  startedAt: number;
  acknowledgedAt: number | null;
  resolvedAt: number | null;
  postmortemStatus: string | null;
  public: boolean;
  archivedAt: number | null;
  archivedUntil: number | null;
}

const LIST_INCLUDE = { findings: { select: { id: true, status: true, ruleKey: true, params: true } } } satisfies Prisma.IncidentInclude;
type ListRow = Prisma.IncidentGetPayload<{ include: typeof LIST_INCLUDE }>;

async function itemsOf(rows: ListRow[]): Promise<IncidentItem[]> {
  const resourceIds = [...new Set(rows.map((row) => row.rootResourceId).filter((id): id is string => Boolean(id)))];
  const ownerIds = [...new Set(rows.map((row) => row.ownerId).filter((id): id is string => Boolean(id)))];
  const [resources, owners] = await Promise.all([
    resourceIds.length ? prisma.resource.findMany({ where: { id: { in: resourceIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    ownerIds.length ? prisma.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const resourceName = new Map(resources.map((row) => [row.id, row.name]));
  const ownerName = new Map(owners.map((row) => [row.id, row.name]));
  return rows.map((row) => itemOf(row, resourceName, ownerName));
}

function itemOf(row: ListRow, resourceName: Map<string, string>, ownerName: Map<string, string>): IncidentItem {
  const lead = row.findings.find((finding) => finding.id === row.leadFindingId) ?? row.findings[0] ?? null;
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    leadRuleKey: lead?.ruleKey ?? null,
    leadParams: (lead?.params ?? {}) as Record<string, string | number>,
    severity: row.severity,
    status: row.status,
    origin: row.origin,
    rootName: row.rootResourceId ? (resourceName.get(row.rootResourceId) ?? null) : null,
    findings: row.findings.length,
    activeFindings: row.findings.filter((finding) => finding.status === 'OPEN' || finding.status === 'ACKNOWLEDGED').length,
    owner: row.ownerId ? (ownerName.get(row.ownerId) ?? null) : null,
    startedAt: row.startedAt.getTime(),
    acknowledgedAt: row.acknowledgedAt?.getTime() ?? null,
    resolvedAt: row.resolvedAt?.getTime() ?? null,
    postmortemStatus: row.postmortemStatus,
    public: row.public,
    archivedAt: row.archivedAt?.getTime() ?? null,
    archivedUntil: row.archivedUntil?.getTime() ?? null,
  };
}

function statusWhere(filter: IncidentFilter): Prisma.IncidentWhereInput {
  if (filter === 'active') return { status: { in: ['OPEN', 'ACKNOWLEDGED', 'MONITORING'] }, archivedAt: null };
  if (filter === 'resolved') return { status: 'RESOLVED' };
  if (filter === 'archived') return { archivedAt: { not: null } };
  return {};
}

export async function incidentsPage(projectId: string, filter: IncidentFilter, cursor: string | null, size?: number): Promise<Page<IncidentItem>> {
  const take = pageSize(size);
  const after = decodeCursor(cursor, ['number']);
  const rows = await prisma.incident.findMany({
    where: { projectId, ...statusWhere(filter), ...(after ? { number: { lt: after[0] as number } } : {}) },
    orderBy: { number: 'desc' },
    take: take + 1,
    include: LIST_INCLUDE,
  });
  const items = await itemsOf(rows.slice(0, take));
  const byId = new Map(items.map((item) => [item.id, item]));
  return pageOf(rows, take, (row) => [row.number], (row) => byId.get(row.id) as IncidentItem);
}

export async function incidentsBetween(projectId: string, window: { from: number; to: number }, limit: number): Promise<{ items: IncidentItem[]; started: number; resolved: number }> {
  const from = new Date(window.from);
  const to = new Date(window.to);
  const [rows, started, resolved] = await Promise.all([
    prisma.incident.findMany({
      where: { projectId, startedAt: { lt: to }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: from } }] },
      orderBy: [{ startedAt: 'desc' }, { number: 'desc' }],
      take: limit,
      include: LIST_INCLUDE,
    }),
    prisma.incident.count({ where: { projectId, startedAt: { gte: from, lt: to } } }),
    prisma.incident.count({ where: { projectId, resolvedAt: { gte: from, lt: to } } }),
  ]);
  return { items: await itemsOf(rows), started, resolved };
}

export interface IncidentCounts {
  open: number;
  acknowledged: number;
  monitoring: number;
  archived: number;
  resolved30d: number;
  mttaMin: number | null;
  mttrMin: number | null;
}

export async function incidentCounts(projectId: string): Promise<IncidentCounts> {
  const since = new Date(Date.now() - 30 * DAY_MS);
  const [grouped, recent, archived] = await Promise.all([
    prisma.incident.groupBy({ by: ['status'], where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED', 'MONITORING'] }, archivedAt: null }, _count: { _all: true } }),
    prisma.incident.findMany({ where: { projectId, startedAt: { gte: since } }, select: { startedAt: true, acknowledgedAt: true, resolvedAt: true, status: true } }),
    prisma.incident.count({ where: { projectId, archivedAt: { not: null } } }),
  ]);
  const count = (status: IncidentStatus) => grouped.find((row) => row.status === status)?._count._all ?? 0;
  const acked = recent.filter((row) => row.acknowledgedAt).map((row) => ((row.acknowledgedAt as Date).getTime() - row.startedAt.getTime()) / 60_000);
  const resolved = recent.filter((row) => row.resolvedAt).map((row) => ((row.resolvedAt as Date).getTime() - row.startedAt.getTime()) / 60_000);
  const mean = (values: number[]) => (values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : null);
  return { open: count('OPEN'), acknowledged: count('ACKNOWLEDGED'), monitoring: count('MONITORING'), archived, resolved30d: resolved.length, mttaMin: mean(acked), mttrMin: mean(resolved) };
}

export async function activeIncidentSummary(projectId: string): Promise<{ open: number; acknowledged: number }> {
  const grouped = await prisma.incident.groupBy({ by: ['status'], where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, archivedAt: null }, _count: { _all: true } });
  const count = (status: IncidentStatus) => grouped.find((row) => row.status === status)?._count._all ?? 0;
  return { open: count('OPEN'), acknowledged: count('ACKNOWLEDGED') };
}

export interface IncidentFindingView {
  id: string;
  ruleKey: string;
  subject: string;
  severity: Severity;
  status: string;
  source: string;
  resourceId: string | null;
  resourceName: string | null;
  resourceKind: string | null;
  params: Record<string, string | number>;
  firstSeenAt: number;
  lastSeenAt: number;
  resolvedAt: number | null;
  suppressedBy: string | null;
  fixes: number;
}

export interface IncidentEventView {
  id: string;
  kind: string;
  at: number;
  by: string | null;
  detail: Record<string, unknown>;
  public: boolean;
}

export interface RunbookView {
  id: string;
  name: string;
  description: string | null;
  steps: (RunbookStep & { done: boolean; doneAt: number | null; doneBy: string | null })[];
}

export interface IncidentDetail extends IncidentItem {
  summary: string | null;
  severityLocked: boolean;
  ownerId: string | null;
  publicTitle: string | null;
  rootResourceId: string | null;
  escalation: { policyId: string; policyName: string; nextAt: number | null; plan: { step: number; round: number; at: number; targets: EscalationStep['targets'] }[]; exhausted: boolean } | null;
  escalationChoice: 'default' | 'policy' | 'off';
  silence: { id: string; endsAt: number } | null;
  resources: { id: string; name: string; kind: string; root: boolean; member: boolean; downstream: boolean }[];
  members: IncidentFindingView[];
  events: IncidentEventView[];
  runbooks: RunbookView[];
  postmortem: { markdown: string | null; status: string | null; analysisId: string | null; analysisStatus: string | null; analysisError: string | null };
  monitoringAt: number | null;
  autoResolveAt: number | null;
  changes: (DeployView & { suspect: boolean; minutesBefore: number })[];
}

export async function incidentByNumber(projectId: string, number: number): Promise<Incident | null> {
  if (!Number.isInteger(number) || number < 1) return null;
  return prisma.incident.findUnique({ where: { projectId_number: { projectId, number } } });
}

export async function incidentDetail(projectId: string, number: number): Promise<IncidentDetail | null> {
  const row = await prisma.incident.findFirst({ where: { projectId, number }, include: LIST_INCLUDE });
  if (!row) return null;
  const [item] = await itemsOf([row]);
  const [findings, events, graph, resources, runbookRows, policy, silence, analysis] = await Promise.all([
    prisma.finding.findMany({ where: { incidentId: row.id }, orderBy: [{ firstSeenAt: 'asc' }], include: { resource: { select: { name: true, kind: true } } } }),
    prisma.incidentEvent.findMany({ where: { incidentId: row.id }, orderBy: { at: 'asc' }, take: 1000 }),
    projectGraph(projectId),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true } }),
    prisma.runbook.findMany({ where: { projectId }, orderBy: { name: 'asc' } }),
    row.escalationPolicyId ? prisma.escalationPolicy.findUnique({ where: { id: row.escalationPolicyId } }) : Promise.resolve(null),
    incidentSilence(projectId, row.id),
    row.postmortemAnalysisId ? prisma.analysis.findUnique({ where: { id: row.postmortemAnalysisId }, select: { status: true, error: true } }) : Promise.resolve(null),
  ]);
  const userIds = [...new Set(events.map((event) => event.userId).filter((id): id is string => Boolean(id)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const userName = new Map(users.map((user) => [user.id, user.name]));
  const resourceById = new Map(resources.map((resource) => [resource.id, resource]));
  const memberIds = new Set([...findings.map((finding) => finding.resourceId).filter((id): id is string => Boolean(id)), ...(Array.isArray(row.resourceIds) ? (row.resourceIds as string[]) : [])]);
  const downstream = new Set(row.rootResourceId ? affectedBy(row.rootResourceId, graph) : []);
  const shown = new Set([...memberIds, ...(row.rootResourceId ? [row.rootResourceId] : []), ...downstream]);
  const deploys = await incidentChanges(row, [...shown]).catch(() => []);
  const suspectIds = new Set(suspects(deploys, row.startedAt.getTime()).map((item) => item.deploy.id));
  const changes = deploys.map((deploy) => ({ ...deploy, suspect: suspectIds.has(deploy.id), minutesBefore: Math.round((row.startedAt.getTime() - deploy.at) / 60_000) }));
  const subjects: RunbookSubject[] = findings.map((finding) => ({ ruleKey: finding.ruleKey, resourceId: finding.resourceId, kind: finding.resource?.kind ?? null, severity: finding.severity }));
  const matched = matchingRunbooks(
    runbookRows.map((runbook) => ({ ...runbook, match: readMatch(runbook.match), parsedSteps: readSteps(runbook.steps) })),
    subjects,
  );
  const progress = stepProgress(events.map((event) => ({ kind: event.kind, detail: event.detail, at: event.at.getTime(), userId: event.userId })));
  let escalation: IncidentDetail['escalation'] = null;
  if (policy) {
    const steps = readPolicySteps(policy.steps);
    const plan = row.status === 'OPEN' && row.nextEscalationAt ? escalationPlanFrom(steps, policy.repeat, row.escalationStep, row.escalationRound, row.nextEscalationAt.getTime()) : [];
    escalation = { policyId: policy.id, policyName: policy.name, nextAt: row.nextEscalationAt?.getTime() ?? null, plan, exhausted: row.escalationStep >= steps.length };
  }
  return {
    ...item,
    changes,
    summary: row.summary,
    severityLocked: row.severityLocked,
    ownerId: row.ownerId,
    publicTitle: row.publicTitle,
    rootResourceId: row.rootResourceId,
    escalation,
    escalationChoice: row.escalationChoice === 'off' || row.escalationChoice === 'policy' ? row.escalationChoice : 'default',
    silence,
    resources: [...shown].flatMap((id) => {
      const resource = resourceById.get(id);
      return resource ? [{ id, name: resource.name, kind: resource.kind, root: id === row.rootResourceId, member: memberIds.has(id), downstream: downstream.has(id) && !memberIds.has(id) }] : [];
    }),
    members: findings.map((finding) => ({
      id: finding.id,
      ruleKey: finding.ruleKey,
      subject: finding.subject,
      severity: finding.severity,
      status: finding.status,
      source: finding.source,
      resourceId: finding.resourceId,
      resourceName: finding.resource?.name ?? null,
      resourceKind: finding.resource?.kind ?? null,
      params: finding.params as Record<string, string | number>,
      firstSeenAt: finding.firstSeenAt.getTime(),
      lastSeenAt: finding.lastSeenAt.getTime(),
      resolvedAt: finding.resolvedAt?.getTime() ?? null,
      suppressedBy: finding.suppressedBy,
      fixes: ruleByKey(finding.ruleKey)?.fixes ?? 0,
    })),
    events: events.map((event) => ({ id: event.id, kind: event.kind, at: event.at.getTime(), by: event.userId ? (userName.get(event.userId) ?? null) : null, detail: (event.detail ?? {}) as Record<string, unknown>, public: event.public })),
    runbooks: matched.map((runbook) => ({
      id: runbook.id,
      name: runbook.name,
      description: runbook.description,
      steps: runbook.parsedSteps.map((step) => {
        const state = progress.get(`${runbook.id}:${step.id}`);
        return { ...step, done: Boolean(state?.done), doneAt: state?.done ? state.at : null, doneBy: state?.done && state.userId ? (userName.get(state.userId) ?? null) : null };
      }),
    })),
    postmortem: { markdown: row.postmortem, status: row.postmortemStatus, analysisId: row.postmortemAnalysisId, analysisStatus: analysis?.status ?? null, analysisError: analysis?.error ?? null },
    monitoringAt: row.monitoringAt?.getTime() ?? null,
    autoResolveAt: row.autoResolveAt?.getTime() ?? null,
  };
}

function escalationPlanFrom(steps: EscalationStep[], repeat: number, step: number, round: number, nextAt: number): { step: number; round: number; at: number; targets: EscalationStep['targets'] }[] {
  const out: { step: number; round: number; at: number; targets: EscalationStep['targets'] }[] = [];
  let state = { step, round, nextAt: nextAt as number | null };
  while (state.nextAt !== null && state.step < steps.length && out.length < 30) {
    out.push({ step: state.step, round: state.round, at: state.nextAt, targets: steps[state.step].targets });
    const nextStep = state.step + 1;
    if (nextStep < steps.length) state = { step: nextStep, round: state.round, nextAt: state.nextAt + steps[nextStep].delayMin * 60_000 };
    else if (state.round < repeat) state = { step: 0, round: state.round + 1, nextAt: state.nextAt + Math.max(steps[0].delayMin, 5) * 60_000 };
    else state = { step: steps.length, round: state.round, nextAt: null };
  }
  return out;
}

export interface RunbookRow {
  id: string;
  name: string;
  description: string | null;
  match: RunbookMatch;
  steps: RunbookStep[];
  updatedAt: number;
}

export async function runbookRows(projectId: string): Promise<RunbookRow[]> {
  const rows = await prisma.runbook.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  return rows.map((row) => ({ id: row.id, name: row.name, description: row.description, match: readMatch(row.match), steps: readSteps(row.steps), updatedAt: row.updatedAt.getTime() }));
}

export async function runbooksForFinding(projectId: string, subject: RunbookSubject): Promise<RunbookRow[]> {
  const rows = await runbookRows(projectId);
  return matchingRunbooks(rows, [subject]);
}

export interface SilenceRow {
  id: string;
  reason: string | null;
  matchers: SilenceMatchers;
  startsAt: number;
  endsAt: number;
  createdBy: string | null;
  state: 'active' | 'scheduled' | 'expired';
}

export async function silenceRows(projectId: string): Promise<SilenceRow[]> {
  const now = Date.now();
  const rows = await prisma.silence.findMany({ where: { projectId, endsAt: { gte: new Date(now - 7 * DAY_MS) } }, orderBy: [{ endsAt: 'desc' }], take: 200 });
  const userIds = [...new Set(rows.map((row) => row.createdById).filter((id): id is string => Boolean(id)))];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const userName = new Map(users.map((user) => [user.id, user.name]));
  return rows.map((row) => {
    const matchers = silenceMatchersSchema.safeParse(row.matchers);
    return {
      id: row.id,
      reason: row.reason,
      matchers: matchers.success ? matchers.data : silenceMatchersSchema.parse({}),
      startsAt: row.startsAt.getTime(),
      endsAt: row.endsAt.getTime(),
      createdBy: row.createdById ? (userName.get(row.createdById) ?? null) : null,
      state: row.endsAt.getTime() <= now ? 'expired' : row.startsAt.getTime() > now ? 'scheduled' : 'active',
    };
  });
}

export interface MaintenanceRow {
  id: string;
  name: string;
  description: string | null;
  resourceIds: string[];
  schedule: MaintenanceSchedule | null;
  announceAfter: boolean;
  public: boolean;
  enabled: boolean;
  current: Span | null;
  next: Span | null;
}

export async function maintenanceRows(projectId: string): Promise<MaintenanceRow[]> {
  const now = Date.now();
  const rows = await prisma.maintenanceWindow.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  return rows.map((row) => {
    const schedule = readSchedule(row.schedule);
    const upcoming = schedule ? nextMaintenance(schedule, now) : null;
    const current = upcoming && upcoming.from <= now ? upcoming : null;
    const next = current && schedule ? nextMaintenance(schedule, current.to) : upcoming;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      resourceIds: Array.isArray(row.resourceIds) ? (row.resourceIds as string[]) : [],
      schedule,
      announceAfter: row.announceAfter,
      public: row.public,
      enabled: row.enabled,
      current: row.enabled ? current : null,
      next,
    };
  });
}

export interface ScheduleRow {
  id: string;
  name: string;
  timeZone: string;
  rotation: Rotation | null;
  overrides: ScheduleOverride[];
  now: Shift | null;
  upcoming: Shift[];
}

export async function scheduleRows(projectId: string): Promise<ScheduleRow[]> {
  const now = Date.now();
  const rows = await prisma.onCallSchedule.findMany({ where: { projectId }, orderBy: { name: 'asc' } });
  return rows.map((row) => {
    const view = scheduleViewOf(row);
    return {
      id: row.id,
      name: row.name,
      timeZone: row.timeZone,
      rotation: view?.rotation ?? null,
      overrides: view?.overrides.filter((item) => item.to > now - 7 * DAY_MS) ?? [],
      now: view ? onCallAt(view, now) : null,
      upcoming: view ? shiftsBetween(view, now, now + 28 * DAY_MS, 40) : [],
    };
  });
}

export interface PolicyRow {
  id: string;
  name: string;
  minSeverity: Severity;
  steps: EscalationStep[];
  repeat: number;
  isDefault: boolean;
  preview: { step: number; round: number; at: number }[];
}

export async function policyRows(projectId: string): Promise<PolicyRow[]> {
  const rows = await prisma.escalationPolicy.findMany({ where: { projectId }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }] });
  return rows.map((row) => {
    const steps = readPolicySteps(row.steps);
    return { id: row.id, name: row.name, minSeverity: row.minSeverity, steps, repeat: row.repeat, isDefault: row.isDefault, preview: escalationPlan(steps, row.repeat, 0) };
  });
}

export interface IncidentDirectory {
  users: { id: string; name: string; email: string }[];
  resources: { id: string; name: string; kind: string }[];
  channels: { id: string; name: string; kind: string; enabled: boolean }[];
  schedules: { id: string; name: string }[];
  policies: { id: string; name: string; isDefault: boolean }[];
  flows: { id: string; name: string }[];
}

export async function incidentDirectory(projectId: string): Promise<IncidentDirectory> {
  const [users, resources, channels, schedules, policies, flows] = await Promise.all([
    prisma.user.findMany({ where: { disabled: false }, orderBy: { name: 'asc' }, select: { id: true, name: true, email: true } }),
    prisma.resource.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true } }),
    prisma.notificationChannel.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, enabled: true } }),
    prisma.onCallSchedule.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    prisma.escalationPolicy.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true, isDefault: true } }),
    prisma.flow.findMany({ where: { projectId }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);
  return { users, resources, channels, schedules, policies, flows };
}

export async function mergeTargets(projectId: string, exceptId: string): Promise<IncidentItem[]> {
  const rows = await prisma.incident.findMany({ where: { projectId, id: { not: exceptId }, status: { in: ['OPEN', 'ACKNOWLEDGED', 'MONITORING'] } }, orderBy: { number: 'desc' }, take: 30, include: LIST_INCLUDE });
  return itemsOf(rows);
}
