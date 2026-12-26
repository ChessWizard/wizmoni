import type { SearchHit } from '@/core/search/rank';
import { PER_KIND, SEARCH_LIMIT, incidentNumberOf, matchScore, queryTokens, rankHits } from '@/core/search/rank';
import { viewHref } from '@/core/views/model';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import type { AccessUser } from '@/services/auth/access';
import { projectAccesses } from '@/services/auth/claims';
import type { Access, ClaimOverrides } from '@/core/auth/claims';
import { allows, permits } from '@/core/auth/claims';
import { prisma } from '@/services/db/client';

const TAKE = 60;

function contains(token: string) {
  return { contains: token, mode: 'insensitive' as const };
}

const HIT_DOORS: Partial<Record<SearchHit['kind'], (access: Access) => boolean>> = {
  resource: (access) => permits(access, 'resources', 'view'),
  dashboard: (access) => permits(access, 'dashboards', 'view'),
  view: (access) => allows(access, 'dashboards.views'),
  incident: (access) => permits(access, 'incidents', 'view'),
  runbook: (access) => allows(access, 'incidents.runbooks'),
  finding: (access) => permits(access, 'insights', 'view'),
  slo: (access) => allows(access, 'reliability.slos'),
  check: (access) => allows(access, 'reliability.checks'),
  flow: (access) => permits(access, 'flows', 'view'),
};

export async function searchConsole(user: AccessUser & { claims?: ClaimOverrides | null }, query: string, options: { locale: Locale; currentProjectId?: string | null; limit?: number }): Promise<SearchHit[]> {
  const tokens = queryTokens(query);
  if (!tokens.length) return [];
  const accessOf = await projectAccesses(user);
  const projectIds = [...accessOf.keys()];
  if (!projectIds.length) return [];
  const longest = [...tokens].sort((a, b) => b.length - a.length)[0];
  const inProjects = { projectId: { in: projectIds } };
  const number = incidentNumberOf(query);

  const [projects, resources, dashboards, views, incidents, findings, slos, checks, runbooks, flows] = await Promise.all([
    prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, slug: true, name: true, description: true } }),
    prisma.resource.findMany({ where: { ...inProjects, OR: [{ name: contains(longest) }, { kind: contains(longest) }] }, select: { id: true, name: true, kind: true, projectId: true }, take: TAKE }),
    prisma.dashboard.findMany({ where: { ...inProjects, OR: [{ name: contains(longest) }, { description: contains(longest) }] }, select: { id: true, name: true, description: true, projectId: true }, take: TAKE }),
    prisma.savedView.findMany({ where: { ...inProjects, name: contains(longest), OR: [{ userId: user.id }, { shared: true }] }, select: { id: true, name: true, path: true, search: true, projectId: true, shared: true }, take: TAKE }),
    prisma.incident.findMany({
      where: { ...inProjects, OR: [{ status: { not: 'RESOLVED' } }, { startedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, ...(number !== null ? [{ number }] : [])] },
      select: { id: true, number: true, title: true, status: true, severity: true, projectId: true, leadFindingId: true },
      orderBy: { startedAt: 'desc' },
      take: 200,
    }),
    prisma.finding.findMany({
      where: { ...inProjects, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      select: { id: true, ruleKey: true, params: true, severity: true, projectId: true, resource: { select: { name: true } } },
      orderBy: { lastSeenAt: 'desc' },
      take: 300,
    }),
    prisma.slo.findMany({ where: { ...inProjects, name: contains(longest) }, select: { id: true, name: true, projectId: true }, take: TAKE }),
    prisma.syntheticCheck.findMany({ where: { ...inProjects, name: contains(longest) }, select: { id: true, name: true, kind: true, projectId: true }, take: TAKE }),
    prisma.runbook.findMany({ where: { ...inProjects, name: contains(longest) }, select: { id: true, name: true, projectId: true }, take: TAKE }),
    prisma.flow.findMany({ where: { ...inProjects, name: contains(longest) }, select: { id: true, name: true, projectId: true }, take: TAKE }),
  ]);

  const project = new Map(projects.map((row) => [row.id, row]));
  const slugOf = (id: string) => project.get(id)?.slug ?? '';
  const nameOf = (id: string) => project.get(id)?.name ?? '';
  const leadIds = incidents.map((row) => row.leadFindingId).filter((id): id is string => Boolean(id));
  const leads = leadIds.length ? await prisma.finding.findMany({ where: { id: { in: leadIds } }, select: { id: true, ruleKey: true, params: true } }) : [];
  const leadOf = new Map(leads.map((row) => [row.id, row]));
  const ruleTitle = (ruleKey: string, params: unknown) => translateDynamic(options.locale, `rule.${ruleKey}.title`, (params ?? {}) as Record<string, string | number>, ruleKey);

  const hits: SearchHit[] = [];
  const push = (hit: Omit<SearchHit, 'projectName'>) => hits.push({ ...hit, projectName: nameOf(hit.projectId) });

  for (const row of projects) push({ kind: 'project', id: row.id, title: row.name, detail: row.description, href: `/p/${row.slug}`, projectId: row.id, severity: null, score: matchScore(query, row.name, row.slug, row.description) });
  for (const row of resources) push({ kind: 'resource', id: row.id, title: row.name, detail: row.kind, href: `/p/${slugOf(row.projectId)}/resources/${row.id}`, projectId: row.projectId, severity: null, score: matchScore(query, row.name, row.kind) });
  for (const row of dashboards) push({ kind: 'dashboard', id: row.id, title: row.name, detail: row.description, href: `/p/${slugOf(row.projectId)}/dashboards/${row.id}`, projectId: row.projectId, severity: null, score: matchScore(query, row.name, row.description) });
  for (const row of views) push({ kind: 'view', id: row.id, title: row.name, detail: row.shared ? 'shared' : null, href: viewHref(slugOf(row.projectId), row), projectId: row.projectId, severity: null, score: matchScore(query, row.name, row.path) });
  for (const row of incidents) {
    const lead = row.leadFindingId ? leadOf.get(row.leadFindingId) : undefined;
    const title = row.title ?? (lead ? ruleTitle(lead.ruleKey, lead.params) : '');
    const label = `#${row.number}${title ? ` ${title}` : ''}`;
    const score = number !== null && row.number === number ? 100 : matchScore(query, label);
    push({ kind: 'incident', id: row.id, title: label, detail: row.status, href: `/p/${slugOf(row.projectId)}/incidents/${row.number}`, projectId: row.projectId, severity: row.severity, score });
  }
  for (const row of findings) {
    const title = ruleTitle(row.ruleKey, row.params);
    push({ kind: 'finding', id: row.id, title, detail: row.resource?.name ?? null, href: `/p/${slugOf(row.projectId)}/insights?f=${row.id}`, projectId: row.projectId, severity: row.severity, score: matchScore(query, title, row.resource?.name, row.ruleKey) });
  }
  for (const row of slos) push({ kind: 'slo', id: row.id, title: row.name, detail: null, href: `/p/${slugOf(row.projectId)}/reliability/slo/${row.id}`, projectId: row.projectId, severity: null, score: matchScore(query, row.name) });
  for (const row of checks) push({ kind: 'check', id: row.id, title: row.name, detail: row.kind, href: `/p/${slugOf(row.projectId)}/reliability/check/${row.id}`, projectId: row.projectId, severity: null, score: matchScore(query, row.name) });
  for (const row of runbooks) push({ kind: 'runbook', id: row.id, title: row.name, detail: null, href: `/p/${slugOf(row.projectId)}/incidents?tab=runbooks`, projectId: row.projectId, severity: null, score: matchScore(query, row.name) });
  for (const row of flows) push({ kind: 'flow', id: row.id, title: row.name, detail: null, href: `/p/${slugOf(row.projectId)}/flows/${row.id}`, projectId: row.projectId, severity: null, score: matchScore(query, row.name) });

  const visible = hits.filter((hit) => {
    const door = HIT_DOORS[hit.kind];
    const access = hit.projectId ? accessOf.get(hit.projectId) : null;
    return !door || !access || door(access);
  });
  return rankHits(visible, { currentProjectId: options.currentProjectId ?? null, limit: options.limit ?? SEARCH_LIMIT, perKind: PER_KIND });
}
