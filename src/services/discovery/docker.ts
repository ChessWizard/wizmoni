import type { EngineContainer } from '@/core/docker/containers';
import { LABELS, nameOf } from '@/core/docker/containers';
import type { FoundTarget, FoundThing } from '@/core/discovery/model';
import { SERVER_PORTS, serverAddress, thingOf } from '@/core/discovery/model';
import { SERVER_HOST_DEFAULT } from '@/core/resources/kinds';
import { existsSync } from 'node:fs';
import { withConnection } from '@/services/credentials/connections';
import { allContainers } from '@/services/docker/engine';
import type { Look } from './look';
import { lookAt } from './look';

type DockerTarget = Extract<FoundTarget, { type: 'docker' }>;

function targetOf(container: EngineContainer): DockerTarget {
  const label = (name: string) => container.Labels?.[name] ?? '';
  const stack = label(LABELS.stack);
  const swarm = label(LABELS.swarmService);
  const service = label(LABELS.service) || (stack && swarm.startsWith(`${stack}_`) ? swarm.slice(stack.length + 1) : swarm);
  return { type: 'docker', container: service ? '' : nameOf(container), composeProject: service ? label(LABELS.project) || stack : '', composeService: service };
}

/** The name an engine's published ports are reached at: its own over TCP, this machine's for a socket, unless wizmoni runs in a container itself. */
function publishedAt(host: string): string | null {
  if (host) return new URL(host.replace(/^[a-z]+:/i, 'http:')).hostname;
  return existsSync('/.dockerenv') ? null : '127.0.0.1';
}

export function thingsIn(containers: readonly EngineContainer[], publishedHost: string | null): FoundThing[] {
  const groups = new Map<string, EngineContainer[]>();
  for (const container of containers) {
    if (/^true$/i.test(container.Labels?.[LABELS.oneOff] ?? '')) continue;
    const { composeProject, composeService, container: name } = targetOf(container);
    const key = JSON.stringify([composeProject, composeService, name]);
    groups.set(key, [...(groups.get(key) ?? []), container]);
  }
  return [...groups.values()].map((group) => {
    const shown = group.find((container) => container.State === 'running') ?? group[0];
    const target = targetOf(shown);
    const ports = (shown.Ports ?? []).filter((port) => port.Type === 'tcp');
    const seen = { image: shown.Image, ports: ports.map((port) => port.PrivatePort), served: ports.some((port) => port.PublicPort), place: target.composeProject, up: shown.State === 'running', also: group.map((container) => `docker//${nameOf(container)}`) };
    const { kind } = thingOf(target, seen);
    const wanted = SERVER_PORTS[kind];
    const inside = target.composeService || target.container;
    if (wanted) {
      const open = ports.find((port) => port.PublicPort && wanted.includes(port.PrivatePort));
      return thingOf(target, { ...seen, address: open?.PublicPort && publishedHost ? serverAddress(kind, publishedHost, open.PublicPort) : serverAddress(kind, inside, wanted[0]) });
    }
    const web = ports.find((port) => port.PublicPort && port.PublicPort !== 443);
    return thingOf(target, { ...seen, url: web?.PublicPort && publishedHost ? `http://${publishedHost}${web.PublicPort === 80 ? '' : `:${web.PublicPort}`}/` : '' });
  });
}

export async function lookInDocker(credentialId: string): Promise<Look> {
  const { config, secret } = await withConnection({ platform: 'docker', docker: SERVER_HOST_DEFAULT.docker } as Parameters<typeof withConnection>[0], credentialId, {});
  return lookAt([{ part: 'Docker', read: async () => thingsIn(await allContainers(config.docker, secret), publishedAt(config.docker.host)) }]);
}
