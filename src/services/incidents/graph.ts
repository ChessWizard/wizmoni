import type { ProjectGraph } from '@/core/incidents/grouping';
import { prisma } from '@/services/db/client';

const cache = new Map<string, { at: number; value: ProjectGraph }>();
const TTL_MS = 30_000;

export async function projectGraph(projectId: string): Promise<ProjectGraph> {
  const hit = cache.get(projectId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const [resources, relations] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, clusterId: true } }),
    prisma.relation.findMany({ where: { projectId }, select: { fromId: true, toId: true } }),
  ]);
  const value: ProjectGraph = { resources, edges: relations.map((relation) => ({ from: relation.fromId, to: relation.toId })) };
  cache.set(projectId, { at: Date.now(), value });
  return value;
}

export function invalidateProjectGraph(projectId: string): void {
  cache.delete(projectId);
}

export function expandClusters(resourceIds: string[], graph: ProjectGraph): string[] {
  const out = new Set(resourceIds);
  for (const resource of graph.resources) {
    if (resource.clusterId && out.has(resource.clusterId)) out.add(resource.id);
  }
  return [...out];
}
