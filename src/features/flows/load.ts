import type { ConsumesConfig } from '@/core/resources/kinds';
import { RULES } from '@/core/rules/catalog';
import { prisma } from '@/services/db/client';
import { latestKeys } from '@/services/metrics/store';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import type { FlowEditorOptions } from './components/flow-editor';

/** What the flow editor offers in its pickers: resources and their metric keys, the services it can scale and the relations it can scale on. */
export async function flowEditorOptions(projectId: string): Promise<FlowEditorOptions> {
  const [resources, relations, policies] = await Promise.all([
    listResources(projectId),
    listRelations(projectId),
    prisma.backupPolicy.findMany({ where: { projectId }, select: { id: true, name: true } }),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));
  return {
    resources: await Promise.all(
      resources.map(async (resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, keys: await latestKeys(resource.id) })),
    ),
    workers: resources
      .filter((resource) => resource.kind === 'worker' || resource.kind === 'api')
      .map((resource) => ({
        id: resource.id,
        name: resource.name,
        kind: resource.kind as 'worker' | 'api',
        relations: relations
          .filter((relation) => relation.fromId === resource.id && relation.kind === 'consumes')
          .map((relation) => {
            const config = relation.config as ConsumesConfig;
            return { id: relation.id, label: `${nameOf.get(relation.toId) ?? '?'} · ${config.stream}/${config.consumer || config.subject}` };
          }),
      })),
    policies,
    ruleKeys: RULES.map((rule) => rule.key),
  };
}
