import type { DraftChoice } from '@/core/remote/drafts';
import { MACHINE_SERVICE, draftName, draftOf, machineDraft, spotOf, spotsOf } from '@/core/remote/drafts';
import { readState } from '@/core/remote/model';
import type { ResourceKind } from '@/core/resources/kinds';
import { configSchemaFor } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { OnpremError } from '@/services/onprem/errors';
import { createResource } from '@/services/resources/repo';
import { remoteImages } from './images';
import type { LinkWithPlace } from './links';
import { linkIn } from './links';
import { sessionForKey } from './tunnel';

export interface WantedService extends Pick<DraftChoice, 'kind' | 'url'> {
  service: string;
}

export async function addRemoteResources(projectId: string, serverId: string, wanted: readonly WantedService[]): Promise<{ link: LinkWithPlace; added: { id: string; name: string; kind: ResourceKind }[] }> {
  const link = await linkIn(projectId, serverId);
  if (link.endedAt) throw new OnpremError('remote.error.ended');
  if (!link.confirmedAt) throw new OnpremError('remote.error.unconfirmed');
  const state = sessionForKey(link.key)?.state ?? readState(link.state);
  const [existing, images] = await Promise.all([prisma.resource.findMany({ where: { projectId }, select: { name: true, kind: true, config: true } }), remoteImages(projectId, link.key, state)]);
  const taken = new Set(existing.map((resource) => resource.name));
  const spots = new Set(existing.flatMap((resource) => spotOf(resource.kind as ResourceKind, resource.config) ?? []));
  const byName = new Map(wanted.map((item) => [item.service, item]));
  const drafts = [
    ...(byName.has(MACHINE_SERVICE) ? [{ draft: machineDraft(link.key), title: '', spots: [spotOf('machine', machineDraft(link.key).config) ?? ''] }] : []),
    ...state.services.flatMap((service) => {
      const choice = byName.get(service.name);
      if (!choice) return [];
      return [{ draft: draftOf(service, link.key, { kind: choice.kind, url: choice.url, image: service.image || images.get(service.name.toLowerCase()) }), title: service.title || service.name, spots: spotsOf(service, link.key) }];
    }),
  ].filter((item) => !item.spots.some((spot) => spots.has(spot)));
  for (const { draft, title } of drafts) {
    if (configSchemaFor(draft.kind).safeParse(draft.config).success) continue;
    if (draft.kind === 'zitadel') throw new OnpremError('remote.error.address', title);
    throw new OnpremError('form.error.config', title);
  }
  const added: { id: string; name: string; kind: ResourceKind }[] = [];
  for (const { draft, title } of drafts) {
    const name = draft.service === MACHINE_SERVICE ? draftName('', link.server.name, taken) : draftName(link.server.name, title, taken);
    taken.add(name);
    const resource = await createResource(projectId, { kind: draft.kind, name, config: draft.config, intervalSec: draft.intervalSec, enabled: true });
    added.push({ id: resource.id, name: resource.name, kind: resource.kind });
  }
  return { link, added };
}
