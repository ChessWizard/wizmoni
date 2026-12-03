import { z } from 'zod';

/**
 * The resource types wizmoni can watch and how they fit together. A new type adds its schema
 * and role here, a collector, a deriver, rules and a screen; every exhaustive switch over
 * `ResourceKind` that does not handle it fails to compile, which lists what is left to do.
 */
export const RESOURCE_KINDS = ['nats', 'redis', 'worker', 'api', 'endpoint'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export function isResourceKind(value: string): value is ResourceKind {
  return (RESOURCE_KINDS as readonly string[]).includes(value);
}

/**
 * Where a kind sits in a topology: hubs carry channels, services read and write them, call
 * endpoints and other services, and use stores such as a cache or a database.
 */
export type KindRole = 'hub' | 'service' | 'endpoint' | 'store';

export const KIND_ROLE: Record<ResourceKind, KindRole> = {
  nats: 'hub',
  redis: 'store',
  worker: 'service',
  api: 'service',
  endpoint: 'endpoint',
};

export const DEFAULT_INTERVAL_SEC: Record<ResourceKind, number> = {
  nats: 10,
  redis: 10,
  worker: 30,
  api: 30,
  endpoint: 30,
};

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

export const NATS_HOSTS = ['gce', 'docker', 'kubernetes', 'other'] as const;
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
  host: z.enum(NATS_HOSTS).default('other'),
  gce: z
    .object({
      project: z.string().trim().default(''),
      zone: z.string().trim().default(''),
      disks: z.array(z.string().trim()).default([]),
    })
    .default({ project: '', zone: '', disks: [] }),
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

export const WORKER_PLATFORMS = ['none', 'cloud_run_service', 'cloud_run_worker_pool', 'kubernetes', 'docker'] as const;
export type WorkerPlatform = (typeof WORKER_PLATFORMS)[number];

export const KUBERNETES_WORKLOADS = ['deployment', 'statefulset'] as const;

/** Where a service runs, read the same way whatever the service does: a Cloud Run service or worker pool, a Kubernetes workload, a Docker container. */
const cloudRunTargetSchema = z
  .object({
    project: z.string().trim().default(''),
    region: z.string().trim().default(''),
    name: z.string().trim().default(''),
  })
  .default({ project: '', region: '', name: '' });

const kubernetesTargetSchema = z
  .object({
    apiUrl: z.string().trim().default(''),
    namespace: z.string().trim().default('default'),
    workload: z.enum(KUBERNETES_WORKLOADS).default('deployment'),
    name: z.string().trim().default(''),
    container: z.string().trim().default(''),
    tls: tlsSchema.default(TLS_DEFAULT),
  })
  .default({ apiUrl: '', namespace: 'default', workload: 'deployment', name: '', container: '', tls: TLS_DEFAULT });

const dockerTargetSchema = z
  .object({
    host: z.string().trim().default(''),
    socketPath: z.string().trim().default('/var/run/docker.sock'),
    container: z.string().trim().default(''),
    composeProject: z.string().trim().default(''),
    composeService: z.string().trim().default(''),
    composeFile: z.string().trim().default(''),
    tls: tlsSchema.default(TLS_DEFAULT),
  })
  .default({ host: '', socketPath: '/var/run/docker.sock', container: '', composeProject: '', composeService: '', composeFile: '', tls: TLS_DEFAULT });

export const workerConfigSchema = z.object({
  platform: z.enum(WORKER_PLATFORMS).default('none'),
  cloudRun: cloudRunTargetSchema,
  kubernetes: kubernetesTargetSchema,
  docker: dockerTargetSchema,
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
export const REDIS_PLATFORMS = ['self_managed', 'gcp_memorystore'] as const;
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
  })
  .refine((config) => config.platform !== 'self_managed' || Boolean(config.address), { message: 'A self-managed Redis needs an address', path: ['address'] })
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

/** The platforms that serve HTTP; a Cloud Run worker pool takes no requests. */
export const API_PLATFORMS = ['none', 'cloud_run_service', 'kubernetes', 'docker'] as const;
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
  natsConnectionName: z.string().trim().default(''),
  health: apiHealthSchema.default(API_HEALTH_DEFAULT),
  latencyMs: z.number().int().min(1).max(600_000).default(2_000),
  errorPct: z.number().min(0.01).max(100).default(1),
  concurrency: z.number().int().min(1).max(100_000).optional(),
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

export type ResourceConfig = NatsConfig | RedisConfig | WorkerConfig | ApiConfig | EndpointConfig;
export type ResourceSecret = NatsSecret | RedisSecret | WorkerSecret | ApiSecret | EndpointSecret;

export function configSchemaFor(kind: ResourceKind) {
  switch (kind) {
    case 'nats':
      return natsConfigSchema;
    case 'redis':
      return redisConfigSchema;
    case 'worker':
      return workerConfigSchema;
    case 'api':
      return apiConfigSchema;
    case 'endpoint':
      return endpointConfigSchema;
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
    case 'worker':
      return workerSecretSchema;
    case 'api':
      return apiSecretSchema;
    case 'endpoint':
      return endpointSecretSchema;
    default:
      return assertNever(kind);
  }
}

export function parseConfig(kind: ResourceKind, value: unknown): ResourceConfig {
  return configSchemaFor(kind).parse(value);
}

/** Secret fields a kind accepts, so a form can send only what changed and keep the rest. */
export const SECRET_FIELDS: Record<ResourceKind, readonly string[]> = {
  nats: Object.keys(natsSecretSchema.shape),
  redis: Object.keys(redisSecretSchema.shape),
  worker: Object.keys(workerSecretSchema.shape),
  api: Object.keys(apiSecretSchema.shape),
  endpoint: Object.keys(endpointSecretSchema.shape),
};

/** A resource may change kind only within its role, where its relations stay valid: a service modelled as a worker can become an API. */
export function canSwitchKind(from: ResourceKind, to: ResourceKind): boolean {
  return from === to || (KIND_ROLE[from] === 'service' && KIND_ROLE[to] === 'service');
}

/** Stored secrets with new values laid over them; an empty value keeps what was stored, a cleared field removes it. */
export function mergeSecret(stored: Record<string, string | undefined>, patch: Record<string, string | undefined>, clear: string[] = []): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(stored)) if (value) next[key] = value;
  for (const [key, value] of Object.entries(patch)) if (value) next[key] = value;
  for (const key of clear) delete next[key];
  return next;
}

export const RELATION_KINDS = ['consumes', 'produces', 'calls', 'uses'] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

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

export type RelationConfig = ConsumesConfig | ProducesConfig | CallsConfig | UsesConfig;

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
    default:
      return assertNever(kind);
  }
}

export function parseRelationConfig(kind: RelationKind, value: unknown): RelationConfig {
  return relationSchemaFor(kind).parse(value);
}

/** The relations one kind may start towards another, decided by their roles, not their names. */
export function relationKindsBetween(from: ResourceKind, to: ResourceKind): RelationKind[] {
  if (KIND_ROLE[from] !== 'service') return [];
  switch (KIND_ROLE[to]) {
    case 'hub':
      return ['consumes', 'produces'];
    case 'endpoint':
    case 'service':
      return ['calls'];
    case 'store':
      return ['uses'];
    default:
      return [];
  }
}

/** The channel a relation reads or writes on its hub, when it has one: a NATS stream today. */
export function relationChannel(shape: Pick<RelationShape, 'kind' | 'config'>): string | null {
  return shape.kind === 'consumes' || shape.kind === 'produces' ? (shape.config as ConsumesConfig | ProducesConfig).stream : null;
}
