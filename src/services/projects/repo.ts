import { providerOfConnection, providerOfPlatform } from '@/core/providers/registry';
import type { Environment } from '@prisma/client';
import { slugify } from '@/core/projects/slug';
import { prisma } from '@/services/db/client';
import { checkSeries, logMetricSeries, traceSeries } from '@/core/observe/rules';
import { deleteResourceMetrics, deleteSeriesWithPrefix } from '@/services/metrics/store';
import { deleteProjectSpans } from '@/services/traces/store';

export interface ProjectSummary {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  environment: Environment;
  resources: number;
  openFindings: { CRIT: number; WARN: number; INFO: number };
  /** How many resources of each kind, and the providers they run on or connect through. */
  kinds: Record<string, number>;
  providers: string[];
}

export async function listProjects(ids?: string[]): Promise<ProjectSummary[]> {
  const projects = await prisma.project.findMany({
    where: ids ? { id: { in: ids } } : undefined,
    orderBy: { name: 'asc' },
    include: { _count: { select: { resources: true } }, resources: { select: { kind: true, config: true } }, credentials: { select: { kind: true } } },
  });
  const findings = await prisma.finding.groupBy({
    by: ['projectId', 'severity'],
    where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
    _count: { _all: true },
  });
  return projects.map((project) => {
    const open = { CRIT: 0, WARN: 0, INFO: 0 };
    for (const row of findings.filter((item) => item.projectId === project.id)) open[row.severity] = row._count._all;
    return {
      id: project.id,
      slug: project.slug,
      name: project.name,
      description: project.description,
      environment: project.environment,
      resources: project._count.resources,
      openFindings: open,
      kinds: project.resources.reduce<Record<string, number>>((counts, resource) => ({ ...counts, [resource.kind]: (counts[resource.kind] ?? 0) + 1 }), {}),
      providers: [
        ...new Set(
          [
            ...project.resources.map((resource) => {
              const place = resource.config as { platform?: string; host?: string } | null;
              return (providerOfPlatform(place?.platform) ?? providerOfPlatform(place?.host))?.id;
            }),
            ...project.credentials.map((credential) => providerOfConnection(credential.kind)?.id),
          ].filter((id): id is NonNullable<typeof id> => Boolean(id)),
        ),
      ],
    };
  });
}

export async function projectBySlug(slug: string) {
  return prisma.project.findUnique({ where: { slug } });
}

export async function projectById(id: string) {
  return prisma.project.findUnique({ where: { id } });
}

async function freeSlug(name: string, exceptId?: string): Promise<string> {
  const base = slugify(name) || 'project';
  let candidate = base;
  for (let index = 2; index < 1000; index += 1) {
    const taken = await prisma.project.findUnique({ where: { slug: candidate } });
    if (!taken || taken.id === exceptId) return candidate;
    candidate = `${base}-${index}`;
  }
  return `${base}-${Date.now()}`;
}

export async function createProject(input: { name: string; description?: string; environment: Environment }) {
  return prisma.project.create({
    data: {
      name: input.name.trim(),
      slug: await freeSlug(input.name),
      description: input.description?.trim() || null,
      environment: input.environment,
    },
  });
}

export async function updateProject(id: string, input: { name: string; description?: string; environment: Environment }) {
  return prisma.project.update({
    where: { id },
    data: {
      name: input.name.trim(),
      description: input.description?.trim() || null,
      environment: input.environment,
    },
  });
}

export async function deleteProject(id: string): Promise<void> {
  const [resources, checks, logMetrics] = await Promise.all([
    prisma.resource.findMany({ where: { projectId: id }, select: { id: true } }),
    prisma.syntheticCheck.findMany({ where: { projectId: id }, select: { id: true } }),
    prisma.logMetric.findMany({ where: { projectId: id }, select: { id: true } }),
  ]);
  await prisma.$transaction([prisma.appEnvironment.deleteMany({ where: { projectId: id } }), prisma.project.delete({ where: { id } })]);
  await deleteResourceMetrics([...resources.map((resource) => resource.id), ...checks.map((check) => checkSeries(check.id)), ...logMetrics.map((metric) => logMetricSeries(metric.id))]);
  await deleteSeriesWithPrefix(traceSeries(id, ''));
  await deleteProjectSpans(id);
}

/** Where the user placed boxes on the topology map; an empty map means the automatic layout. */
export async function setTopologyLayout(id: string, positions: Record<string, { x: number; y: number }>): Promise<void> {
  const clean = Object.fromEntries(Object.entries(positions).map(([key, point]) => [key, { x: point.x, y: point.y }]));
  await prisma.project.update({ where: { id }, data: { topologyLayout: { positions: clean } } });
}
