import type { HostTarget, HostType } from '@/core/hosts/target';
import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import type { ResourceKind } from '@/core/resources/kinds';
import { DEFAULT_INTERVAL_SEC } from '@/core/resources/kinds';
import type { Recognition, Sighting } from '@/core/resources/recognize';
import { recognize } from '@/core/resources/recognize';

export type LookSource = CloudId | 'docker' | 'kubernetes';

/** What a connection of this kind can be looked through as; null for one that has nothing to list. */
export function lookSourceOf(kind: string): LookSource | null {
  return kind === 'docker-engine' ? 'docker' : kind === 'kubernetes-cluster' ? 'kubernetes' : cloudOfConnection(kind);
}

export type FoundTarget = Exclude<HostTarget, { type: 'none' }>;
export type FoundType = FoundTarget['type'];

/** Something that runs behind a connection and could become a resource. */
export interface FoundThing {
  key: string;
  /** Other keys the same thing may be known under, such as an EC2 instance by its Name tag. */
  also: string[];
  target: FoundTarget;
  name: string;
  place: string;
  detail: string;
  up: boolean | null;
  kind: ResourceKind;
  found: Recognition;
  address: string;
  url: string;
  database: string;
  username: string;
}

const SERVICES = ['api', 'webapp', 'worker'] as const satisfies readonly ResourceKind[];
const ANYTHING = [...SERVICES, 'proxy', 'postgres', 'redis', 'clickhouse', 'nats', 'zitadel'] as const satisfies readonly ResourceKind[];

export const KINDS_ON: Record<FoundType, readonly ResourceKind[]> = {
  docker: ANYTHING,
  kubernetes: ANYTHING,
  cloud_run_service: SERVICES,
  cloud_run_worker_pool: ['worker'],
  cloud_run_job: ['worker'],
  gce: ['machine'],
  cloud_sql: ['postgres'],
  memorystore: ['redis'],
  aws_ecs: ANYTHING,
  aws_ecs_task: ['worker'],
  aws_lambda: SERVICES,
  aws_ec2: ['machine'],
  aws_rds: ['postgres'],
  aws_elasticache: ['redis'],
  azure_container_app: ANYTHING,
  azure_container_job: ['worker'],
  azure_app_service: SERVICES,
  azure_vm: ['machine'],
  azure_postgres: ['postgres'],
  azure_redis: ['redis'],
};

export function kindsFor(target: FoundTarget): readonly ResourceKind[] {
  return target.type === 'kubernetes' && target.workload === 'cronjob' ? ['worker'] : KINDS_ON[target.type];
}

/** What a target is called wherever it appears; two resources of one place have the same key. */
export function targetKey(target: HostTarget): string | null {
  switch (target.type) {
    case 'none':
      return null;
    case 'docker':
      return target.composeService ? `docker/${target.composeProject}/${target.composeService}` : target.container ? `docker//${target.container.replace(/^\//, '')}` : null;
    case 'kubernetes':
      return target.name ? `kubernetes/${target.namespace || 'default'}/${target.workload}/${target.name}` : null;
    case 'gce':
      return target.instance ? `gce/${target.project}/${target.zone}/${target.instance}` : null;
    case 'cloud_sql':
    case 'memorystore':
      return target.instance ? `${target.type}/${target.project}/${target.instance}` : null;
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job':
      return target.name ? `${target.type}/${target.project}/${target.region}/${target.name}` : null;
    case 'aws_ecs':
    case 'aws_ecs_task':
      return target.name ? `${target.type}/${target.region}/${target.cluster.slice(target.cluster.lastIndexOf('/') + 1) || 'default'}/${target.name.split(':')[0]}` : null;
    case 'aws_lambda':
    case 'aws_ec2':
    case 'aws_rds':
    case 'aws_elasticache':
      return target.name ? `${target.type}/${target.region}/${target.name.split(':')[0]}` : null;
    default:
      return target.name ? `${target.type}/${target.subscription}/${target.group}/${target.name}`.toLowerCase() : null;
  }
}

export interface Seen extends Omit<Sighting, 'name'> {
  name?: string;
  place: string;
  detail?: string;
  up?: boolean | null;
  also?: string[];
  address?: string | null;
  url?: string | null;
  database?: string | null;
  username?: string | null;
  /** Comes and goes with something else, such as the nodes of a cluster. */
  helper?: boolean;
}

export function thingOf(target: FoundTarget, seen: Seen): FoundThing {
  const own = 'instance' in target ? target.instance : target.type === 'docker' ? target.composeService || target.container : target.name;
  const kinds = kindsFor(target);
  const guess = recognize({ name: own, image: seen.image, type: seen.type, ports: seen.ports, served: seen.served, env: seen.env });
  const kind = kinds.includes(guess.kind) ? guess.kind : kinds.includes('worker') && kinds.length > 1 && guess.reason === 'none' ? 'worker' : kinds[0];
  return {
    key: targetKey(target) ?? '',
    also: seen.also ?? [],
    target,
    name: seen.name || own,
    place: seen.place,
    detail: seen.detail ?? seen.image?.replace(/@sha256:.*$/i, '') ?? '',
    up: seen.up ?? null,
    kind,
    found: { ...guess, kind, helper: seen.helper ?? guess.helper },
    address: seen.address ?? '',
    url: seen.url ?? '',
    database: seen.database ?? '',
    username: seen.username ?? '',
  };
}

export const FOUND_FIELDS = ['address', 'url', 'database', 'username', 'password'] as const;
export type FoundField = (typeof FOUND_FIELDS)[number];
export type FoundFields = Partial<Record<FoundField, string>>;

export interface AskedField {
  name: FoundField;
  required: boolean;
}

const managed = (type: HostType): boolean => type === 'memorystore' || type === 'aws_elasticache' || type === 'azure_redis';
const asked = (required: readonly FoundField[], others: readonly FoundField[] = []): AskedField[] => [...required.map((name) => ({ name, required: true })), ...others.map((name) => ({ name, required: false }))];

/** What has to be entered before a found thing can be a resource of a kind, beyond what the connection already tells. */
export function askedFor(kind: ResourceKind, type: HostType): AskedField[] {
  switch (kind) {
    case 'postgres':
      return asked(['address', 'database', 'username'], ['password']);
    case 'redis':
      return managed(type) ? asked([], ['address', 'password']) : asked(['address'], ['password']);
    case 'clickhouse':
      return asked(['address'], ['username', 'password']);
    case 'nats':
      return asked(['address']);
    case 'zitadel':
      return asked(['url']);
    case 'webapp':
    case 'proxy':
      return asked([], ['url']);
    default:
      return [];
  }
}

function placeFields(target: FoundTarget): Record<string, unknown> {
  switch (target.type) {
    case 'docker':
      return { docker: { container: target.container, composeProject: target.composeProject, composeService: target.composeService } };
    case 'kubernetes':
      return { kubernetes: { namespace: target.namespace, workload: target.workload, name: target.name, container: target.container } };
    case 'gce':
      return { gce: { project: target.project, zone: target.zone, instance: target.instance, disks: target.disks } };
    case 'cloud_sql':
      return { cloudSql: { project: target.project, instance: target.instance } };
    case 'memorystore':
      return { memorystore: { project: target.project, region: target.region, instance: target.instance } };
    case 'cloud_run_service':
    case 'cloud_run_worker_pool':
    case 'cloud_run_job':
      return { cloudRun: { project: target.project, region: target.region, name: target.name } };
    default:
      return 'region' in target ? { aws: { region: target.region, cluster: target.cluster, name: target.name } } : { azure: { subscription: target.subscription, group: target.group, name: target.name } };
  }
}

const REDIS_PLATFORM: Partial<Record<HostType, string>> = { memorystore: 'gcp_memorystore', aws_elasticache: 'aws_elasticache', azure_redis: 'azure_redis' };

function serverOf(address: string, port: number): { address: string; port: number } {
  const [, host = address, own] = /^(.*?)(?::(\d{1,5}))?$/.exec(address.trim()) ?? [];
  return { address: host.replace(/^\[|\]$/g, ''), port: Number(own) || port };
}

const withScheme = (address: string, scheme: string): string => (!address || /^[a-z]+:\/\//i.test(address) ? address : `${scheme}://${address}`);

export interface FoundDraft {
  kind: ResourceKind;
  config: Record<string, unknown>;
  secret: Record<string, string>;
  intervalSec: number;
}

const AWS_INTERVAL_SEC = 120;

/** The resource a found thing becomes: the place from the connection, the rest from what was entered. */
export function draftOfThing(thing: Pick<FoundThing, 'target' | 'found' | 'address' | 'url' | 'database' | 'username'>, kind: ResourceKind, fields: FoundFields = {}): FoundDraft {
  const { target } = thing;
  const place = placeFields(target);
  const value = (name: Exclude<FoundField, 'password'>): string => (fields[name] ?? thing[name]).trim();
  const secret: Record<string, string> = fields.password ? { password: fields.password } : {};
  const own = { kind, secret, intervalSec: Math.max(DEFAULT_INTERVAL_SEC[kind], target.type.startsWith('aws_') ? AWS_INTERVAL_SEC : 0) };
  const url = value('url');
  switch (kind) {
    case 'machine':
      return { ...own, config: { host: target.type, ...place } };
    case 'postgres': {
      const cloud = target.type === 'aws_rds' || target.type === 'azure_postgres' || target.type === 'cloud_sql';
      return { ...own, config: { host: target.type, ...place, ...serverOf(value('address'), 5432), database: value('database') || 'postgres', username: value('username') || 'postgres', sslMode: cloud ? 'require' : 'prefer' } };
    }
    case 'redis': {
      const platform = REDIS_PLATFORM[target.type];
      const address = withScheme(value('address'), 'redis');
      return { ...own, config: platform ? { platform, ...place, address } : { host: target.type, ...place, address } };
    }
    case 'clickhouse':
      return { ...own, config: { host: target.type, ...place, url: withScheme(value('address'), 'http'), username: value('username') || 'default' } };
    case 'nats':
      return { ...own, config: { host: target.type, ...place, monitorUrl: withScheme(value('address'), 'http') } };
    case 'proxy':
      return { ...own, config: { engine: thing.found.engine ?? 'nginx', host: target.type, ...place, sites: url ? [{ url }] : [] } };
    case 'zitadel':
      return { ...own, config: { host: target.type, ...place, url } };
    case 'webapp':
      return { ...own, config: { platform: target.type, ...place, framework: thing.found.framework ?? 'auto', url } };
    default:
      return { ...own, config: { platform: target.type, ...place } };
  }
}

/** Ports wizmoni reads a server at, so that a published one can be offered as its address. */
export const SERVER_PORTS: Partial<Record<ResourceKind, readonly number[]>> = { postgres: [5432], redis: [6379], clickhouse: [8123], nats: [8222] };

export function serverAddress(kind: ResourceKind, host: string, port: number): string {
  const at = `${host.includes(':') ? `[${host}]` : host}:${port}`;
  return kind === 'redis' ? `redis://${at}` : kind === 'postgres' ? at : `http://${at}`;
}
