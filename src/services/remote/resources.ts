import { MACHINE_SERVICE, draftName, draftsOf, spotOf } from '@/core/remote/drafts';
import { readState } from '@/core/remote/model';
import type { ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { OnpremError } from '@/services/onprem/errors';
import { createResource } from '@/services/resources/repo';
import type { LinkWithPlace } from './links';
import { linkIn } from './links';
import { sessionForKey } from './tunnel';

export async function addRemoteResources(projectId: string, serverId: string, wanted: readonly string[]): Promise<{ link: LinkWithPlace; added: { id: string; name: string; kind: ResourceKind }[] }> {
  const link = await linkIn(projectId, serverId);
  if (link.endedAt) throw new OnpremError('remote.error.ended');
  if (!link.confirmedAt) throw new OnpremError('remote.error.unconfirmed');
  const state = sessionForKey(link.key)?.state ?? readState(link.state);
  const existing = await prisma.resource.findMany({ where: { projectId }, select: { name: true, kind: true, config: true } });
  const taken = new Set(existing.map((resource) => resource.name));
  const spots = new Set(existing.flatMap((resource) => spotOf(resource.kind as ResourceKind, resource.config) ?? []));
  const titles = new Map(state.services.map((service) => [service.name, service.title || service.name]));
  const added: { id: string; name: string; kind: ResourceKind }[] = [];
  for (const draft of draftsOf(state, link.key)) {
    if (!wanted.includes(draft.service) || spots.has(spotOf(draft.kind, draft.config) ?? '')) continue;
    const name = draft.service === MACHINE_SERVICE ? draftName('', link.server.name, taken) : draftName(link.server.name, titles.get(draft.service) ?? draft.service, taken);
    taken.add(name);
    const resource = await createResource(projectId, { kind: draft.kind, name, config: draft.config, intervalSec: draft.intervalSec, enabled: true });
    added.push({ id: resource.id, name: resource.name, kind: resource.kind });
  }
  return { link, added };
}
