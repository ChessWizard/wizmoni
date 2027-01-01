import type { ApiView } from '@/core/apis/derive';
import type { ClickHouseDerived } from '@/core/clickhouse/derive';
import type { PostgresDerived } from '@/core/postgres/derive';
import type { ClusterDerived } from '@/core/clusters/derive';
import type { EndpointDerived } from '@/core/endpoints/derive';
import { fullestDisk, troubledContainers } from '@/core/machines/derive';
import type { NatsDerived } from '@/core/nats/derive';
import type { ProxyDerived } from '@/core/proxies/derive';
import { downPools } from '@/core/proxies/derive';
import type { RedisDerived } from '@/core/redis/derive';
import type { ApiConfig, CallsConfig, ClusterConfig, ConsumesConfig, DependsConfig, ProducesConfig, RelationShape, ResourceKind, UsesConfig, WorkerConfig } from '@/core/resources/kinds';
import { assertNever, isResourceKind, runsOnPlatform, shownPlatform } from '@/core/resources/kinds';
import type { ResourceDerived } from '@/core/resources/derived';
import type { WorkerDerived } from '@/core/workers/derive';
import type { ZitadelDerived } from '@/core/zitadel/derive';
import type { ResourceInput } from '@/core/system/adapters';
import { buildModel } from '@/core/system/adapters';
import type { NodeStatus, WorkSummary } from '@/core/system/model';
import { workSummary } from '@/core/system/model';
import { prisma } from '@/services/db/client';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import type { PlatformInfo } from '@/core/workers/derive';
import { peekLive } from './cache';

/** What the screens poll: the latest state of resources, shaped for drawing. */
export type LiveStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface ResourceLive {
  id: string;
  name: string;
  kind: ResourceKind;
  status: LiveStatus;
  enabled: boolean;
  intervalSec: number;
  collectedAt: number | null;
  lastSuccessAt: number | null;
  error: string | null;
  latencyMs: number | null;
  derived: ResourceDerived | null;
  /** Where a server runs and how that goes, while the server itself has never answered. */
  place: PlatformInfo | null;
  /** The last values of the keys a resource screen draws as sparklines, oldest first. */
  recent: Record<string, number[]>;
}

export interface ResourceSummary {
  id: string;
  name: string;
  kind: ResourceKind;
  /** For a cluster, the kind of its members. */
  memberKind: string | null;
  /** The cluster this resource is a member of. */
  clusterId: string | null;
  stackId: string | null;
  status: LiveStatus;
  enabled: boolean;
  collectedAt: number | null;
  error: string | null;
  headline: Record<string, number | string | null>;
}

export interface RelationLive {
  id: string;
  kind: 'consumes' | 'produces' | 'calls' | 'uses' | 'depends';
  fromId: string;
  toId: string;
  label: string;
  stream: string | null;
  streamRate: number | null;
  rate: number | null;
  backlog: number | null;
  stalled: boolean;
}

export interface ProjectLive {
  at: number;
  resources: ResourceSummary[];
  relations: RelationLive[];
  findings: { CRIT: number; WARN: number; INFO: number };
  unread: number;
  /** The project's work whatever its resources run on; see workSummary. */
  work: WorkSummary;
  totals: {
    instances: number | null;
    apiInstances: number | null;
    apiRequestRate: number | null;
    storeOps: number | null;
  };
}

const SPARK_POINTS = 40;

/** What is known about a resource now: the live cache when it has run, the last stored state otherwise. */
export async function stateOf(resourceId: string) {
  const live = peekLive(resourceId);
  if (live && (live.collectedAt || live.derived)) {
    return {
      status: live.status as LiveStatus,
      derived: live.derived,
      collectedAt: live.collectedAt,
      lastSuccessAt: live.lastSuccessAt,
      error: live.error,
      latencyMs: live.latencyMs,
      history: live.history,
    };
  }
  const row = await prisma.resourceState.findUnique({ where: { resourceId } });
  return {
    status: (row?.status ?? 'UNKNOWN') as LiveStatus,
    derived: (row?.derived ?? null) as ResourceDerived | null,
    collectedAt: row?.lastCollectedAt?.getTime() ?? null,
    lastSuccessAt: row?.lastSuccessAt?.getTime() ?? null,
    error: row?.lastError ?? null,
    latencyMs: row?.latencyMs ?? null,
    history: [],
  };
}

function sparkKeys(derived: ResourceDerived | null): string[] {
  if (!derived) return [];
  if (derived.kind === 'endpoint') return ['endpoint.latency_ms', 'endpoint.up'];
  if (derived.kind === 'machine') return ['machine.cpu_pct', 'machine.mem_pct', 'machine.disk_pct', 'machine.load'];
  if (derived.kind === 'redis') {
    return ['redis.ops_rate', 'redis.mem_pct', 'redis.mem_used', 'redis.hit_ratio', 'redis.latency_ms', 'redis.clients', 'redis.evicted_rate', 'redis.cpu', 'redis.keys', 'redis.net_in_rate'];
  }
  if (derived.kind === 'proxy') return ['px.request_rate', 'px.error_pct', 'px.latency_p95', 'px.connections', 'px.out_bytes_rate', 'px.clients', 'px.status_ms', 'platform.cpu', 'platform.memory', ...derived.sites.slice(0, 30).map((site) => `px.site.${site.url}.latency_ms`)];
  if (derived.kind === 'zitadel') return ['zt.latency_ms', 'zt.request_rate', 'zt.error_pct', 'zt.request_p95_ms', 'zt.logins', 'zt.logins_failed', 'zt.projection_lag_sec', 'zt.pool_used', 'zt.memory_bytes', 'zt.cpu', 'zt.event_rate', 'zt.users', 'zt.sessions'];
  if (derived.kind === 'stack') return ['stack.up', 'stack.down'];
  if (derived.kind === 'api' || derived.kind === 'webapp') {
    return [
      ...(derived.kind === 'webapp' ? ['web.latency_ms', 'web.assets_bytes', 'web.pages_down', ...(derived.web?.pages ?? []).map((page) => `web.page.${page.path}.latency_ms`)] : []),
      'api.request_rate',
      'api.error_pct',
      'api.latency_p95',
      'api.latency_mean',
      'api.instances',
      'api.concurrency_pct',
      'health.latency_ms',
      'platform.cpu',
      'platform.memory',
      ...derived.produces.map((item) => `out.${item.relationId}.pub_rate`),
    ];
  }
  if (derived.kind === 'postgres') {
    return [
      'pg.tps',
      'pg.rows_read_rate',
      'pg.rows_written_rate',
      'pg.cache_hit_pct',
      'pg.connections',
      'pg.connections_pct',
      'pg.lock_waits',
      'pg.longest_query_sec',
      'pg.idle_tx_sec',
      'pg.replication_lag_bytes',
      'pg.wal_bytes_rate',
      'pg.temp_bytes_rate',
      'pg.wraparound_pct',
      'pg.latency_ms',
    ];
  }
  if (derived.kind === 'clickhouse') {
    return [
      'ch.query_rate',
      'ch.insert_rate',
      'ch.inserted_rows_rate',
      'ch.read_rows_rate',
      'ch.failed_pct',
      'ch.mean_query_ms',
      'ch.memory_pct',
      'ch.cpu',
      'ch.max_parts',
      'ch.replica_delay',
      'ch.connections',
      'ch.queries_running',
      'ch.latency_ms',
    ];
  }
  if (derived.kind === 'cluster') {
    return [
      'cluster.up',
      'cluster.load_in',
      'cluster.load_out',
      'cluster.internal_in',
      'cluster.internal_out',
      'total.backlog',
      'total.pub_rate',
      'cluster.entry_rate',
      ...derived.members.flatMap((member) => [`member.${member.id}.in`, `member.${member.id}.up`]),
      ...(derived.nats?.streams ?? []).map((stream) => `stream.${stream.name}.pub_rate`),
      ...(derived.nats?.consumers ?? []).flatMap((consumer) => [`consumer.${consumer.key}.backlog`, `consumer.${consumer.key}.ack_rate`]),
    ];
  }
  if (derived.kind === 'nats') {
    return [
      'server.client_in_rate',
      'server.client_out_rate',
      'server.route_in_rate',
      'server.route_out_rate',
      'server.in_msgs_rate',
      'server.out_msgs_rate',
      'server.in_bytes_rate',
      'server.cpu',
      'server.mem',
      'js.storage',
      'total.backlog',
      ...derived.streams.map((stream) => `stream.${stream.name}.pub_rate`),
      ...derived.consumers.flatMap((consumer) => [`consumer.${consumer.key}.backlog`, `consumer.${consumer.key}.ack_rate`]),
    ];
  }
  if (derived.kind !== 'worker') return [];
  return [
    'worker.instances',
    'worker.ack_rate',
    'worker.arrival_rate',
    'worker.backlog',
    'platform.cpu',
    ...derived.consumes.flatMap((item) => [`rel.${item.relationId}.utilization`, `rel.${item.relationId}.ack_rate`]),
  ];
}

export async function resourceLive(resourceId: string): Promise<ResourceLive | null> {
  const resource = await prisma.resource.findUnique({ where: { id: resourceId } });
  if (!resource) return null;
  const state = await stateOf(resourceId);
  const recent: Record<string, number[]> = {};
  const window = state.history.slice(-SPARK_POINTS);
  for (const key of sparkKeys(state.derived)) {
    recent[key] = window.map((frame) => frame.values[key]).filter((value): value is number => typeof value === 'number');
  }
  return {
    id: resource.id,
    name: resource.name,
    kind: isResourceKind(resource.kind) ? resource.kind : 'worker',
    status: state.status,
    enabled: resource.enabled,
    intervalSec: resource.intervalSec,
    collectedAt: state.collectedAt,
    lastSuccessAt: state.lastSuccessAt,
    error: state.error,
    latencyMs: state.latencyMs,
    derived: state.derived,
    place: state.derived ? null : (peekLive(resourceId)?.place ?? null),
    recent,
  };
}

function headline(derived: ResourceDerived | null): Record<string, number | string | null> {
  if (!derived) return {};
  if (derived.kind === 'redis') {
    return {
      version: derived.version,
      role: derived.replication.role,
      opsRate: derived.rates.ops,
      memPct: derived.memory.usedPct,
      memUsed: derived.memory.used,
      hitRatio: derived.rates.hitRatio,
      clients: derived.clients.connected,
      latencyMs: derived.latencyMs,
    };
  }
  if (derived.kind === 'proxy') {
    return {
      engine: derived.engine,
      version: derived.version,
      requestRate: derived.traffic.requestRate,
      errorPct: derived.traffic.errorShare === null ? null : derived.traffic.errorShare * 100,
      p95: derived.traffic.latency.p95,
      connections: derived.connections.active,
      sites: derived.sites.length,
      sitesDown: derived.sites.filter((site) => !site.up).length,
      backendsDown: downPools(derived).reduce((total, pool) => total + pool.down.length, 0),
    };
  }
  if (derived.kind === 'zitadel') {
    return {
      version: derived.version,
      hosting: derived.hosting,
      latencyMs: derived.latencyMs,
      requestRate: derived.traffic.requestRate,
      logins: derived.events?.counts.loginOk ?? (derived.events ? 0 : null),
      loginsFailed: derived.events?.counts.loginFailed ?? (derived.events ? 0 : null),
      users: derived.counts.users,
      lagSec: derived.projections.maxLagSec,
    };
  }
  if (derived.kind === 'stack') return { template: derived.template, up: derived.health.up, size: derived.health.total, down: derived.health.down, degraded: derived.health.degraded };
  if (derived.kind === 'webapp') {
    const [home] = derived.web?.pages ?? [];
    return {
      platform: derived.platform,
      framework: derived.web?.framework ?? null,
      instances: derived.instances,
      requestRate: derived.traffic?.requestRate ?? null,
      errorPct: derived.errorShare === null ? null : derived.errorShare * 100,
      latencyMs: home?.latencyMs ?? derived.health?.latencyMs ?? null,
      pages: derived.web?.pages.length ?? null,
      pagesDown: derived.web ? derived.web.pages.filter((page) => !page.up).length : null,
      assetsKb: derived.web?.assets?.totalKb ?? null,
    };
  }
  if (derived.kind === 'api') {
    return {
      platform: derived.platform,
      instances: derived.instances,
      requestRate: derived.traffic?.requestRate ?? null,
      errorPct: derived.errorShare === null ? null : derived.errorShare * 100,
      p95: derived.traffic?.latency.p95 ?? null,
      healthUp: derived.health ? (derived.health.up ? 1 : 0) : null,
      healthLatencyMs: derived.health?.latencyMs ?? null,
    };
  }
  if (derived.kind === 'machine') {
    return {
      cpuPct: derived.cpuPct,
      memPct: derived.memory.usedPct,
      diskPct: fullestDisk(derived)?.usedPct ?? null,
      containers: derived.containers.filter((container) => container.state === 'running').length,
      troubled: troubledContainers(derived).length,
    };
  }
  if (derived.kind === 'endpoint') {
    return {
      target: derived.target,
      up: derived.up ? 1 : 0,
      latencyMs: derived.latencyMs,
      statusCode: derived.statusCode,
      certDaysLeft: derived.certificate?.daysLeft ?? null,
    };
  }
  if (derived.kind === 'postgres') {
    return {
      version: derived.server.version,
      role: derived.server.role,
      tps: derived.load.tps,
      cacheHit: derived.load.cacheHit,
      connections: derived.connections.total,
      connectionsPct: derived.connections.share === null ? null : derived.connections.share * 100,
      replicationLagBytes: derived.replication.maxLagBytes,
      bytes: derived.storage.bytes,
      latencyMs: derived.server.latencyMs,
    };
  }
  if (derived.kind === 'clickhouse') {
    return {
      version: derived.server.version,
      queryRate: derived.load.queryRate,
      insertedRowsRate: derived.load.insertedRowsRate,
      failedPct: derived.load.failedShare === null ? null : derived.load.failedShare * 100,
      memPct: derived.memory.share,
      maxParts: derived.parts.maxPerPartition,
      replicaDelay: derived.replication.maxDelaySec,
      bytes: derived.storage.bytes,
      latencyMs: derived.server.latencyMs,
    };
  }
  if (derived.kind === 'cluster') {
    return {
      memberKind: derived.memberKind,
      up: derived.health.up,
      size: derived.health.size,
      quorum: derived.health.quorum,
      leader: derived.health.leader,
      inRate: derived.load.inRate,
      outRate: derived.load.outRate,
      internalRate: derived.load.internalInRate,
      pubRate: derived.load.publishedRate,
      processedRate: derived.load.processedRate,
      workRate: derived.load.publishedRate ?? derived.load.inRate,
      unit: derived.load.unit,
      backlog: derived.nats?.totals.backlog ?? null,
      streams: derived.nats?.streams.length ?? null,
      consumers: derived.nats?.consumers.length ?? null,
    };
  }
  if (derived.kind === 'nats') {
    return {
      version: derived.server.version,
      inRate: derived.server.traffic.clientInMsgsRate ?? derived.server.inMsgsRate,
      outRate: derived.server.traffic.clientOutMsgsRate ?? derived.server.outMsgsRate,
      internalRate: derived.server.traffic.routeInMsgsRate,
      cluster: derived.server.clusterName || null,
      pubRate: derived.totals.pubRate,
      processedRate: derived.totals.processedRate,
      workRate: derived.totals.pubRate ?? derived.server.traffic.clientInMsgsRate ?? derived.server.inMsgsRate,
      backlog: derived.totals.backlog,
      storagePct: derived.jetstream.storagePct,
      connections: derived.server.connections,
      streams: derived.streams.length,
      consumers: derived.consumers.length,
    };
  }
  if (derived.kind !== 'worker') return {};
  return {
    platform: derived.platform,
    instances: derived.instances,
    ackRate: derived.throughput.ackRate,
    arrivalRate: derived.throughput.arrivalRate,
    backlog: derived.consumes.length ? derived.throughput.backlog : null,
  };
}

/** Messages a worker must take in during one frame before a silent output stream reads as stalled rather than quiet. */
const STALL_MIN_INPUT = 10;

interface LiveMaps {
  natsById: Map<string, NatsDerived | null>;
  workerById: Map<string, WorkerDerived | null>;
  endpointById: Map<string, EndpointDerived | null>;
  apiById: Map<string, ApiView | null>;
  proxyById: Map<string, ProxyDerived | null>;
  zitadelById: Map<string, ZitadelDerived | null>;
  redisById: Map<string, RedisDerived | null>;
  clickhouseById: Map<string, ClickHouseDerived | null>;
  postgresById: Map<string, PostgresDerived | null>;
  clusterById: Map<string, ClusterDerived | null>;
  statusById: Map<string, LiveStatus>;
}

/** What a store or a cluster of stores serves per second: Redis commands, ClickHouse queries, a cluster's client load. */
function storeRate(id: string, maps: LiveMaps): number | null {
  const redis = maps.redisById.get(id);
  if (redis) return redis.rates.ops;
  const clickhouse = maps.clickhouseById.get(id);
  if (clickhouse) return clickhouse.load.queryRate;
  const postgres = maps.postgresById.get(id);
  if (postgres) return postgres.load.tps;
  const zitadel = maps.zitadelById.get(id);
  if (zitadel) return zitadel.traffic.requestRate;
  return maps.clusterById.get(id)?.load.inRate ?? null;
}

function relationLive(relation: RelationShape, maps: LiveMaps, names: Map<string, string>): RelationLive {
  const { natsById, workerById, endpointById, apiById, proxyById, zitadelById, statusById } = maps;
  if (relation.kind === 'depends') {
    const note = (relation.config as DependsConfig).note;
    return {
      id: relation.id,
      kind: 'depends',
      fromId: relation.fromId,
      toId: relation.toId,
      label: note || (names.get(relation.toId) ?? ''),
      stream: null,
      streamRate: null,
      rate: null,
      backlog: null,
      stalled: statusById.get(relation.toId) === 'DOWN',
    };
  }
  if (relation.kind === 'uses') {
    const note = (relation.config as UsesConfig).note;
    return {
      id: relation.id,
      kind: 'uses',
      fromId: relation.fromId,
      toId: relation.toId,
      label: note || (names.get(relation.toId) ?? ''),
      stream: null,
      streamRate: null,
      rate: storeRate(relation.toId, maps),
      backlog: null,
      stalled: statusById.get(relation.toId) === 'DOWN',
    };
  }
  if (relation.kind === 'calls') {
    const endpoint = endpointById.get(relation.toId) ?? null;
    const health = apiById.get(relation.toId)?.health ?? null;
    const target = endpoint ?? health ?? zitadelById.get(relation.toId) ?? null;
    const note = (relation.config as CallsConfig).note;
    return {
      id: relation.id,
      kind: 'calls',
      fromId: relation.fromId,
      toId: relation.toId,
      label: note || (names.get(relation.toId) ?? ''),
      stream: null,
      streamRate: null,
      rate: proxyById.get(relation.toId)?.traffic.requestRate ?? null,
      backlog: null,
      stalled: Boolean(target && !target.up) || (proxyById.has(relation.toId) && statusById.get(relation.toId) === 'DOWN'),
    };
  }
  const nats = natsById.get(relation.toId) ?? null;
  if (relation.kind === 'produces') {
    const config = relation.config as ProducesConfig;
    const stream = nats?.streams.find((item) => item.name === config.stream);
    const worker = workerById.get(relation.fromId);
    const inputActive = (worker?.throughput.arrivalRate ?? 0) * (nats?.intervalSec ?? 0) >= STALL_MIN_INPUT;
    return {
      id: relation.id,
      kind: 'produces',
      fromId: relation.fromId,
      toId: relation.toId,
      label: config.stream,
      stream: config.stream,
      streamRate: stream?.pubRate ?? null,
      rate: stream?.pubRate ?? null,
      backlog: null,
      stalled: Boolean(stream && !stream.isDlq && inputActive && stream.pubRate === 0 && worker && worker.consumes.length > 0),
    };
  }
  const config = relation.config as ConsumesConfig;
  const consumer = config.mode === 'durable' ? nats?.consumers.find((item) => item.stream === config.stream && item.name === config.consumer) : undefined;
  const stream = nats?.streams.find((item) => item.name === config.stream);
  const rate = consumer ? consumer.ackRate : stream?.pubRate ?? null;
  return {
    id: relation.id,
    kind: 'consumes',
    fromId: relation.fromId,
    toId: relation.toId,
    label: config.mode === 'durable' ? `${config.stream}/${config.consumer}` : `${config.stream} · ${config.subject || 'core'}`,
    stream: config.stream,
    streamRate: stream?.pubRate ?? null,
    rate,
    backlog: consumer?.backlog ?? null,
    /* Messages waiting only in ack-pending (in flight or waiting for a delayed retry) are not a stall: the server must have delivered nothing for a minute while undelivered messages wait. */
    stalled: Boolean(
      consumer &&
        (consumer.pending > 0 || (consumer.saturation ?? 0) >= 1) &&
        consumer.deliveredDelta === 0 &&
        !consumer.settledDelta &&
        (consumer.lastActiveAgeSec ?? 0) >= 60,
    ),
  };
}

export async function projectLive(projectId: string): Promise<ProjectLive> {
  const [resources, relations, findings, unread] = await Promise.all([
    listResources(projectId),
    listRelations(projectId),
    prisma.finding.groupBy({ by: ['severity'], where: { projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] } }, _count: { _all: true } }),
    prisma.notification.count({ where: { projectId, readAt: null } }),
  ]);
  const summaries: ResourceSummary[] = [];
  const inputs: ResourceInput[] = [];
  const natsById = new Map<string, NatsDerived | null>();
  const workerById = new Map<string, WorkerDerived | null>();
  const endpointById = new Map<string, EndpointDerived | null>();
  const apiById = new Map<string, ApiView | null>();
  const proxyById = new Map<string, ProxyDerived | null>();
  const zitadelById = new Map<string, ZitadelDerived | null>();
  const redisById = new Map<string, RedisDerived | null>();
  const clickhouseById = new Map<string, ClickHouseDerived | null>();
  const postgresById = new Map<string, PostgresDerived | null>();
  const clusterById = new Map<string, ClusterDerived | null>();
  const statusById = new Map<string, LiveStatus>();
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  for (const resource of resources) {
    const state = await stateOf(resource.id);
    switch (resource.kind) {
      case 'nats':
        natsById.set(resource.id, state.derived?.kind === 'nats' ? state.derived : null);
        break;
      case 'worker':
        workerById.set(resource.id, state.derived?.kind === 'worker' ? state.derived : null);
        break;
      case 'api':
      case 'webapp':
        apiById.set(resource.id, state.derived?.kind === 'api' || state.derived?.kind === 'webapp' ? state.derived : null);
        break;
      case 'proxy':
        proxyById.set(resource.id, state.derived?.kind === 'proxy' ? state.derived : null);
        break;
      case 'zitadel':
        zitadelById.set(resource.id, state.derived?.kind === 'zitadel' ? state.derived : null);
        break;
      case 'stack':
        break;
      case 'redis':
        redisById.set(resource.id, state.derived?.kind === 'redis' ? state.derived : null);
        break;
      case 'endpoint':
        endpointById.set(resource.id, state.derived?.kind === 'endpoint' ? state.derived : null);
        break;
      case 'machine':
        break;
      case 'clickhouse':
        clickhouseById.set(resource.id, state.derived?.kind === 'clickhouse' ? state.derived : null);
        break;
      case 'postgres':
        postgresById.set(resource.id, state.derived?.kind === 'postgres' ? state.derived : null);
        break;
      case 'cluster': {
        const cluster = state.derived?.kind === 'cluster' ? state.derived : null;
        clusterById.set(resource.id, cluster);
        if ((resource.config as ClusterConfig).memberKind === 'nats') natsById.set(resource.id, cluster?.nats ?? null);
        break;
      }
      default:
        assertNever(resource.kind);
    }
    statusById.set(resource.id, resource.enabled ? state.status : 'UNKNOWN');
    const { platform } = runsOnPlatform(resource.kind) ? { platform: shownPlatform(resource.config as WorkerConfig | ApiConfig) } : (resource.config as { platform?: unknown });
    inputs.push({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      enabled: resource.enabled,
      platform: typeof platform === 'string' ? platform : null,
      status: (resource.enabled ? state.status : 'UNKNOWN') as NodeStatus,
      derived: state.derived,
      memberKind: resource.kind === 'cluster' ? (resource.config as ClusterConfig).memberKind : null,
    });
    summaries.push({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      memberKind: resource.kind === 'cluster' ? (resource.config as ClusterConfig).memberKind : null,
      clusterId: resource.clusterId,
      stackId: resource.stackId,
      status: resource.enabled ? state.status : 'UNKNOWN',
      enabled: resource.enabled,
      collectedAt: state.collectedAt,
      error: state.error,
      headline: headline(state.derived),
    });
  }
  const sum = (values: (number | null | undefined)[]) => {
    const known = values.filter((value): value is number => typeof value === 'number');
    return known.length ? known.reduce((total, value) => total + value, 0) : null;
  };
  const model = buildModel({
    resources: inputs,
    relations: relations.map((relation) => ({ id: relation.id, fromId: relation.fromId, toId: relation.toId, kind: relation.kind, config: relation.config })),
    targetUtilization: 1,
    at: Date.now(),
  });
  const counts = { CRIT: 0, WARN: 0, INFO: 0 };
  for (const row of findings) counts[row.severity] = row._count._all;
  return {
    at: Date.now(),
    resources: summaries,
    relations: relations.map((relation) => relationLive(relation, { natsById, workerById, endpointById, apiById, proxyById, zitadelById, redisById, clickhouseById, postgresById, clusterById, statusById }, names)),
    findings: counts,
    unread,
    work: workSummary(model),
    totals: {
      instances: sum([...workerById.values()].map((worker) => worker?.instances)),
      apiInstances: sum([...apiById.values()].map((api) => api?.instances)),
      apiRequestRate: sum([...apiById.values()].map((api) => api?.traffic?.requestRate)),
      storeOps: sum([
        ...[...redisById.values()].map((store) => store?.rates.ops),
        ...[...clusterById.values()].map((cluster) => (cluster?.memberKind === 'redis' ? cluster.load.inRate : null)),
      ]),
    },
  };
}
