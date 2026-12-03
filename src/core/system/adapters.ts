import type { ApiDerived } from '../apis/derive';
import type { EndpointDerived } from '../endpoints/derive';
import type { NatsDerived } from '../nats/derive';
import type { RedisDerived } from '../redis/derive';
import type { ResourceDerived } from '../resources/derived';
import type { ResourceKind } from '../resources/kinds';
import { KIND_ROLE } from '../resources/kinds';
import type { ConsumePerf, PlatformInfo, ProducePerf, WorkerDerived } from '../workers/derive';
import type { ChannelInfo, Dimension, EdgeKind, NodeStatus, Redundancy, SystemEdge, SystemModel, SystemNode, Throughput } from './model';

/**
 * The only place that knows technologies: each kind of resource is read into the shared
 * vocabulary of `model.ts`. A new kind adds a case here and the analyses work for it.
 */
export interface ResourceInput {
  id: string;
  name: string;
  kind: ResourceKind;
  enabled: boolean;
  platform: string | null;
  status: NodeStatus;
  derived: ResourceDerived | null;
}

export interface RelationInputLite {
  id: string;
  fromId: string;
  toId: string;
  kind: string;
  config: unknown;
}

const NO_THROUGHPUT: Throughput = { rate: null, capacityNow: null, capacityMax: null, sourceKey: 'system.source.none' };

function sum(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function consumeLabel(item: ConsumePerf): string {
  return item.mode === 'durable' ? `${item.stream}/${item.consumer}` : `${item.stream} · ${item.subject || 'core'}`;
}

function consumeDimensions(consumes: ConsumePerf[], instances: number | null, maxInstances: number | null): Dimension[] {
  return consumes.map((item) => ({
    key: `consume:${item.relationId}`,
    labelKey: 'system.dim.consume',
    params: { consumer: consumeLabel(item) },
    unit: 'rate',
    current: item.arrivalRate,
    limit: null,
    scales: 'load',
    raise: 'max-instances',
    perUnit: item.capacity.perInstanceRate,
    unitsNow: instances,
    unitsMax: maxInstances,
    rateSource: item.capacity.rateSource,
    channel: item.stream,
  }));
}

function serviceRedundancy(info: PlatformInfo, instances: number | null): Redundancy {
  const max = info.maxInstances;
  if (max === 1) return { level: 'none', noteKey: 'system.redundancy.oneInstanceMax' };
  if (instances !== null && instances >= 2) return { level: 'full', noteKey: 'system.redundancy.instances', params: { count: instances } };
  if (instances === 1) return { level: 'partial', noteKey: 'system.redundancy.oneInstance' };
  if (instances === 0 || info.minInstances === 0) return { level: 'partial', noteKey: 'system.redundancy.scaleToZero' };
  return { level: 'unknown', noteKey: 'system.redundancy.unknown' };
}

function workerNode(base: Omit<SystemNode, 'throughput' | 'latencyMs' | 'errorShare' | 'dimensions' | 'channels' | 'redundancy'>, derived: WorkerDerived): SystemNode {
  const max = derived.platformInfo.maxInstances;
  return {
    ...base,
    throughput: {
      rate: sum(derived.consumes.map((item) => item.arrivalRate)),
      capacityNow: sum(derived.consumes.map((item) => item.capacity.capacity)),
      capacityMax: max === null ? null : sum(derived.consumes.map((item) => (item.capacity.perInstanceRate === null ? null : item.capacity.perInstanceRate * max))),
      sourceKey: 'system.source.consumers',
      completed: sum(derived.consumes.map((item) => item.ackRate)),
    },
    latencyMs: null,
    errorShare: null,
    dimensions: consumeDimensions(derived.consumes, derived.instances, max),
    channels: [],
    redundancy: serviceRedundancy(derived.platformInfo, derived.instances),
  };
}

function apiNode(base: Omit<SystemNode, 'throughput' | 'latencyMs' | 'errorShare' | 'dimensions' | 'channels' | 'redundancy'>, derived: ApiDerived): SystemNode {
  const max = derived.platformInfo.maxInstances;
  const meanSec = derived.traffic?.latency.mean ? derived.traffic.latency.mean / 1000 : null;
  const limit = derived.capacity.limit;
  const perInstanceRate = limit && meanSec ? limit / meanSec : null;
  const dimensions: Dimension[] = [];
  if (derived.traffic) {
    dimensions.push({
      key: 'concurrency',
      labelKey: 'system.dim.concurrency',
      unit: 'count',
      current: derived.capacity.inFlight ?? derived.capacity.used,
      limit: null,
      scales: 'load',
      raise: 'max-instances',
      perUnit: limit,
      unitsNow: derived.instances,
      unitsMax: max,
      rateSource: limit ? 'configured' : 'unknown',
    });
  }
  dimensions.push(...consumeDimensions(derived.consumes, derived.instances, max));
  return {
    ...base,
    throughput: {
      rate: derived.traffic?.requestRate ?? null,
      capacityNow: perInstanceRate !== null && derived.instances ? perInstanceRate * derived.instances : null,
      capacityMax: perInstanceRate !== null && max ? perInstanceRate * max : null,
      sourceKey: 'system.source.concurrency',
      completed: sum([derived.traffic?.requestRate ?? null, ...derived.consumes.map((item) => item.ackRate)]),
    },
    latencyMs: derived.traffic?.latency.p95 ?? derived.health?.latencyMs ?? null,
    errorShare: derived.errorShare,
    dimensions,
    channels: [],
    redundancy: serviceRedundancy(derived.platformInfo, derived.instances),
  };
}

function natsNode(base: Omit<SystemNode, 'throughput' | 'latencyMs' | 'errorShare' | 'dimensions' | 'channels' | 'redundancy'>, derived: NatsDerived): SystemNode {
  const channels: ChannelInfo[] = derived.streams.map((stream) => ({
    name: stream.name,
    inRate: stream.pubRate,
    bytesRate: stream.bytesRate,
    bytes: stream.bytes,
    limitBytes: stream.maxBytes > 0 ? stream.maxBytes : null,
    maxAgeSec: stream.maxAgeSec,
    isDlq: stream.isDlq,
  }));
  const dimensions: Dimension[] = derived.streams.map((stream) => {
    const window = stream.bytesRate !== null && stream.maxAgeSec > 0 ? stream.bytesRate * stream.maxAgeSec : null;
    return {
      key: `stream:${stream.name}`,
      labelKey: 'system.dim.stream',
      params: { stream: stream.name },
      unit: 'bytes',
      current: window ?? stream.bytes,
      limit: stream.maxBytes > 0 ? stream.maxBytes : null,
      scales: 'load',
      raise: 'config',
      channel: stream.name,
      assumptionKey: window === null ? 'system.assume.storedBytes' : 'system.assume.window',
      fill: stream.maxBytes > 0 || stream.maxMsgs > 0 ? Math.max(stream.maxBytes > 0 ? stream.bytes / stream.maxBytes : 0, stream.maxMsgs > 0 ? stream.messages / stream.maxMsgs : 0) : null,
    };
  });
  if (derived.jetstream.enabled) {
    dimensions.push({
      key: 'storage',
      labelKey: 'system.dim.jetstream',
      unit: 'bytes',
      current: derived.jetstream.storageUsed,
      limit: derived.jetstream.storageMax > 0 ? derived.jetstream.storageMax : null,
      scales: 'load',
      raise: 'size',
      parts: derived.streams.map((stream) => `stream:${stream.name}`),
    });
  }
  if (derived.server.cores > 0) {
    dimensions.push({ key: 'cpu', labelKey: 'system.dim.cpu', unit: 'ratio', current: derived.server.cpu / (100 * derived.server.cores), limit: 1, scales: 'load', raise: 'size', assumptionKey: 'system.assume.cpu' });
  }
  const replicated = derived.streams.length > 0 && derived.streams.every((stream) => stream.replicas >= 3);
  const someReplicated = derived.streams.some((stream) => stream.replicas >= 2);
  return {
    ...base,
    throughput: { rate: derived.server.inMsgsRate, capacityNow: null, capacityMax: null, sourceKey: 'system.source.server', waiting: derived.totals.backlog },
    latencyMs: null,
    errorShare: null,
    dimensions,
    channels,
    redundancy: replicated
      ? { level: 'full', noteKey: 'system.redundancy.replicated' }
      : someReplicated
        ? { level: 'partial', noteKey: 'system.redundancy.someReplicated' }
        : { level: 'none', noteKey: 'system.redundancy.singleServer' },
  };
}

function redisNode(base: Omit<SystemNode, 'throughput' | 'latencyMs' | 'errorShare' | 'dimensions' | 'channels' | 'redundancy'>, derived: RedisDerived): SystemNode {
  const cpu = derived.rates.cpuPct !== null ? derived.rates.cpuPct / 100 : null;
  const capacity = derived.rates.ops !== null && cpu !== null && cpu > 0.02 ? derived.rates.ops / cpu : null;
  const dimensions: Dimension[] = [];
  if (derived.memory.used !== null) {
    dimensions.push({ key: 'memory', labelKey: 'system.dim.memory', unit: 'bytes', current: derived.memory.used, limit: derived.memory.max, scales: 'load', raise: 'size', assumptionKey: 'system.assume.memory' });
  }
  if (cpu !== null) dimensions.push({ key: 'cpu', labelKey: 'system.dim.cpuMain', unit: 'ratio', current: cpu, limit: 1, scales: 'load', raise: 'size', assumptionKey: 'system.assume.cpuMain' });
  if (derived.clients.connected !== null) {
    dimensions.push({ key: 'clients', labelKey: 'system.dim.clients', unit: 'count', current: derived.clients.connected, limit: derived.clients.max, scales: 'load', raise: 'config', assumptionKey: 'system.assume.clients' });
  }
  const replicas = derived.managed?.replicaCount ?? derived.replication.connectedReplicas;
  const ha = derived.managed?.tier ? derived.managed.tier !== 'BASIC' : replicas > 0;
  return {
    ...base,
    throughput: { rate: derived.rates.ops, capacityNow: capacity, capacityMax: capacity, sourceKey: 'system.source.mainThread' },
    latencyMs: derived.rtt.p95 ?? derived.latencyMs,
    errorShare: null,
    dimensions,
    channels: [],
    redundancy: ha ? { level: 'full', noteKey: 'system.redundancy.replicas', params: { count: replicas } } : { level: 'none', noteKey: 'system.redundancy.noReplica' },
  };
}

function endpointNode(base: Omit<SystemNode, 'throughput' | 'latencyMs' | 'errorShare' | 'dimensions' | 'channels' | 'redundancy'>, derived: EndpointDerived | null): SystemNode {
  return {
    ...base,
    throughput: NO_THROUGHPUT,
    latencyMs: derived?.rolling.p95 ?? derived?.latencyMs ?? null,
    errorShare: null,
    dimensions: [],
    channels: [],
    redundancy: { level: 'unknown', noteKey: 'system.redundancy.external' },
  };
}

export function nodeOf(resource: ResourceInput): SystemNode {
  const base = { id: resource.id, name: resource.name, kind: resource.kind, role: KIND_ROLE[resource.kind], status: resource.status, enabled: resource.enabled, platform: resource.platform };
  const derived = resource.derived;
  if (derived?.kind === 'worker') return workerNode(base, derived);
  if (derived?.kind === 'api') return apiNode(base, derived);
  if (derived?.kind === 'nats') return natsNode(base, derived);
  if (derived?.kind === 'redis') return redisNode(base, derived);
  if (resource.kind === 'endpoint') return endpointNode(base, derived?.kind === 'endpoint' ? derived : null);
  return { ...base, throughput: NO_THROUGHPUT, latencyMs: null, errorShare: null, dimensions: [], channels: [], redundancy: { level: 'unknown', noteKey: 'system.redundancy.unknown' } };
}

function servicePerf(derived: ResourceDerived | null): { consumes: ConsumePerf[]; produces: ProducePerf[]; maxInstances: number | null } {
  if (derived?.kind === 'worker' || derived?.kind === 'api') return { consumes: derived.consumes, produces: derived.produces, maxInstances: derived.platformInfo.maxInstances };
  return { consumes: [], produces: [], maxInstances: null };
}

const EDGE_KINDS: readonly EdgeKind[] = ['consumes', 'produces', 'calls', 'uses'];

export function edgeOf(relation: RelationInputLite, byId: Map<string, ResourceInput>): SystemEdge | null {
  if (!(EDGE_KINDS as readonly string[]).includes(relation.kind)) return null;
  const kind = relation.kind as EdgeKind;
  const from = byId.get(relation.fromId);
  const to = byId.get(relation.toId);
  if (!from || !to) return null;
  const perf = servicePerf(from.derived);
  const config = (relation.config ?? {}) as { stream?: string; consumer?: string; subject?: string };
  const blank: SystemEdge = { id: relation.id, from: from.id, to: to.id, kind, channel: null, label: to.name, rate: null, backlog: null, backlogGrowth: null, drainEtaSec: null, processed: null, capacityNow: null, capacityMax: null, rateSource: null, isDlq: false };
  if (kind === 'consumes') {
    const item = perf.consumes.find((entry) => entry.relationId === relation.id);
    const channel = item?.stream ?? config.stream ?? null;
    if (!item) return { ...blank, channel, label: channel ? `${channel}/${config.consumer || config.subject || ''}` : to.name };
    return {
      ...blank,
      channel,
      label: consumeLabel(item),
      rate: item.arrivalRate,
      processed: item.ackRate,
      backlog: item.backlog,
      backlogGrowth: item.backlogGrowth,
      drainEtaSec: item.drainEtaSec,
      capacityNow: item.capacity.capacity,
      capacityMax: item.capacity.perInstanceRate !== null && perf.maxInstances ? item.capacity.perInstanceRate * perf.maxInstances : null,
      rateSource: item.capacity.rateSource,
    };
  }
  if (kind === 'produces') {
    const item = perf.produces.find((entry) => entry.relationId === relation.id);
    const channel = item?.stream ?? config.stream ?? null;
    return { ...blank, channel, label: channel ?? to.name, rate: item?.pubRate ?? null, isDlq: item?.isDlq ?? false };
  }
  if (kind === 'calls' && to.derived?.kind === 'api') return { ...blank, rate: to.derived.traffic?.requestRate ?? null };
  return blank;
}

export function buildModel(input: { resources: ResourceInput[]; relations: RelationInputLite[]; targetUtilization: number; at: number }): SystemModel {
  const byId = new Map(input.resources.map((resource) => [resource.id, resource]));
  return {
    at: input.at,
    targetUtilization: input.targetUtilization,
    nodes: input.resources.map(nodeOf),
    edges: input.relations.map((relation) => edgeOf(relation, byId)).filter((edge): edge is SystemEdge => edge !== null),
  };
}
