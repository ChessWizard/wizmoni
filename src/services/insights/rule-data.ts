import { coveredResources } from '@/core/backups/coverage';
import { backupSubject, strategiesFor } from '@/core/backups/types';
import type { BackupPolicyView, BackupView, RelationView } from '@/core/rules/types';
import { watchedOn } from '@/core/remote/drafts';
import type { MachineConfig, ResourceConfig, ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';

/** How long a project's backup policies and relations are reused between collections. */
const FRESH_MS = 30_000;

interface ProjectData {
  policies: Map<string, BackupPolicyView[]>;
  relations: { id: string; kind: string; fromId: string; toId: string }[];
  resources: Map<string, { name: string; clusterId: string | null; kind: string; enabled: boolean; config: unknown }>;
}

const store = globalThis as typeof globalThis & { __wizmoniRuleData?: Map<string, { at: number; value: Promise<ProjectData> }> };
const cache: Map<string, { at: number; value: Promise<ProjectData> }> = store.__wizmoniRuleData ?? new Map();
store.__wizmoniRuleData = cache;

async function load(projectId: string): Promise<ProjectData> {
  const [policies, relations, resources] = await Promise.all([
    prisma.backupPolicy.findMany({
      where: { projectId },
      select: { id: true, name: true, enabled: true, strategy: true, options: true, everyMinutes: true, resourceId: true, runs: { orderBy: { startedAt: 'desc' }, take: 10, select: { status: true, startedAt: true, error: true } } },
    }),
    prisma.relation.findMany({ where: { projectId }, select: { id: true, kind: true, fromId: true, toId: true } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, clusterId: true, stackId: true, kind: true, enabled: true, config: true } }),
  ]);
  const byResource = new Map<string, BackupPolicyView[]>();
  const add = (resourceId: string, view: BackupPolicyView) => byResource.set(resourceId, [...(byResource.get(resourceId) ?? []), view]);
  for (const policy of policies) {
    const view: BackupPolicyView = {
      id: policy.id,
      name: policy.name,
      enabled: policy.enabled,
      strategy: policy.strategy,
      everyMinutes: policy.everyMinutes,
      runs: policy.runs.map((run) => ({ status: run.status, at: run.startedAt.getTime(), error: run.error })),
    };
    add(policy.resourceId, view);
    for (const id of coveredResources(policy, resources)) add(id, { ...view, shared: true });
  }
  return { policies: byResource, relations, resources: new Map(resources.map(({ id, ...resource }) => [id, resource])) };
}

function projectData(projectId: string): Promise<ProjectData> {
  const cached = cache.get(projectId);
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.value;
  const value = load(projectId);
  cache.set(projectId, { at: Date.now(), value });
  value.catch(() => cache.delete(projectId));
  return value;
}

/**
 * What the rules know about a resource beyond its own readings: the backup strategies that fit
 * it with its policies and their latest runs, and the relations that end at it or at its members.
 */
export async function ruleData(resource: { id: string; projectId: string; kind: ResourceKind; config: ResourceConfig }): Promise<{ backups: BackupView; relations: RelationView[]; watched?: ReadonlySet<string> }> {
  const data = await projectData(resource.projectId);
  const named = (id: string) => ({ id, name: data.resources.get(id)?.name ?? id });
  const relations = data.relations
    .filter((relation) => relation.toId === resource.id || data.resources.get(relation.toId)?.clusterId === resource.id)
    .map((relation) => ({ id: relation.id, kind: relation.kind, from: named(relation.fromId), to: { ...named(relation.toId), clusterId: data.resources.get(relation.toId)?.clusterId ?? null } }));
  return {
    backups: { strategies: strategiesFor(backupSubject(resource.kind, resource.config)), policies: data.policies.get(resource.id) ?? [] },
    relations,
    ...(resource.kind === 'machine' ? { watched: watchedOn((resource.config as MachineConfig).address, [...data.resources.values()].filter((other) => other.enabled)) } : {}),
  };
}
