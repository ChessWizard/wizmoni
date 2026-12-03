import type { ApiDerived } from '@/core/apis/derive';
import type { EndpointDerived } from '@/core/endpoints/derive';
import type { NatsDerived } from '@/core/nats/derive';
import type { RedisDerived } from '@/core/redis/derive';
import type { CallsConfig, ConsumesConfig, ProducesConfig, RelationShape, ResourceKind, UsesConfig } from '@/core/resources/kinds';
import { assertNever, isResourceKind } from '@/core/resources/kinds';
import type { ResourceDerived } from '@/core/resources/derived';
import type { WorkerDerived } from '@/core/workers/derive';
import type { ResourceInput } from '@/core/system/adapters';
import { buildModel } from '@/core/system/adapters';
import type { NodeStatus, WorkSummary } from '@/core/system/model';
import { workSummary } from '@/core/system/model';
import { prisma } from '@/services/db/client';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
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
  /** The last values of the keys a resource screen draws as sparklines, oldest first. */
  recent: Record<string, number[]>;
}

export interface ResourceSummary {
  id: string;
  name: string;
  kind: ResourceKind;
  status: LiveStatus;
  enabled: boolean;
  collectedAt: number | null;
  error: string | null;
  headline: Record<string, number | string | null>;
}

export interface RelationLive {
  id: string;
  kind: 'consumes' | 'produces' | 'calls' | 'uses';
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
  if (derived.kind === 'redis') {
    return ['redis.ops_rate', 'redis.mem_pct', 'redis.mem_used', 'redis.hit_ratio', 'redis.latency_ms', 'redis.clients', 'redis.evicted_rate', 'redis.cpu', 'redis.keys', 'redis.net_in_rate'];
  }
  if (derived.kind === 'api') {
    return [
      'api.request_rate',
      'api.error_pct',
      'api.latency_p95',
      'api.instances',
      'api.concurrency_pct',
      'health.latency_ms',
      'platform.cpu',
      'platform.memory',
      ...derived.produces.map((item) => `out.${item.relationId}.pub_rate`),
    ];
  }
  if (derived.kind === 'nats') {
    return [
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
  if (derived.kind === 'endpoint') {
    return {
      target: derived.target,
      up: derived.up ? 1 : 0,
      latencyMs: derived.latencyMs,
      statusCode: derived.statusCode,
      certDaysLeft: derived.certificate?.daysLeft ?? null,
    };
  }
  if (derived.kind === 'nats') {
    return {
      version: derived.server.version,
      inRate: derived.server.inMsgsRate,
      outRate: derived.server.outMsgsRate,
      pubRate: derived.totals.pubRate,
      backlog: derived.totals.backlog,
      storagePct: derived.jetstream.storagePct,
      connections: derived.server.connections,
      streams: derived.streams.length,
      consumers: derived.consumers.length,
    };
  }
  return {
    platform: derived.platform,
    instances: derived.instances,
    ackRate: derived.throughput.ackRate,
    arrivalRate: derived.throughput.arrivalRate,
    backlog: derived.throughput.backlog,
  };
}

/** Messages a worker must take in during one frame before a silent output stream reads as stalled rather than quiet. */
const STALL_MIN_INPUT = 10;

interface LiveMaps {
  natsById: Map<string, NatsDerived | null>;
  workerById: Map<string, WorkerDerived | null>;
  endpointById: Map<string, EndpointDerived | null>;
  apiById: Map<string, ApiDerived | null>;
  redisById: Map<string, RedisDerived | null>;
  statusById: Map<string, LiveStatus>;
}

function relationLive(relation: RelationShape, maps: LiveMaps, names: Map<string, string>): RelationLive {
  const { natsById, workerById, endpointById, apiById, redisById, statusById } = maps;
  if (relation.kind === 'uses') {
    const store = redisById.get(relation.toId) ?? null;
    const note = (relation.config as UsesConfig).note;
    return {
      id: relation.id,
      kind: 'uses',
      fromId: relation.fromId,
      toId: relation.toId,
      label: note || (names.get(relation.toId) ?? ''),
      stream: null,
      streamRate: null,
      rate: store?.rates.ops ?? null,
      backlog: null,
      stalled: statusById.get(relation.toId) === 'DOWN',
    };
  }
  if (relation.kind === 'calls') {
    const endpoint = endpointById.get(relation.toId) ?? null;
    const health = apiById.get(relation.toId)?.health ?? null;
    const target = endpoint ?? health;
    const note = (relation.config as CallsConfig).note;
    return {
      id: relation.id,
      kind: 'calls',
      fromId: relation.fromId,
      toId: relation.toId,
      label: note || (names.get(relation.toId) ?? ''),
      stream: null,
      streamRate: null,
      rate: null,
      backlog: null,
      stalled: Boolean(target && !target.up),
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
  const apiById = new Map<string, ApiDerived | null>();
  const redisById = new Map<string, RedisDerived | null>();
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
        apiById.set(resource.id, state.derived?.kind === 'api' ? state.derived : null);
        break;
      case 'redis':
        redisById.set(resource.id, state.derived?.kind === 'redis' ? state.derived : null);
        break;
      case 'endpoint':
        endpointById.set(resource.id, state.derived?.kind === 'endpoint' ? state.derived : null);
        break;
      default:
        assertNever(resource.kind);
    }
    statusById.set(resource.id, resource.enabled ? state.status : 'UNKNOWN');
    const platform = (resource.config as { platform?: unknown }).platform;
    inputs.push({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
      enabled: resource.enabled,
      platform: typeof platform === 'string' ? platform : null,
      status: (resource.enabled ? state.status : 'UNKNOWN') as NodeStatus,
      derived: state.derived,
    });
    summaries.push({
      id: resource.id,
      name: resource.name,
      kind: resource.kind,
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
    relations: relations.map((relation) => relationLive(relation, { natsById, workerById, endpointById, apiById, redisById, statusById }, names)),
    findings: counts,
    unread,
    work: workSummary(model),
    totals: {
      instances: sum([...workerById.values()].map((worker) => worker?.instances)),
      apiInstances: sum([...apiById.values()].map((api) => api?.instances)),
      apiRequestRate: sum([...apiById.values()].map((api) => api?.traffic?.requestRate)),
      storeOps: sum([...redisById.values()].map((store) => store?.rates.ops)),
    },
  };
}
