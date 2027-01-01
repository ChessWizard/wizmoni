import type { RemoteState } from '@/core/remote/model';
import { remoteHost } from '@/core/remote/model';
import { MACHINE_SERVICE } from '@/core/remote/drafts';
import { readMachine } from '@/services/machines/monitor';
import { prisma } from '@/services/db/client';
import { stateOf } from '@/services/live/views';
import { sessionForKey } from './tunnel';

const KEPT_MS = 5 * 60_000;
const WAIT_MS = 4_000;

const kept = new Map<string, { at: number; images: Map<string, string> }>();
const asking = new Map<string, Promise<Map<string, string>>>();

type Named = { name: string; service: string; image: string };

export function imagesFrom(containers: readonly Named[]): Map<string, string> {
  const images = new Map<string, string>();
  for (const { name, service, image } of containers) for (const key of [service, name]) if (key && image && !images.has(key.toLowerCase())) images.set(key.toLowerCase(), image);
  return images;
}

async function fromResource(projectId: string, address: string): Promise<Map<string, string>> {
  const machine = await prisma.resource.findFirst({ where: { projectId, kind: 'machine', config: { path: ['address'], equals: address } }, select: { id: true } });
  if (!machine) return new Map();
  const { derived } = await stateOf(machine.id);
  return derived?.kind === 'machine' ? imagesFrom(derived.containers) : new Map();
}

async function look(projectId: string, key: string, observed: boolean): Promise<Map<string, string>> {
  const address = remoteHost(MACHINE_SERVICE, key);
  const known = await fromResource(projectId, address);
  if (known.size || !observed || !sessionForKey(key)) return known;
  const { reading } = await readMachine({ address }, null);
  return imagesFrom(reading.containers);
}

export async function remoteImages(projectId: string, key: string, state: Pick<RemoteState, 'services' | 'allow'>): Promise<ReadonlyMap<string, string>> {
  if (!state.services.some((service) => service.type === 'app' && !service.image)) return new Map();
  const known = kept.get(key);
  if (known && Date.now() - known.at < KEPT_MS) return known.images;
  const running =
    asking.get(key) ??
    look(projectId, key, state.allow.includes('observe'))
      .catch(() => known?.images ?? new Map<string, string>())
      .then((images) => {
        if (images.size) kept.set(key, { at: Date.now(), images });
        return images;
      })
      .finally(() => asking.delete(key));
  asking.set(key, running);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Map<string, string>>((resolve) => {
    timer = setTimeout(() => resolve(known?.images ?? new Map()), WAIT_MS);
  });
  return Promise.race([running, late]).finally(() => clearTimeout(timer));
}
