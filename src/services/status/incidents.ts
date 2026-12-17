import type { IncidentStatus } from '@prisma/client';
import type { PublicSeverity, ReportIncidentInput, Shown, StatusComponent, StatusDisplayInput, StatusImpact, UpdateStatus } from '@/core/status/model';
import type { ImpactFinding } from '@/core/status/impact';
import { findingsImpact, followsFindings } from '@/core/status/impact';
import { DAY_MS, componentSources, readAuto, readComponents, readImpact, severityOfImpact, shownOnPage } from '@/core/status/model';
import { prisma } from '@/services/db/client';
import { addEvent } from '@/services/incidents/events';
import { declareIncident, postIncidentUpdate, resolveIncidentManually } from '@/services/incidents/manager';
import { forgetStatus } from './page';

export class StatusIncidentError extends Error {}

export interface BoardUpdate {
  at: number;
  status: string | null;
  text: string;
}

export interface BoardIncident {
  id: string;
  number: number;
  title: string | null;
  publicTitle: string | null;
  severity: PublicSeverity;
  status: IncidentStatus;
  origin: string;
  shown: Shown;
  impact: StatusImpact | null;
  components: string[];
  matched: string[];
  startedAt: number;
  resolvedAt: number | null;
  lastUpdate: BoardUpdate | null;
}

export interface StatusBoard {
  exists: boolean;
  active: BoardIncident[];
  resolved: BoardIncident[];
}

const ACTIVE_LIMIT = 50;
const RESOLVED_LIMIT = 20;

function stringIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

async function resourceSets(projectId: string, components: StatusComponent[]): Promise<Map<string, Set<string>>> {
  const [checks, slos, resources] = await Promise.all([
    prisma.syntheticCheck.findMany({ where: { projectId }, select: { id: true, resourceId: true } }),
    prisma.slo.findMany({ where: { projectId }, select: { id: true, resourceId: true } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, clusterId: true } }),
  ]);
  const members = new Map<string, string[]>();
  for (const resource of resources) if (resource.clusterId) members.set(resource.clusterId, [...(members.get(resource.clusterId) ?? []), resource.id]);
  const owner = new Map<string, string | null>([...checks.map((check) => [`check:${check.id}`, check.resourceId] as const), ...slos.map((slo) => [`slo:${slo.id}`, slo.resourceId] as const)]);
  const out = new Map<string, Set<string>>();
  for (const component of components) {
    const roots = componentSources(component).map((source) => (source.type === 'resource' ? source.id : (owner.get(`${source.type}:${source.id}`) ?? null)));
    out.set(component.id, new Set(roots.flatMap((root) => (root ? [root, ...(members.get(root) ?? [])] : []))));
  }
  return out;
}

async function pageOf(projectId: string) {
  return prisma.statusPage.findUnique({ where: { projectId } });
}

export async function statusBoard(projectId: string, now = Date.now()): Promise<StatusBoard> {
  const page = await pageOf(projectId);
  const components = readComponents(page?.components);
  const auto = readAuto(page?.autoIncidents);
  const since = new Date(now - (page?.historyDays ?? 14) * DAY_MS);
  const [sets, active, resolved] = await Promise.all([
    resourceSets(projectId, components),
    prisma.incident.findMany({ where: { projectId, status: { not: 'RESOLVED' } }, orderBy: { startedAt: 'desc' }, take: ACTIVE_LIMIT }),
    prisma.incident.findMany({ where: { projectId, status: 'RESOLVED', resolvedAt: { gte: since } }, orderBy: { resolvedAt: 'desc' }, take: 200 }),
  ]);
  const ids = [...active, ...resolved].map((incident) => incident.id);
  const updates = ids.length ? await prisma.incidentEvent.findMany({ where: { incidentId: { in: ids }, kind: 'update', public: true }, orderBy: { at: 'desc' }, take: 1000 }) : [];
  const findingRows = ids.length ? await prisma.finding.findMany({ where: { incidentId: { in: ids } }, select: { incidentId: true, resourceId: true, severity: true, status: true, ruleKey: true } }) : [];
  const findingsOf = new Map<string, ImpactFinding[]>();
  for (const row of findingRows) if (row.incidentId) findingsOf.set(row.incidentId, [...(findingsOf.get(row.incidentId) ?? []), row]);
  const byFindings = (incident: { id: string; public: boolean; origin: string; statusImpact: unknown; statusComponents: unknown }) => followsFindings(incident) && (findingsOf.get(incident.id)?.length ?? 0) > 0;
  const lastOf = new Map<string, BoardUpdate>();
  for (const event of updates) {
    if (lastOf.has(event.incidentId)) continue;
    const detail = (event.detail ?? {}) as { text?: unknown; status?: unknown };
    lastOf.set(event.incidentId, { at: event.at.getTime(), status: typeof detail.status === 'string' ? detail.status : null, text: typeof detail.text === 'string' ? detail.text : '' });
  }
  const known = new Set(components.map((component) => component.id));
  const view = (incident: (typeof active)[number]): BoardIncident => {
    const resourceIds = [...stringIds(incident.resourceIds), ...(incident.rootResourceId ? [incident.rootResourceId] : [])];
    const matched = components
      .filter((component) =>
        byFindings(incident)
          ? findingsImpact(findingsOf.get(incident.id) ?? [], sets.get(component.id) ?? new Set<string>(), incident.status !== 'RESOLVED') !== null
          : resourceIds.some((id) => sets.get(component.id)?.has(id)),
      )
      .map((component) => component.id);
    const chosen = stringIds(incident.statusComponents).filter((id) => known.has(id));
    const shown = page ? shownOnPage({ public: incident.public, hidden: incident.statusHidden, origin: incident.origin, severity: incident.severity as PublicSeverity, touches: matched.length > 0 || chosen.length > 0 }, auto) : 'off';
    return {
      id: incident.id,
      number: incident.number,
      title: incident.title,
      publicTitle: incident.publicTitle,
      severity: incident.severity as PublicSeverity,
      status: incident.status,
      origin: incident.origin,
      shown,
      impact: readImpact(incident.statusImpact),
      components: chosen,
      matched,
      startedAt: incident.startedAt.getTime(),
      resolvedAt: incident.resolvedAt?.getTime() ?? null,
      lastUpdate: lastOf.get(incident.id) ?? null,
    };
  };
  return {
    exists: Boolean(page),
    active: active.map(view),
    resolved: resolved
      .map(view)
      .filter((incident) => incident.shown === 'public' || incident.shown === 'auto')
      .slice(0, RESOLVED_LIMIT),
  };
}

async function incidentIn(projectId: string, incidentId: string) {
  const incident = await prisma.incident.findFirst({ where: { id: incidentId, projectId } });
  if (!incident) throw new StatusIncidentError('statusPage.error.incidentMissing');
  return incident;
}

async function forgetPage(projectId: string): Promise<void> {
  const page = await pageOf(projectId);
  if (page) forgetStatus(page.slug);
}

export async function reportStatusIncident(projectId: string, input: ReportIncidentInput, userId: string): Promise<{ id: string; number: number }> {
  const page = await pageOf(projectId);
  if (!page) throw new StatusIncidentError('statusPage.error.noPage');
  const components = readComponents(page.components);
  const chosen = input.components.filter((id) => components.some((component) => component.id === id));
  const sets = await resourceSets(projectId, components);
  const resourceIds = [...new Set(chosen.flatMap((id) => [...(sets.get(id) ?? [])]))];
  const policy = input.page ? await prisma.escalationPolicy.findFirst({ where: { projectId, isDefault: true }, select: { id: true } }) : null;
  const incident = await declareIncident({ projectId, title: input.title, severity: severityOfImpact(input.impact), summary: input.message || null, resourceIds, userId, policyId: policy?.id ?? null });
  await prisma.incident.update({ where: { id: incident.id }, data: { public: true, publicTitle: input.title, statusImpact: input.impact, statusComponents: chosen, statusHidden: false } });
  await addEvent(incident.id, 'visibility', { public: true, publicTitle: input.title, impact: input.impact, components: chosen }, { userId });
  if (input.message) await addEvent(incident.id, 'update', { text: input.message, status: input.status }, { userId, public: true });
  forgetStatus(page.slug);
  return { id: incident.id, number: incident.number };
}

export async function postStatusUpdate(projectId: string, incidentId: string, input: { text: string; status: UpdateStatus | null }, userId: string): Promise<void> {
  const incident = await incidentIn(projectId, incidentId);
  if (incident.status === 'RESOLVED') throw new StatusIncidentError('statusPage.error.incidentResolved');
  await postIncidentUpdate(incidentId, input.text, input.status, true, userId);
  await forgetPage(projectId);
}

export async function resolveStatusIncident(projectId: string, incidentId: string, text: string, userId: string): Promise<void> {
  const incident = await incidentIn(projectId, incidentId);
  if (incident.status === 'RESOLVED') throw new StatusIncidentError('statusPage.error.incidentResolved');
  if (text) await addEvent(incidentId, 'update', { text, status: 'resolved' }, { userId, public: true });
  await resolveIncidentManually(incidentId, userId, null);
  await forgetPage(projectId);
}

export async function setStatusDisplay(projectId: string, incidentId: string, input: StatusDisplayInput, userId: string): Promise<void> {
  await incidentIn(projectId, incidentId);
  const page = await pageOf(projectId);
  const known = new Set(readComponents(page?.components).map((component) => component.id));
  const components = input.components.filter((id) => known.has(id));
  const publicTitle = input.publicTitle || null;
  await prisma.incident.update({ where: { id: incidentId }, data: { public: input.shown, statusHidden: !input.shown, publicTitle, statusImpact: input.impact, statusComponents: components } });
  await addEvent(incidentId, 'visibility', { public: input.shown, publicTitle, impact: input.impact, components }, { userId });
  if (page) forgetStatus(page.slug);
}
