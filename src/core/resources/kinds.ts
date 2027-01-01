import { z } from 'zod';
import { isAgentAddress } from '../remote/model';

/**
 * The resource types wizmoni can watch and how they fit together. A new type adds its schema
 * and its traits here, a collector, a deriver, rules and a screen; every exhaustive switch over
 * `ResourceKind` that does not handle it fails to compile, which lists what is left to do.
 */
export const RESOURCE_KINDS = ['nats', 'redis', 'clickhouse', 'postgres', 'worker', 'api', 'webapp', 'proxy', 'zitadel', 'endpoint', 'machine', 'cluster', 'stack'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/** Every kind but `cluster`: what a cluster groups, and what a relation's ends resolve to. */
export type MemberKind = Exclude<ResourceKind, 'cluster'>;

/** The kinds that run as servers several of which can form one cluster. */
export const CLUSTERABLE_KINDS = ['nats', 'redis', 'clickhouse'] as const;
export type ClusterableKind = (typeof CLUSTERABLE_KINDS)[number];

export const GROUP_KINDS = ['cluster', 'stack'] as const;

export function isGroup(kind: ResourceKind): boolean {
  return (GROUP_KINDS as readonly string[]).includes(kind);
}

export function isResourceKind(value: string): value is ResourceKind {
  return (RESOURCE_KINDS as readonly string[]).includes(value);
}

export function isClusterableKind(value: string): value is ClusterableKind {
  return (CLUSTERABLE_KINDS as readonly string[]).includes(value);
}

/**
 * Where a kind sits in a topology: hubs carry channels, services read and write them, call
 * endpoints and other services, use stores such as a cache or a database, and run on hosts.
 */
export type KindRole = 'hub' | 'service' | 'endpoint' | 'store' | 'host' | 'group';

export const RELATION_KINDS = ['consumes', 'produces', 'calls', 'uses', 'depends'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/**
 * What a kind is and can do, as data: its role, whether several of it form a cluster, which
 * relations it starts and accepts, whether it carries channels and whose message contents can
 * be read. Relations, forms, topology and the explorer read these traits instead of naming
 * kinds, so a new kind declares its traits and is placed and connected without other changes.
 * A cluster has no traits of its own: it takes those of the kind it groups.
 */
export interface KindTraits {
  role: KindRole;
  clusterable: boolean;
  starts: readonly RelationKind[];
  accepts: readonly RelationKind[];
  channels: boolean;
  messages: boolean;
  intervalSec: number;
}

export const KIND_TRAITS: Record<MemberKind, KindTraits> = {
  nats: { role: 'hub', clusterable: true, starts: ['depends'], accepts: ['consumes', 'produces', 'depends'], channels: true, messages: true, intervalSec: 10 },
  redis: { role: 'store', clusterable: true, starts: ['depends'], accepts: ['uses', 'depends'], channels: false, messages: false, intervalSec: 10 },
  clickhouse: { role: 'store', clusterable: true, starts: ['depends'], accepts: ['uses', 'depends'], channels: false, messages: false, intervalSec: 30 },
  postgres: { role: 'store', clusterable: false, starts: ['depends'], accepts: ['uses', 'depends'], channels: false, messages: false, intervalSec: 30 },
  worker: { role: 'service', clusterable: false, starts: ['consumes', 'produces', 'calls', 'uses', 'depends'], accepts: ['calls', 'depends'], channels: false, messages: false, intervalSec: 30 },
  api: { role: 'service', clusterable: false, starts: ['consumes', 'produces', 'calls', 'uses', 'depends'], accepts: ['calls', 'depends'], channels: false, messages: false, intervalSec: 30 },
  webapp: { role: 'service', clusterable: false, starts: ['consumes', 'produces', 'calls', 'uses', 'depends'], accepts: ['calls', 'depends'], channels: false, messages: false, intervalSec: 60 },
  proxy: { role: 'service', clusterable: false, starts: ['calls', 'uses', 'depends'], accepts: ['calls', 'depends'], channels: false, messages: false, intervalSec: 30 },
  zitadel: { role: 'service', clusterable: false, starts: ['calls', 'uses', 'depends'], accepts: ['calls', 'uses', 'depends'], channels: false, messages: false, intervalSec: 60 },
  endpoint: { role: 'endpoint', clusterable: false, starts: ['depends'], accepts: ['calls', 'depends'], channels: false, messages: false, intervalSec: 30 },
  machine: { role: 'host', clusterable: false, starts: [], accepts: ['depends'], channels: false, messages: false, intervalSec: 60 },
  stack: { role: 'group', clusterable: false, starts: ['depends'], accepts: ['calls', 'uses', 'depends'], channels: false, messages: false, intervalSec: 30 },
};

export const KIND_ROLE: Record<MemberKind, KindRole> = Object.fromEntries(Object.entries(KIND_TRAITS).map(([kind, traits]) => [kind, traits.role])) as Record<MemberKind, KindRole>;

export const DEFAULT_INTERVAL_SEC: Record<ResourceKind, number> = {
  ...(Object.fromEntries(Object.entries(KIND_TRAITS).map(([kind, traits]) => [kind, traits.intervalSec])) as Record<MemberKind, number>),
  cluster: 10,
};

/** The kind a resource behaves as: itself, or for a cluster the kind of its members. */
export function effectiveKind(kind: ResourceKind, memberKind?: string | null): MemberKind {
  if (kind !== 'cluster') return kind;
  return memberKind && isClusterableKind(memberKind) ? memberKind : 'nats';
}

export function traitsOf(kind: ResourceKind, memberKind?: string | null): KindTraits {
  return KIND_TRAITS[effectiveKind(kind, memberKind)];
}

export function roleOf(kind: ResourceKind, memberKind?: string | null): KindRole {
  return traitsOf(kind, memberKind).role;
}

export function assertNever(value: never): never {
  throw new Error(`Unhandled value: ${String(value)}`);
}

/** TLS for any connection wizmoni opens: a private CA, a client certificate for mutual TLS, or no verification for a test bench. The client key is a secret. */
export const tlsSchema = z.object({
  ca: z.string().trim().default(''),
  cert: z.string().trim().default(''),
  serverName: z.string().trim().default(''),
  insecure: z.boolean().default(false),
});
export type TlsConfig = z.infer<typeof tlsSchema>;
export const TLS_DEFAULT: TlsConfig = { ca: '', cert: '', serverName: '', insecure: false };

/** How an HTTP address wants to be called; the password, token or header value is a secret. */
export const HTTP_AUTH_MODES = ['none', 'basic', 'bearer', 'header'] as const;
export type HttpAuthMode = (typeof HTTP_AUTH_MODES)[number];
export const httpAuthSchema = z.object({
  mode: z.enum(HTTP_AUTH_MODES).default('none'),
  username: z.string().trim().default(''),
  headerName: z.string().trim().default(''),
});
export type HttpAuthConfig = z.infer<typeof httpAuthSchema>;
export const HTTP_AUTH_DEFAULT: HttpAuthConfig = { mode: 'none', username: '', headerName: '' };

/** Managed databases: the cloud runs the server, so what is known of its machine comes from the cloud. */
export const DATABASE_HOSTS = ['cloud_sql', 'aws_rds', 'azure_postgres'] as const;
export const VM_HOSTS = ['gce', 'aws_ec2', 'azure_vm'] as const;
export type VmHost = (typeof VM_HOSTS)[number];

/**
 * Where a server runs: a virtual machine or a container service of a cloud, a Docker container,
 * a Kubernetes workload, a managed database, or somewhere wizmoni has no way into. It decides
 * what the explorer, the logs, certificates and backups can reach beyond the server's own
 * protocol; the resource's credential is the way in.
 */
export const SERVER_HOSTS = ['gce', 'docker', 'kubernetes', 'aws_ec2', 'aws_ecs', 'azure_vm', 'azure_container_app', ...DATABASE_HOSTS, 'other'] as const;
export type ServerHost = (typeof SERVER_HOSTS)[number];
export const KUBERNETES_WORKLOADS = ['deployment', 'statefulset'] as const;
export const WORKER_KUBERNETES_WORKLOADS = ['deployment', 'statefulset', 'cronjob'] as const;
export type WorkerKubernetesWorkload = (typeof WORKER_KUBERNETES_WORKLOADS)[number];

/** Anything of AWS: its region, its name there, and the cluster of an ECS service or task. An EC2 instance goes by its id or its Name tag. */
const awsTargetSchema = z.object({
  region: z.string().trim().default(''),
  cluster: z.string().trim().default(''),
  name: z.string().trim().default(''),
});
export type AwsTarget = z.infer<typeof awsTargetSchema>;
export const AWS_TARGET_DEFAULT: AwsTarget = { region: '', cluster: '', name: '' };

/** Anything of Azure: its subscription, its resource group and its name. */
const azureTargetSchema = z.object({
  subscription: z.string().trim().default(''),
  group: z.string().trim().default(''),
  name: z.string().trim().default(''),
});
export type AzureTarget = z.infer<typeof azureTargetSchema>;
export const AZURE_TARGET_DEFAULT: AzureTarget = { subscription: '', group: '', name: '' };

const cloudSqlTargetSchema = z.object({
  project: z.string().trim().default(''),
  instance: z.string().trim().default(''),
});
export type CloudSqlTarget = z.infer<typeof cloudSqlTargetSchema>;
export const CLOUD_SQL_DEFAULT: CloudSqlTarget = { project: '', instance: '' };

const cloudTargetFields = {
  aws: awsTargetSchema.optional(),
  azure: azureTargetSchema.optional(),
};

/** Where a service runs, read the same way whatever the service does: a Cloud Run service or worker pool, an ECS service, a container app, a Kubernetes workload, a Docker container. */
const cloudRunTargetSchema = z
  .object({
    project: z.string().trim().default(''),
    region: z.string().trim().default(''),
    name: z.string().trim().default(''),
  })
  .default({ project: '', region: '', name: '' });

function kubernetesTarget<const W extends readonly [string, ...string[]]>(workloads: W) {
  return z
    .object({
      apiUrl: z.string().trim().default(''),
      namespace: z.string().trim().default('default'),
      workload: z.enum(workloads).default(workloads[0] as W[0]),
      name: z.string().trim().default(''),
      container: z.string().trim().default(''),
      tls: tlsSchema.default(TLS_DEFAULT),
    })
    .default({ apiUrl: '', namespace: 'default', workload: workloads[0] as W[0], name: '', container: '', tls: TLS_DEFAULT });
}

const kubernetesTargetSchema = kubernetesTarget(KUBERNETES_WORKLOADS);
const workerKubernetesTargetSchema = kubernetesTarget(WORKER_KUBERNETES_WORKLOADS);

export const dockerTargetSchema = z
  .object({
    host: z.string().trim().default(''),
    socketPath: z.string().trim().default('/var/run/docker.sock'),
    container: z.string().trim().default(''),
    composeProject: z.string().trim().default(''),
    composeService: z.string().trim().default(''),
    composeFile: z.string().trim().default(''),
    unit: z.boolean().optional(),
    tls: tlsSchema.default(TLS_DEFAULT),
  })
  .default({ host: '', socketPath: '/var/run/docker.sock', container: '', composeProject: '', composeService: '', composeFile: '', tls: TLS_DEFAULT });

const gceTargetSchema = z
  .object({
    project: z.string().trim().default(''),
    zone: z.string().trim().default(''),
    instance: z.string().trim().default(''),
    disks: z.array(z.string().trim()).default([]),
  })
  .default({ project: '', zone: '', instance: '', disks: [] });

export type GceTarget = z.infer<typeof gceTargetSchema>;

/** The fields every server kind carries to say where it runs. */
const serverHostFields = {
  host: z.enum(SERVER_HOSTS).default('other'),
  gce: gceTargetSchema,
  docker: dockerTargetSchema,
  kubernetes: kubernetesTargetSchema,
  cloudSql: cloudSqlTargetSchema.optional(),
  ...cloudTargetFields,
};

export type ServerHostConfig = {
  host: ServerHost;
  gce: z.infer<typeof gceTargetSchema>;
  docker: z.infer<typeof dockerTargetSchema>;
  kubernetes: z.infer<typeof kubernetesTargetSchema>;
  cloudSql?: CloudSqlTarget;
  aws?: AwsTarget;
  azure?: AzureTarget;
};

export const SERVER_HOST_DEFAULT: ServerHostConfig = {
  host: 'other',
  gce: { project: '', zone: '', instance: '', disks: [] },
  docker: { host: '', socketPath: '/var/run/docker.sock', container: '', composeProject: '', composeService: '', composeFile: '', tls: TLS_DEFAULT },
  kubernetes: { apiUrl: '', namespace: 'default', workload: 'deployment', name: '', container: '', tls: TLS_DEFAULT },
};

export const NATS_AUTH_MODES = ['none', 'token', 'userpass', 'nkey', 'creds'] as const;
export type NatsAuthMode = (typeof NATS_AUTH_MODES)[number];

export const natsConfigSchema = z.object({
  monitorUrl: z.url(),
  monitorAuth: httpAuthSchema.default(HTTP_AUTH_DEFAULT),
  monitorTls: tlsSchema.default(TLS_DEFAULT),
  serverUrl: z.string().trim().default(''),
  account: z.string().trim().default(''),
  authMode: z.enum(NATS_AUTH_MODES).default('none'),
  username: z.string().trim().default(''),
  clientTls: tlsSchema.default(TLS_DEFAULT),
  ...serverHostFields,
  dlqStreams: z.array(z.string().trim()).default([]),
});
export type NatsConfig = z.infer<typeof natsConfigSchema>;

export const natsSecretSchema = z.object({
  token: z.string().optional(),
  password: z.string().optional(),
  nkeySeed: z.string().optional(),
  creds: z.string().optional(),
  clientKey: z.string().optional(),
  monitorPassword: z.string().optional(),
  monitorToken: z.string().optional(),
  monitorHeader: z.string().optional(),
  monitorKey: z.string().optional(),
});
export type NatsSecret = z.infer<typeof natsSecretSchema>;

export const AWS_PLATFORMS = ['aws_ecs', 'aws_ecs_task', 'aws_lambda'] as const;
export const AZURE_PLATFORMS = ['azure_container_app', 'azure_container_job', 'azure_app_service'] as const;

export const WORKER_PLATFORMS = ['none', 'cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job', ...AWS_PLATFORMS, ...AZURE_PLATFORMS, 'kubernetes', 'docker'] as const;
export type WorkerPlatform = (typeof WORKER_PLATFORMS)[number];
export type ShownPlatform = WorkerPlatform | 'systemd';

export function shownPlatform(config: { platform: WorkerPlatform; docker?: { unit?: boolean } }): ShownPlatform {
  return config.platform === 'docker' && config.docker?.unit ? 'systemd' : config.platform;
}

export const workerConfigSchema = z.object({
  platform: z.enum(WORKER_PLATFORMS).default('none'),
  cloudRun: cloudRunTargetSchema,
  kubernetes: workerKubernetesTargetSchema,
  docker: dockerTargetSchema,
  ...cloudTargetFields,
  natsConnectionName: z.string().trim().default(''),
  concurrency: z.number().int().min(1).max(10_000).default(1),
  perInstanceRate: z.number().positive().optional(),
});
export type WorkerConfig = z.infer<typeof workerConfigSchema>;

export const workerSecretSchema = z.object({
  kubeToken: z.string().optional(),
  kubeKey: z.string().optional(),
  dockerKey: z.string().optional(),
});
export type WorkerSecret = z.infer<typeof workerSecretSchema>;

/** Anything reachable at an address: an HTTP(S) health check or a TCP port, with the certificate's expiry for HTTPS. */
export const ENDPOINT_METHODS = ['GET', 'HEAD'] as const;
/** `https://api.example.com/health` or `tcp://db:5432`: one known scheme, a real host, and a port for TCP. */
export function isEndpointAddress(value: string): boolean {
  if (!/^(https?|tcp):\/\//i.test(value) || /^[a-z]+:\/\/[a-z]+:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    if (!url.hostname || /\s/.test(value)) return false;
    return url.protocol === 'tcp:' ? Boolean(url.port) : true;
  } catch {
    return false;
  }
}

export const endpointConfigSchema = z.object({
  target: z
    .string()
    .trim()
    .min(1)
    .refine(isEndpointAddress, { message: 'An address is http://, https:// or tcp://host:port, with one scheme and a host' }),
  method: z.enum(ENDPOINT_METHODS).default('GET'),
  expectStatus: z.string().trim().default('200-399'),
  bodyContains: z.string().default(''),
  timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
  slowMs: z.number().int().min(1).max(60_000).default(1_000),
  headers: z.array(z.object({ name: z.string().trim().min(1), value: z.string() })).default([]),
  auth: httpAuthSchema.default(HTTP_AUTH_DEFAULT),
  tls: tlsSchema.default(TLS_DEFAULT),
});
export type EndpointConfig = z.infer<typeof endpointConfigSchema>;

export const endpointSecretSchema = z.object({
  password: z.string().optional(),
  token: z.string().optional(),
  header: z.string().optional(),
  key: z.string().optional(),
});
export type EndpointSecret = z.infer<typeof endpointSecretSchema>;

/** `redis://host:6379` or `rediss://host:6380` for TLS; the port defaults to 6379. */
export function isRedisAddress(value: string): boolean {
  if (!/^rediss?:\/\/[^\s/?#]+$/i.test(value.replace(/\/$/, ''))) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.pathname.replace('/', '') && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Where a Redis runs, as far as reading it goes. Anything that speaks the Redis protocol —
 * on a VM, in Docker or Kubernetes, on another cloud, Valkey or a compatible server — is
 * read directly with PING and INFO. A managed service is also read through its provider:
 * the instance itself (tier, state, maintenance) and the provider's metrics, which work
 * even where wizmoni cannot reach the server's private address. A new provider is a new
 * value here and its reader in `services/`.
 */
export const REDIS_PLATFORMS = ['self_managed', 'gcp_memorystore', 'aws_elasticache', 'azure_redis'] as const;
export type RedisPlatform = (typeof REDIS_PLATFORMS)[number];

export const redisConfigSchema = z
  .object({
    platform: z.enum(REDIS_PLATFORMS).default('self_managed'),
    address: z
      .string()
      .trim()
      .refine((value) => !value || isRedisAddress(value), { message: 'An address is redis://host:port or rediss://host:port, with no user or password in it' })
      .default(''),
    username: z.string().trim().default(''),
    tls: tlsSchema.default(TLS_DEFAULT),
    timeoutMs: z.number().int().min(100).max(30_000).default(3_000),
    memorystore: z
      .object({
        project: z.string().trim().default(''),
        region: z.string().trim().default(''),
        instance: z.string().trim().default(''),
      })
      .default({ project: '', region: '', instance: '' }),
    ...serverHostFields,
  })
  .refine((config) => config.platform !== 'self_managed' || Boolean(config.address), { message: 'A self-managed Redis needs an address', path: ['address'] })
  .refine((config) => config.platform !== 'aws_elasticache' || Boolean(config.aws?.name), { message: 'An ElastiCache cache needs its name', path: ['aws'] })
  .refine((config) => config.platform !== 'azure_redis' || Boolean(config.azure?.group && config.azure.name), { message: 'An Azure Redis needs its resource group and name', path: ['azure'] })
  .refine((config) => config.platform !== 'gcp_memorystore' || Boolean(config.memorystore.project && config.memorystore.region && config.memorystore.instance), {
    message: 'A Memorystore instance needs its project, region and instance ID',
    path: ['memorystore'],
  });
export type RedisConfig = z.infer<typeof redisConfigSchema>;

export const redisSecretSchema = z.object({
  password: z.string().optional(),
  key: z.string().optional(),
});
export type RedisSecret = z.infer<typeof redisSecretSchema>;

/**
 * A ClickHouse server, read over its HTTP interface (8123, or 8443 with TLS) with the user and
 * password wizmoni is given; a read-only user (`readonly = 1` or a profile that allows SELECT
 * on `system.*`) is enough for everything but native backups. `cluster` names the server's own
 * ClickHouse cluster when its replicated tables should be read across replicas.
 */
export const clickhouseConfigSchema = z.object({
  url: z
    .string()
    .trim()
    .refine((value) => isHttpAddress(value), { message: 'A ClickHouse address is http:// or https:// with a host, such as http://clickhouse:8123' }),
  username: z.string().trim().default('default'),
  database: z.string().trim().default('default'),
  tls: tlsSchema.default(TLS_DEFAULT),
  timeoutMs: z.number().int().min(500).max(60_000).default(8_000),
  cluster: z.string().trim().default(''),
  ...serverHostFields,
});
export type ClickHouseConfig = z.infer<typeof clickhouseConfigSchema>;

export const clickhouseSecretSchema = z.object({
  password: z.string().optional(),
  key: z.string().optional(),
});
export type ClickHouseSecret = z.infer<typeof clickhouseSecretSchema>;

export const POSTGRES_SSL_MODES = ['disable', 'prefer', 'require', 'verify-full'] as const;
export type PostgresSslMode = (typeof POSTGRES_SSL_MODES)[number];

export const postgresConfigSchema = z.object({
  address: z
    .string()
    .trim()
    .min(1)
    .refine((value) => !/[\s/]/.test(value), { message: 'A PostgreSQL host is a name or an address without a scheme, such as db.internal or 10.0.0.5' }),
  port: z.number().int().min(1).max(65_535).default(5432),
  database: z.string().trim().min(1).default('postgres'),
  username: z.string().trim().min(1).default('postgres'),
  sslMode: z.enum(POSTGRES_SSL_MODES).default('prefer'),
  tls: tlsSchema.default(TLS_DEFAULT),
  timeoutMs: z.number().int().min(500).max(60_000).default(8_000),
  ...serverHostFields,
});
export type PostgresConfig = z.infer<typeof postgresConfigSchema>;

export const postgresSecretSchema = z.object({
  password: z.string().optional(),
  key: z.string().optional(),
});
export type PostgresSecret = z.infer<typeof postgresSecretSchema>;

/**
 * Servers of one kind that work as one system: three NATS servers of one JetStream cluster,
 * a Redis primary and its replicas, ClickHouse replicas. The members are resources of their
 * own (their CPU, disk and restarts stay theirs); the cluster reads what they share — streams,
 * consumers, replication, the real client load — once, from the member that leads it.
 * `quorum` is how many members must be up for it to work; empty means a majority.
 */
export const clusterConfigSchema = z.object({
  memberKind: z.enum(CLUSTERABLE_KINDS),
  quorum: z.number().int().min(1).max(64).nullable().default(null),
  note: z.string().trim().max(200).default(''),
  entryStreams: z.array(z.string().trim().min(1).max(255)).max(50).default([]),
});
export type ClusterConfig = z.infer<typeof clusterConfigSchema>;

export const clusterSecretSchema = z.object({});
export type ClusterSecret = z.infer<typeof clusterSecretSchema>;

/** The platforms that serve HTTP; a worker pool and a job take no requests. */
export const API_PLATFORMS = ['none', 'cloud_run_service', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service', 'kubernetes', 'docker'] as const;
export type ApiPlatform = (typeof API_PLATFORMS)[number];

/** `https://api.example.com/health`: an HTTP or HTTPS address with a host. */
export function isHttpAddress(value: string): boolean {
  return /^https?:\/\//i.test(value) && isEndpointAddress(value);
}

/** The API's own health check, called from where wizmoni runs; an empty address means none. */
export const apiHealthSchema = z.object({
  target: z
    .string()
    .trim()
    .refine((value) => !value || isHttpAddress(value), { message: 'A health check address is http:// or https:// with a host' })
    .default(''),
  method: z.enum(ENDPOINT_METHODS).default('GET'),
  expectStatus: z.string().trim().default('200-399'),
  bodyContains: z.string().default(''),
  timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
  headers: z.array(z.object({ name: z.string().trim().min(1), value: z.string() })).default([]),
  auth: httpAuthSchema.default(HTTP_AUTH_DEFAULT),
  tls: tlsSchema.default(TLS_DEFAULT),
});
export type ApiHealthConfig = z.infer<typeof apiHealthSchema>;
export const API_HEALTH_DEFAULT: ApiHealthConfig = {
  target: '',
  method: 'GET',
  expectStatus: '200-399',
  bodyContains: '',
  timeoutMs: 5_000,
  headers: [],
  auth: HTTP_AUTH_DEFAULT,
  tls: TLS_DEFAULT,
};

/**
 * A service that answers requests: where it runs, how to check it from outside, and the
 * targets its traffic is judged by — the 95th percentile latency and the share of 5xx
 * answers. Cloud Run reports requests, latency and concurrency itself; elsewhere a
 * concurrency limit can be given by hand.
 */
export const apiConfigSchema = z.object({
  platform: z.enum(API_PLATFORMS).default('none'),
  cloudRun: cloudRunTargetSchema,
  kubernetes: kubernetesTargetSchema,
  docker: dockerTargetSchema,
  ...cloudTargetFields,
  natsConnectionName: z.string().trim().default(''),
  health: apiHealthSchema.default(API_HEALTH_DEFAULT),
  latencyMs: z.number().int().min(1).max(600_000).default(2_000),
  errorPct: z.number().min(0.01).max(100).default(1),
  concurrency: z.number().int().min(1).max(100_000).optional(),
  perInstanceRate: z.number().positive().optional(),
});
export type ApiConfig = z.infer<typeof apiConfigSchema>;

export const apiSecretSchema = z.object({
  kubeToken: z.string().optional(),
  kubeKey: z.string().optional(),
  dockerKey: z.string().optional(),
  healthPassword: z.string().optional(),
  healthToken: z.string().optional(),
  healthHeader: z.string().optional(),
  healthKey: z.string().optional(),
});
export type ApiSecret = z.infer<typeof apiSecretSchema>;

export const MACHINE_HOSTS = ['agent', ...VM_HOSTS] as const;
export type MachineHost = (typeof MACHINE_HOSTS)[number];

/** A machine: one the agent runs on, which also sees its disks and containers, or a cloud's virtual machine, read through that cloud. */
export const machineConfigSchema = z
  .object({
    host: z.enum(MACHINE_HOSTS).optional(),
    address: z.string().trim().default(''),
    gce: gceTargetSchema.optional(),
    ...cloudTargetFields,
  })
  .refine((config) => (config.host ?? 'agent') !== 'agent' || isAgentAddress(config.address), { message: 'A machine is read through the agent that runs on it', path: ['address'] })
  .refine((config) => config.host !== 'gce' || Boolean(config.gce?.project && config.gce.zone && config.gce.instance), { message: 'A Compute Engine VM needs its project, zone and name', path: ['gce'] })
  .refine((config) => config.host !== 'aws_ec2' || Boolean(config.aws?.name), { message: 'An EC2 instance needs its id or its Name tag', path: ['aws'] })
  .refine((config) => config.host !== 'azure_vm' || Boolean(config.azure?.group && config.azure.name), { message: 'An Azure virtual machine needs its resource group and name', path: ['azure'] });
export type MachineConfig = z.infer<typeof machineConfigSchema>;

export const machineSecretSchema = z.object({});
export type MachineSecret = z.infer<typeof machineSecretSchema>;

export const WEB_FRAMEWORKS = ['nextjs', 'react', 'vue', 'nuxt', 'angular', 'svelte', 'astro', 'remix', 'gatsby', 'static', 'other'] as const;
export type WebFramework = (typeof WEB_FRAMEWORKS)[number];

const webAddress = z
  .string()
  .trim()
  .refine((value) => !value || isHttpAddress(value), { message: 'An address is http:// or https:// with a host' });

export const PAGE_PATH = /^\/[^\s]{0,299}$/;

export const webappConfigSchema = apiConfigSchema.extend({
  framework: z.enum(['auto', ...WEB_FRAMEWORKS]).default('auto'),
  url: webAddress.default(''),
  pages: z.array(z.string().trim().regex(PAGE_PATH, { message: 'A page is a path that starts with /' })).max(20).default([]),
  slowMs: z.number().int().min(50).max(60_000).default(2_000),
  assets: z.boolean().default(true),
  budgetKb: z.number().int().min(50).max(50_000).default(1_500),
});
export type WebappConfig = z.infer<typeof webappConfigSchema>;
export const webappSecretSchema = apiSecretSchema;
export type WebappSecret = ApiSecret;

export const PROXY_ENGINES = ['nginx', 'nginx_plus', 'traefik', 'caddy', 'haproxy', 'envoy', 'apache', 'other'] as const;
export type ProxyEngine = (typeof PROXY_ENGINES)[number];

export const proxySiteSchema = z.object({
  url: z
    .string()
    .trim()
    .refine((value) => isHttpAddress(value), { message: 'A site is http:// or https:// with a host' }),
  expectStatus: z.string().trim().default('200-399'),
});
export type ProxySite = z.infer<typeof proxySiteSchema>;

export const proxyConfigSchema = z.object({
  engine: z.enum(PROXY_ENGINES).default('nginx'),
  statusUrl: webAddress.default(''),
  statusAuth: httpAuthSchema.default(HTTP_AUTH_DEFAULT),
  statusTls: tlsSchema.default(TLS_DEFAULT),
  sites: z.array(proxySiteSchema).max(30).default([]),
  siteTls: tlsSchema.default(TLS_DEFAULT),
  accessLog: z.boolean().default(true),
  timeoutMs: z.number().int().min(100).max(60_000).default(5_000),
  latencyMs: z.number().int().min(1).max(600_000).default(2_000),
  errorPct: z.number().min(0.01).max(100).default(1),
  ...serverHostFields,
});
export type ProxyConfig = z.infer<typeof proxyConfigSchema>;

const platformSecretFields = {
  kubeToken: z.string().optional(),
  kubeKey: z.string().optional(),
  dockerKey: z.string().optional(),
};

export const proxySecretSchema = z.object({
  password: z.string().optional(),
  token: z.string().optional(),
  header: z.string().optional(),
  key: z.string().optional(),
  ...platformSecretFields,
});
export type ProxySecret = z.infer<typeof proxySecretSchema>;

export const ZITADEL_HOSTINGS = ['self_hosted', 'cloud'] as const;
export type ZitadelHosting = (typeof ZITADEL_HOSTINGS)[number];

export const zitadelConfigSchema = z.object({
  hosting: z.enum(ZITADEL_HOSTINGS).default('self_hosted'),
  url: z
    .string()
    .trim()
    .refine((value) => isHttpAddress(value), { message: 'A ZITADEL address is http:// or https:// with a host, such as https://auth.example.com' }),
  internalUrl: webAddress.default(''),
  metrics: z.boolean().default(true),
  tls: tlsSchema.default(TLS_DEFAULT),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  ...serverHostFields,
});
export type ZitadelConfig = z.infer<typeof zitadelConfigSchema>;

export const zitadelSecretSchema = z.object({
  token: z.string().optional(),
  key: z.string().optional(),
  ...platformSecretFields,
});
export type ZitadelSecret = z.infer<typeof zitadelSecretSchema>;

export const STACK_TEMPLATES = ['zitadel', 'keycloak', 'custom'] as const;
export type StackTemplate = (typeof STACK_TEMPLATES)[number];

export const stackConfigSchema = z.object({
  template: z.enum(STACK_TEMPLATES).default('custom'),
  note: z.string().trim().max(200).default(''),
  optional: z.array(z.string()).max(100).default([]),
});
export type StackConfig = z.infer<typeof stackConfigSchema>;

export const stackSecretSchema = z.object({});
export type StackSecret = z.infer<typeof stackSecretSchema>;

export const HTTP_KINDS = ['api', 'webapp'] as const;
export type HttpKind = (typeof HTTP_KINDS)[number];

export function servesHttp(kind: string): kind is HttpKind {
  return kind === 'api' || kind === 'webapp';
}

export const PLATFORM_KINDS = ['worker', 'api', 'webapp'] as const;
export type PlatformKind = (typeof PLATFORM_KINDS)[number];

export function runsOnPlatform(kind: string): kind is PlatformKind {
  return kind === 'worker' || kind === 'api' || kind === 'webapp';
}

const ABILITIES: Record<WorkerPlatform, { scale: boolean; resize: boolean }> = {
  none: { scale: false, resize: false },
  cloud_run_service: { scale: true, resize: true },
  cloud_run_worker_pool: { scale: true, resize: true },
  cloud_run_job: { scale: false, resize: false },
  aws_ecs: { scale: true, resize: true },
  aws_ecs_task: { scale: false, resize: false },
  aws_lambda: { scale: false, resize: true },
  azure_container_app: { scale: true, resize: true },
  azure_container_job: { scale: false, resize: false },
  azure_app_service: { scale: true, resize: true },
  kubernetes: { scale: true, resize: true },
  docker: { scale: true, resize: false },
};

/** Whether the number of instances can be set: a job runs as executions, and a function gets as many as there are calls. */
export function canScale(platform: string | null | undefined): boolean {
  return ABILITIES[platform as WorkerPlatform]?.scale ?? false;
}

/** Whether the size of an instance can be set: a job and a compose service are sized in their own definition. */
export function canResize(platform: string | null | undefined): boolean {
  return ABILITIES[platform as WorkerPlatform]?.resize ?? false;
}

export const UNSTACKABLE_KINDS: readonly ResourceKind[] = ['stack', 'machine'];

export type ResourceConfig = NatsConfig | RedisConfig | ClickHouseConfig | PostgresConfig | WorkerConfig | ApiConfig | WebappConfig | ProxyConfig | ZitadelConfig | EndpointConfig | MachineConfig | ClusterConfig | StackConfig;
export type ResourceSecret = NatsSecret | RedisSecret | ClickHouseSecret | PostgresSecret | WorkerSecret | ApiSecret | ProxySecret | ZitadelSecret | EndpointSecret | MachineSecret | ClusterSecret | StackSecret;

export function configSchemaFor(kind: ResourceKind) {
  switch (kind) {
    case 'nats':
      return natsConfigSchema;
    case 'redis':
      return redisConfigSchema;
    case 'clickhouse':
      return clickhouseConfigSchema;
    case 'postgres':
      return postgresConfigSchema;
    case 'cluster':
      return clusterConfigSchema;
    case 'worker':
      return workerConfigSchema;
    case 'api':
      return apiConfigSchema;
    case 'webapp':
      return webappConfigSchema;
    case 'proxy':
      return proxyConfigSchema;
    case 'zitadel':
      return zitadelConfigSchema;
    case 'stack':
      return stackConfigSchema;
    case 'endpoint':
      return endpointConfigSchema;
    case 'machine':
      return machineConfigSchema;
    default:
      return assertNever(kind);
  }
}

export function secretSchemaFor(kind: ResourceKind) {
  switch (kind) {
    case 'nats':
      return natsSecretSchema;
    case 'redis':
      return redisSecretSchema;
    case 'clickhouse':
      return clickhouseSecretSchema;
    case 'postgres':
      return postgresSecretSchema;
    case 'cluster':
      return clusterSecretSchema;
    case 'worker':
      return workerSecretSchema;
    case 'api':
      return apiSecretSchema;
    case 'webapp':
      return webappSecretSchema;
    case 'proxy':
      return proxySecretSchema;
    case 'zitadel':
      return zitadelSecretSchema;
    case 'stack':
      return stackSecretSchema;
    case 'endpoint':
      return endpointSecretSchema;
    case 'machine':
      return machineSecretSchema;
    default:
      return assertNever(kind);
  }
}

export function parseConfig(kind: ResourceKind, value: unknown): ResourceConfig {
  return configSchemaFor(kind).parse(value);
}

export function configIssue(kind: ResourceKind, value: unknown): string | null {
  const result = configSchemaFor(kind).safeParse(value);
  if (result.success) return null;
  const issue = result.error.issues[0];
  const path = issue?.path.map(String).join('.') ?? '';
  return path ? `${path}: ${issue?.message ?? ''}` : (issue?.message ?? 'invalid');
}

/** Secret fields a kind accepts, so a form can send only what changed and keep the rest. */
export const SECRET_FIELDS: Record<ResourceKind, readonly string[]> = {
  nats: Object.keys(natsSecretSchema.shape),
  redis: Object.keys(redisSecretSchema.shape),
  clickhouse: Object.keys(clickhouseSecretSchema.shape),
  postgres: Object.keys(postgresSecretSchema.shape),
  cluster: [],
  worker: Object.keys(workerSecretSchema.shape),
  api: Object.keys(apiSecretSchema.shape),
  webapp: Object.keys(webappSecretSchema.shape),
  proxy: Object.keys(proxySecretSchema.shape),
  zitadel: Object.keys(zitadelSecretSchema.shape),
  endpoint: Object.keys(endpointSecretSchema.shape),
  machine: [],
  stack: [],
};

/** A resource may change kind only within its role, where its relations stay valid: a service modelled as a worker can become an API. */
export function canSwitchKind(from: ResourceKind, to: ResourceKind): boolean {
  if (from === to) return true;
  if (from === 'cluster' || to === 'cluster') return false;
  return KIND_ROLE[from] === 'service' && KIND_ROLE[to] === 'service';
}

/** Stored secrets with new values laid over them; an empty value keeps what was stored, a cleared field removes it. */
export function mergeSecret(stored: Record<string, string | undefined>, patch: Record<string, string | undefined>, clear: string[] = []): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored)) if (value) next[key] = value;
  for (const [key, value] of Object.entries(patch)) if (value) next[key] = value;
  for (const key of clear) delete next[key];
  return next;
}

/**
 * A service draining a NATS consumer (`mode: durable`) or listening on a subject with a
 * plain subscription (`mode: core`), where the stream it reads from is named so its rate
 * is known.
 */
export const consumesConfigSchema = z.object({
  mode: z.enum(['durable', 'core']).default('durable'),
  stream: z.string().trim().min(1),
  consumer: z.string().trim().default(''),
  subject: z.string().trim().default(''),
});
export type ConsumesConfig = z.infer<typeof consumesConfigSchema>;

/** A service publishing subjects that land in a stream. */
export const producesConfigSchema = z.object({
  stream: z.string().trim().min(1),
  subjects: z.array(z.string().trim()).default([]),
});
export type ProducesConfig = z.infer<typeof producesConfigSchema>;

/** A service calling an endpoint or another service; the note says what for. */
export const callsConfigSchema = z.object({
  note: z.string().trim().max(200).default(''),
});
export type CallsConfig = z.infer<typeof callsConfigSchema>;

/** A service using a store: a cache, a session store, a lock or a queue; the note says what for. */
export const usesConfigSchema = z.object({
  note: z.string().trim().max(200).default(''),
});
export type UsesConfig = z.infer<typeof usesConfigSchema>;

/**
 * Anything that needs another resource to work without one of the relations above saying how:
 * an endpoint in front of an API, a server on a disk or behind a proxy. Down there means a
 * problem here; the note says why.
 */
export const dependsConfigSchema = z.object({
  note: z.string().trim().max(200).default(''),
});
export type DependsConfig = z.infer<typeof dependsConfigSchema>;

export type RelationConfig = ConsumesConfig | ProducesConfig | CallsConfig | UsesConfig | DependsConfig;

export interface RelationShape {
  id: string;
  kind: RelationKind;
  fromId: string;
  toId: string;
  config: RelationConfig;
}

export function relationSchemaFor(kind: RelationKind) {
  switch (kind) {
    case 'consumes':
      return consumesConfigSchema;
    case 'produces':
      return producesConfigSchema;
    case 'calls':
      return callsConfigSchema;
    case 'uses':
      return usesConfigSchema;
    case 'depends':
      return dependsConfigSchema;
    default:
      return assertNever(kind);
  }
}

export function parseRelationConfig(kind: RelationKind, value: unknown): RelationConfig {
  return relationSchemaFor(kind).parse(value);
}

/**
 * The relations one kind may start towards another, read from their traits: what the first
 * starts and the second accepts. Clusters are passed as the kind they group.
 */
export function relationKindsBetween(from: MemberKind, to: MemberKind): RelationKind[] {
  const accepts = new Set(KIND_TRAITS[to].accepts);
  return KIND_TRAITS[from].starts.filter((kind) => accepts.has(kind));
}

/** The channel a relation reads or writes on its hub, when it has one: a NATS stream today. */
export function relationChannel(shape: Pick<RelationShape, 'kind' | 'config'>): string | null {
  return shape.kind === 'consumes' || shape.kind === 'produces' ? (shape.config as ConsumesConfig | ProducesConfig).stream : null;
}
