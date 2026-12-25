import type { ResourceKind } from '@/core/resources/kinds';
import type { RemoteService, RemoteState } from './model';
import { REMOTE_READER, remoteHost, remoteTarget } from './model';

export interface RemoteDraft {
  service: string;
  kind: ResourceKind;
  intervalSec: number;
  config: Record<string, unknown>;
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

export function draftOf(service: RemoteService, key: string): RemoteDraft {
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
    default: {
      const health = service.ports.find((item) => item.guard === 'http');
      const open = service.ports.find((item) => item.guard === 'open');
      const docker = dockerPlace(service, key);
      if (health) return { ...base, kind: 'api', intervalSec: 60, config: { platform: 'docker', docker, health: { target: `http://${host}:${health.port}${(health.paths?.[0] ?? '/').replace(/\*$/, '')}`, timeoutMs: 15_000 } } };
      if (open) return { ...base, kind: 'api', intervalSec: 60, config: { platform: 'docker', docker, health: { target: `${open.port === 80 ? 'http' : 'https'}://${host}:${open.port}/`, timeoutMs: 15_000, tls: { ca: '', cert: '', serverName: '', insecure: true } } } };
      return { ...base, kind: 'worker', intervalSec: 60, config: { platform: 'docker', docker } };
    }
  }
}

export function draftsOf(state: Pick<RemoteState, 'services'>, key: string): RemoteDraft[] {
  return [{ service: MACHINE_SERVICE, kind: 'machine', intervalSec: 60, config: { address: remoteHost(MACHINE_SERVICE, key) } }, ...state.services.map((service) => draftOf(service, key))];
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
    case 'worker': {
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
    const docker = kind === 'worker' || kind === 'api' ? (config as { docker?: { host?: unknown; composeService?: unknown } } | null)?.docker : undefined;
    if (key && docker?.host === dockerAddress(key) && typeof docker.composeService === 'string') names.add(docker.composeService);
  }
  return names;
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
