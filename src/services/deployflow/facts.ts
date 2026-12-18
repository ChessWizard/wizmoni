import type { PlanCatalog } from '@/core/deployflow/plan';
import type { LinkFact, PreflightFacts } from '@/core/deployflow/preflight';
import { prisma } from '@/services/db/client';

const ACTIVE_INCIDENT = ['OPEN', 'ACKNOWLEDGED', 'MONITORING'] as ('OPEN' | 'ACKNOWLEDGED' | 'MONITORING')[];
const ACTIVE_FINDING = ['OPEN', 'ACKNOWLEDGED'] as ('OPEN' | 'ACKNOWLEDGED')[];
const REGRESSION_LOOKBACK_MS = 24 * 3_600_000;

function idsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export async function linkFacts(projectId: string, ids?: readonly string[]): Promise<LinkFact[]> {
  const rows = await prisma.repoLink.findMany({
    where: { projectId, ...(ids ? { id: { in: [...ids] } } : {}) },
    include: { repository: { select: { id: true, owner: true, name: true } }, resource: { select: { id: true, name: true } } },
    orderBy: [{ resource: { name: 'asc' } }],
  });
  return rows.map((row) => ({
    id: row.id,
    resourceId: row.resourceId,
    resourceName: row.resource.name,
    repositoryId: row.repositoryId,
    repository: `${row.repository.owner}/${row.repository.name}`,
    workflow: row.workflow,
    ref: row.ref,
    tagPattern: row.tagPattern,
    environment: row.environment,
  }));
}

export async function usesOf(projectId: string): Promise<{ from: string; to: string }[]> {
  const rows = await prisma.relation.findMany({ where: { projectId }, select: { fromId: true, toId: true } });
  return rows.filter((row) => row.fromId !== row.toId).map((row) => ({ from: row.fromId, to: row.toId }));
}

export async function preflightFacts(projectId: string, now = Date.now()): Promise<PreflightFacts> {
  const [links, scenarios, resources, uses, incidents, findings, regressions, busy] = await Promise.all([
    linkFacts(projectId),
    prisma.testScenario.findMany({ where: { projectId }, select: { id: true, name: true, resourceId: true } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true } }),
    usesOf(projectId),
    prisma.incident.findMany({ where: { projectId, status: { in: ACTIVE_INCIDENT }, archivedAt: null }, select: { resourceIds: true, rootResourceId: true } }),
    prisma.finding.groupBy({ by: ['resourceId'], where: { projectId, status: { in: ACTIVE_FINDING }, severity: 'CRIT', resourceId: { not: null } }, _count: { _all: true } }),
    prisma.deployCheck.findMany({ where: { projectId, status: { in: ['regressed', 'suspect'] }, checkedAt: { gte: new Date(now - REGRESSION_LOOKBACK_MS) } }, select: { resourceId: true } }),
    prisma.pipelineRun.findMany({ where: { projectId, status: { not: 'completed' }, createdAt: { gte: new Date(now - 6 * 3_600_000) } }, select: { repositoryId: true }, distinct: ['repositoryId'] }),
  ]);
  const incidentCount = new Map<string, number>();
  for (const incident of incidents) {
    for (const id of new Set([...idsOf(incident.resourceIds), ...(incident.rootResourceId ? [incident.rootResourceId] : [])])) incidentCount.set(id, (incidentCount.get(id) ?? 0) + 1);
  }
  const critical = new Map(findings.map((row) => [row.resourceId as string, row._count._all]));
  const regressed = new Set(regressions.map((row) => row.resourceId));
  return {
    links,
    scenarios,
    resources: resources.map((resource) => ({ ...resource, openIncidents: incidentCount.get(resource.id) ?? 0, criticalFindings: critical.get(resource.id) ?? 0, recentRegression: regressed.has(resource.id) })),
    uses,
    busyRepositories: busy.map((row) => row.repositoryId),
  };
}

export async function planCatalog(projectId: string): Promise<PlanCatalog> {
  const [links, scenarios, resources, uses] = await Promise.all([
    linkFacts(projectId),
    prisma.testScenario.findMany({ where: { projectId }, select: { id: true, name: true, type: true, resourceId: true, resource: { select: { name: true } } }, orderBy: { name: 'asc' } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    usesOf(projectId),
  ]);
  return {
    links,
    scenarios: scenarios.map((scenario) => ({ id: scenario.id, name: scenario.name, type: scenario.type, resourceId: scenario.resourceId, resourceName: scenario.resource?.name ?? null })),
    resources,
    uses,
  };
}
