import type { ProxyEngine, ResourceKind, WebFramework } from '@/core/resources/kinds';
import { isHttpAddress } from '@/core/resources/kinds';
import type { Recognition } from '@/core/resources/recognize';
import { recognize } from '@/core/resources/recognize';
import type { RemoteService, RemoteState } from './model';
import { REMOTE_READER, remoteHost, remoteTarget } from './model';

export interface RemoteDraft {
  service: string;
  kind: ResourceKind;
  intervalSec: number;
  config: Record<string, unknown>;
}

export interface DraftChoice {
  kind?: ResourceKind;
  image?: string;
  url?: string;
}

export const MACHINE_SERVICE = 'agent';

export function dockerAddress(key: string): string {
  return `http://${remoteHost('docker', key)}`;
}

export function dockerPlace(service: Pick<RemoteService, 'project' | 'container' | 'unit'>, key: string) {
  return { host: dockerAddress(key), socketPath: '', container: '', composeProject: service.project, composeService: service.container, composeFile: '', ...(service.unit ? { unit: true } : {}) };
}

function portOf(service: RemoteService, guard: string): number | null {
  return service.ports.find((item) => item.guard === guard)?.port ?? null;
}

export function recognizeService(service: RemoteService, image = service.image): Recognition {
  return recognize({ name: service.container || service.name, image, type: service.type === 'app' ? undefined : service.type, ports: service.exposes, served: service.ports.some((item) => item.guard === 'http' || item.guard === 'open') });
}

export const SERVICE_CHOICES: readonly ResourceKind[] = ['worker', 'api', 'webapp', 'proxy', 'zitadel'];

export function kindChoices(service: Pick<RemoteService, 'type'>): readonly ResourceKind[] {
  return service.type === 'app' || service.type === 'zitadel' ? SERVICE_CHOICES : [service.type, 'worker'];
}

interface Door {
  url: string;
  insecure: boolean;
}

function doorOf(service: RemoteService, host: string): Door | null {
  const http = service.ports.find((item) => item.guard === 'http');
  if (http) return { url: `http://${host}:${http.port}${(http.paths?.[0] ?? '/').replace(/\*$/, '')}`, insecure: false };
  const open = service.ports.find((item) => item.guard === 'open');
  return open ? { url: `${open.port === 80 ? 'http' : 'https'}://${host}:${open.port}/`, insecure: open.port !== 80 } : null;
}

export function zitadelUrlOf(service: RemoteService): string {
  return isHttpAddress(service.address) ? service.address : '';
}

const OPEN_TLS = { ca: '', cert: '', serverName: '', insecure: true };

function platformDraft(service: RemoteService, key: string, kind: ResourceKind, found: { engine: ProxyEngine | null; framework: WebFramework | null }, choice: DraftChoice): RemoteDraft {
  const host = remoteHost(service.name.toLowerCase(), key);
  const docker = dockerPlace(service, key);
  const door = doorOf(service, host);
  const base = { service: service.name, kind, intervalSec: 60 };
  switch (kind) {
    case 'api':
      return { ...base, config: { platform: 'docker', docker, ...(door ? { health: { target: door.url, timeoutMs: 15_000, ...(door.insecure ? { tls: OPEN_TLS } : {}) } } : {}) } };
    case 'webapp': {
      const url = choice.url || (door ? `${new URL(door.url).origin}/` : '');
      return { ...base, config: { platform: 'docker', docker, framework: found.framework ?? 'auto', url, ...(door ? { health: { timeoutMs: 15_000, ...(door.insecure && !choice.url ? { tls: OPEN_TLS } : {}) } } : {}) } };
    }
    case 'proxy':
      return { ...base, config: { engine: found.engine ?? 'nginx', host: 'docker', docker, timeoutMs: 15_000, sites: [...(choice.url ? [choice.url] : []), ...(door ? [door.url] : [])].map((url) => ({ url })), ...(door?.insecure ? { siteTls: OPEN_TLS } : {}) } };
    case 'zitadel': {
      const inside = service.ports.find((item) => item.guard === 'zitadel');
      const url = choice.url || zitadelUrlOf(service) || (door ? new URL(door.url).origin : '');
      return { ...base, config: { host: 'docker', docker, url, ...(inside ? { internalUrl: `http://${host}:${inside.port}` } : {}), timeoutMs: 15_000 } };
    }
    default:
      return { ...base, kind: 'worker', config: { platform: 'docker', docker } };
  }
}

export function draftOf(service: RemoteService, key: string, choice: DraftChoice = {}): RemoteDraft {
  const found = recognizeService(service, choice.image);
  const kind = choice.kind ?? found.kind;
  if (service.type === 'app' || service.type === 'zitadel' || kind !== service.type) return platformDraft(service, key, kind, found, choice);
  const host = remoteHost(service.name.toLowerCase(), key);
  const place = service.container && service.state !== 'external' ? { host: 'docker', docker: dockerPlace(service, key) } : {};
  const base = { service: service.name };
  switch (service.type) {
    case 'postgres':
      return { ...base, kind: 'postgres', intervalSec: 60, config: { address: host, port: portOf(service, 'postgres') ?? 5432, database: service.database || 'postgres', username: REMOTE_READER, sslMode: 'disable', timeoutMs: 15_000, ...place } };
    case 'redis':
      return { ...base, kind: 'redis', intervalSec: 30, config: { address: `redis://${host}:${portOf(service, 'redis') ?? 6379}`, timeoutMs: 10_000, ...place } };
    case 'clickhouse':
      return { ...base, kind: 'clickhouse', intervalSec: 60, config: { url: `http://${host}:${portOf(service, 'clickhouse') ?? 8123}`, username: 'default', database: 'default', timeoutMs: 20_000, ...place } };
    case 'nats':
      return { ...base, kind: 'nats', intervalSec: 30, config: { monitorUrl: `http://${host}:${portOf(service, 'nats-monitor') ?? 8222}`, serverUrl: `nats://${host}:${portOf(service, 'nats') ?? 4222}`, ...place } };
    default:
      return platformDraft(service, key, kind, found, choice);
  }
}

export function machineDraft(key: string): RemoteDraft {
  return { service: MACHINE_SERVICE, kind: 'machine', intervalSec: 60, config: { address: remoteHost(MACHINE_SERVICE, key) } };
}

export function draftsOf(state: Pick<RemoteState, 'services'>, key: string, images: ReadonlyMap<string, string> = new Map()): RemoteDraft[] {
  return [machineDraft(key), ...state.services.map((service) => draftOf(service, key, { image: service.image || images.get(service.name.toLowerCase()) }))];
}

export function spotsOf(service: RemoteService, key: string): string[] {
  const kinds: ResourceKind[] = service.type === 'app' || service.type === 'zitadel' ? ['worker'] : [service.type, 'worker'];
  return kinds.flatMap((kind) => {
    const draft = draftOf(service, key, { kind });
    return spotOf(draft.kind, draft.config) ?? [];
  });
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\/+$/, '') : '';
}

export function spotOf(kind: ResourceKind, config: unknown): string | null {
  const value = (config ?? {}) as Record<string, unknown>;
  switch (kind) {
    case 'machine':
      return text(value.address) || null;
    case 'postgres':
      return text(value.address) ? `${text(value.address)}:${Number(value.port) || 5432}` : null;
    case 'redis':
      return text(value.address) || null;
    case 'clickhouse':
      return text(value.url) || null;
    case 'nats':
      return text(value.monitorUrl) || text(value.serverUrl) || null;
    case 'api':
    case 'webapp':
    case 'worker':
    case 'proxy':
    case 'zitadel': {
      const docker = (value.docker ?? {}) as Record<string, unknown>;
      return text(docker.host) && text(docker.composeService) ? [docker.host, docker.composeProject, docker.composeService].map(text).join('|') : null;
    }
    default:
      return null;
  }
}

export function watchedOn(address: string, others: Iterable<{ kind: string; config: unknown }>): Set<string> {
  const key = remoteTarget(address)?.key;
  const names = new Set<string>();
  for (const { kind, config } of others) {
    const docker = SERVICE_CHOICES.some((choice) => choice === kind) ? (config as { docker?: { host?: unknown; composeService?: unknown } } | null)?.docker : undefined;
    if (key && docker?.host === dockerAddress(key) && typeof docker.composeService === 'string') names.add(docker.composeService);
  }
  return names;
}

export interface ContainerOwner {
  id: string;
  name: string;
}

/** Which resource watches which container on an agent's server, by the names the container is known under. */
export function ownersOn(address: string, others: Iterable<{ id: string; name: string; config: unknown }>): Record<string, ContainerOwner> {
  const key = remoteTarget(address)?.key;
  const owners: Record<string, ContainerOwner> = {};
  if (!key) return owners;
  for (const { id, name, config } of others) {
    const docker = (config as { docker?: { host?: unknown; composeService?: unknown } } | null)?.docker;
    if (docker?.host === dockerAddress(key) && typeof docker.composeService === 'string' && docker.composeService) owners[docker.composeService] ??= { id, name };
  }
  return owners;
}

export function draftName(prefix: string, label: string, taken: ReadonlySet<string>): string {
  const base = [prefix, label].filter(Boolean).join(' · ').slice(0, 80).trim();
  if (!taken.has(base)) return base;
  for (let index = 2; ; index += 1) {
    const end = ` (${index})`;
    const name = `${base.slice(0, 80 - end.length).trim()}${end}`;
    if (!taken.has(name)) return name;
  }
}
