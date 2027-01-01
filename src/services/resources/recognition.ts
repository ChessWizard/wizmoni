import { convertible } from '@/core/resources/convert';
import type { ResourceKind } from '@/core/resources/kinds';
import { isHttpAddress } from '@/core/resources/kinds';
import type { RecognitionReason } from '@/core/resources/recognize';
import { CORRECTABLE_KINDS, looksWrong, recognize } from '@/core/resources/recognize';
import { prisma } from '@/services/db/client';
import { stateOf } from '@/services/live/views';
import { listRelations } from '@/services/relations/repo';
import type { ResourceRecord } from './repo';
import { getResource, listResources, updateResource } from './repo';

export interface KindSuggestion {
  id: string;
  name: string;
  kind: ResourceKind;
  suggested: (typeof CORRECTABLE_KINDS)[number];
  label: string | null;
  engine: string | null;
  framework: string | null;
  sure: boolean;
  reason: RecognitionReason;
  clue: string;
  address: string;
}

interface Placed {
  docker?: { host?: string; container?: string; composeService?: string };
  kubernetes?: { name?: string };
  cloudRun?: { name?: string };
  aws?: { name?: string };
  azure?: { name?: string };
  platform?: string;
  host?: string;
  natsConnectionName?: string;
}

export function placeName(resource: Pick<ResourceRecord, 'name' | 'config'>): string {
  const config = resource.config as Placed;
  const where = config.platform ?? config.host;
  const name = where === 'docker' ? config.docker?.composeService || config.docker?.container : where === 'kubernetes' ? config.kubernetes?.name : where?.startsWith('cloud_run') ? config.cloudRun?.name : where?.startsWith('aws_') ? config.aws?.name : where?.startsWith('azure_') ? config.azure?.name?.split('/')[0] : '';
  return name || resource.name.split(' · ').at(-1) || resource.name;
}

export async function kindSuggestions(projectId: string, resources?: ResourceRecord[]): Promise<KindSuggestion[]> {
  const asked = (resources ?? (await listResources(projectId))).filter((resource) => (CORRECTABLE_KINDS as readonly string[]).includes(resource.kind) && !resource.kindKept && resource.kind !== 'zitadel' && resource.kind !== 'proxy');
  if (!asked.length) return [];
  const [relations, states] = await Promise.all([listRelations(projectId), Promise.all(asked.map((resource) => stateOf(resource.id)))]);
  const reading = new Set(relations.filter((relation) => relation.kind === 'consumes').map((relation) => relation.fromId));
  return asked.flatMap((resource, index) => {
    const config = resource.config as Placed;
    if (reading.has(resource.id) || config.natsConnectionName) return [];
    const derived = states[index].derived;
    const image = derived && 'platformInfo' in derived ? (derived.platformInfo?.image ?? undefined) : undefined;
    const found = recognize({ name: placeName(resource), image });
    if (!looksWrong(resource.kind, found)) return [];
    const { url } = (convertible(resource.kind, resource.config, 'zitadel') ?? {}) as { url?: string };
    return [{ id: resource.id, name: resource.name, kind: resource.kind, suggested: found.kind as (typeof CORRECTABLE_KINDS)[number], label: found.label, engine: found.engine, framework: found.framework, sure: found.sure, reason: found.reason, clue: found.clue, address: url ?? '' }];
  });
}

export interface KindChange {
  id: string;
  kind: ResourceKind;
  address?: string;
}

export async function correctKind(projectId: string, change: KindChange): Promise<{ id: string; name: string; from: ResourceKind; to: ResourceKind }> {
  const resource = await getResource(change.id);
  if (!resource || resource.projectId !== projectId) throw new Error('resource.error.missing');
  const [suggestion] = await kindSuggestions(projectId, [{ ...resource, kindKept: false }]);
  const extra: Record<string, unknown> = {
    ...(change.kind === 'proxy' && suggestion?.engine ? { engine: suggestion.engine } : {}),
    ...(change.kind === 'webapp' && suggestion?.framework ? { framework: suggestion.framework } : {}),
    ...((change.kind === 'zitadel' || change.kind === 'webapp') && change.address && isHttpAddress(change.address) ? { url: change.address } : {}),
  };
  const config = convertible(resource.kind, resource.config, change.kind, extra);
  if (!config) throw new Error(change.kind === 'zitadel' ? 'remote.error.address' : 'form.error.config');
  await updateResource(resource.id, { kind: change.kind, name: resource.name, description: resource.description ?? undefined, config, credentialId: resource.credentialId, intervalSec: resource.intervalSec, enabled: resource.enabled });
  return { id: resource.id, name: resource.name, from: resource.kind, to: change.kind };
}

export async function keepKinds(projectId: string, ids: readonly string[]): Promise<number> {
  const { count } = await prisma.resource.updateMany({ where: { projectId, id: { in: [...ids] } }, data: { kindKept: true } });
  return count;
}
