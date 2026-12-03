import type { ResourceInput } from '@/core/system/adapters';
import { buildModel } from '@/core/system/adapters';
import type { NodeStatus, SystemModel } from '@/core/system/model';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import { stateOf } from '@/services/live/views';
import { consoleSettings } from '@/services/settings/settings';

/** The project as one graph, from what the collectors last saw. */
export async function systemModel(projectId: string): Promise<SystemModel> {
  const [resources, relations, settings] = await Promise.all([listResources(projectId), listRelations(projectId), consoleSettings()]);
  const inputs: ResourceInput[] = await Promise.all(
    resources.map(async (resource) => {
      const state = await stateOf(resource.id);
      const platform = (resource.config as { platform?: unknown }).platform;
      return {
        id: resource.id,
        name: resource.name,
        kind: resource.kind,
        enabled: resource.enabled,
        platform: typeof platform === 'string' ? platform : null,
        status: (resource.enabled ? state.status : 'UNKNOWN') as NodeStatus,
        derived: state.derived,
      };
    }),
  );
  return buildModel({
    resources: inputs,
    relations: relations.map((relation) => ({ id: relation.id, fromId: relation.fromId, toId: relation.toId, kind: relation.kind, config: relation.config })),
    targetUtilization: settings.targetUtilization,
    at: Date.now(),
  });
}
