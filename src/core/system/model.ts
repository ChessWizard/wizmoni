import type { KindRole, ResourceKind } from '../resources/kinds';

/**
 * The system as one graph, whatever it runs on.
 *
 * Every resource becomes a node with the same vocabulary: the work arriving per second,
 * how much it could take now and at its largest allowed size, and a list of dimensions
 * (instances, concurrency, storage, memory, CPU, connections) each with its use and its
 * ceiling. Every relation becomes an edge with the flow along it. Technology lives only in
 * the adapters that fill these in (`adapters.ts`); the analyses here read nothing else, so
 * a new kind of resource needs an adapter and nothing more.
 */
export type Unit = 'rate' | 'count' | 'bytes' | 'ratio';

/** How a ceiling is raised: more instances, a higher instance cap, a bigger size, a setting, or not at all. */
export type Raise = 'instances' | 'max-instances' | 'size' | 'config' | 'none';

export type NodeStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface Dimension {
  key: string;
  labelKey: string;
  params?: Record<string, string | number>;
  unit: Unit;
  current: number | null;
  limit: number | null;
  /** `load` grows with traffic; `fixed` does not. */
  scales: 'load' | 'fixed';
  raise: Raise;
  /** For work spread over instances: the rate one instance takes, and how many run now and at most. */
  perUnit?: number | null;
  unitsNow?: number | null;
  unitsMax?: number | null;
  rateSource?: string;
  /** The flow this dimension carries, so a scenario scoped to one flow scales only what it touches. */
  channel?: string | null;
  /** A total made of other dimensions of the same node, such as storage made of streams. */
  parts?: string[];
  /** A message key for what the projection assumes. */
  assumptionKey?: string;
  /** The measured share of its limit now (0..1), where `current` is a projection or the limit that binds first is in another unit. */
  fill?: number | null;
}

export interface Throughput {
  /** Work per second arriving now. */
  rate: number | null;
  /** The most it could take per second at today's size, and at the largest size allowed. */
  capacityNow: number | null;
  capacityMax: number | null;
  capacityLowerBound?: boolean;
  sourceKey: string;
  /** Work per second this resource finishes (acknowledged messages, answered requests); services only. */
  completed?: number | null;
  /** Work held here waiting for someone to take it (queued, delivered but unacknowledged); hubs only. */
  waiting?: number | null;
}

export interface ChannelInfo {
  name: string;
  inRate: number | null;
  bytesRate: number | null;
  bytes: number;
  limitBytes: number | null;
  maxAgeSec: number;
  isDlq: boolean;
}

export interface Redundancy {
  level: 'none' | 'partial' | 'full' | 'unknown';
  noteKey: string;
  params?: Record<string, string | number>;
}

export interface SystemNode {
  id: string;
  name: string;
  kind: ResourceKind;
  role: KindRole;
  status: NodeStatus;
  enabled: boolean;
  platform: string | null;
  variant?: string | null;
  throughput: Throughput;
  /** Time to serve one unit of work at p95, where it is measured. */
  latencyMs: number | null;
  errorShare: number | null;
  dimensions: Dimension[];
  channels: ChannelInfo[];
  redundancy: Redundancy;
}

export type EdgeKind = 'consumes' | 'produces' | 'calls' | 'uses' | 'depends';

export interface SystemEdge {
  id: string;
  /** Always the service; `to` is the hub, store, endpoint or service it depends on. */
  from: string;
  to: string;
  kind: EdgeKind;
  channel: string | null;
  label: string;
  rate: number | null;
  backlog: number | null;
  backlogGrowth: number | null;
  drainEtaSec: number | null;
  /** What the consuming side processes per second now, could at today's size, and at its largest. */
  processed: number | null;
  capacityNow: number | null;
  capacityMax: number | null;
  rateSource: string | null;
  isDlq: boolean;
}

export interface SystemModel {
  at: number;
  targetUtilization: number;
  nodes: SystemNode[];
  edges: SystemEdge[];
}

export interface Note {
  severity: 'INFO' | 'WARN' | 'CRIT';
  key: string;
  params: Record<string, string | number>;
  nodeId?: string;
}

export function nodeMap(model: SystemModel): Map<string, SystemNode> {
  return new Map(model.nodes.map((node) => [node.id, node]));
}

/** The services that would stop or fail if this node went away, directly or through the flows it feeds. */
export function dependentsOf(model: SystemModel, nodeId: string): Set<string> {
  return new Set(blastRadius(model, nodeId).map((item) => item.nodeId));
}

/* ------------------------------------------------------------------ flow balance */

export type FlowVerdict = 'ok' | 'tight' | 'behind' | 'idle' | 'unknown';

export interface FlowConsumer {
  edgeId: string;
  nodeId: string;
  name: string;
  label: string;
  arrival: number | null;
  processed: number | null;
  capacityNow: number | null;
  capacityMax: number | null;
  rateSource: string | null;
  backlog: number | null;
  backlogGrowth: number | null;
  drainEtaSec: number | null;
  utilization: number | null;
  /** How many times today's flow this consumer could take at its largest size. */
  headroom: number | null;
  verdict: FlowVerdict;
}

export interface FlowRow {
  hubId: string;
  hub: string;
  channel: string;
  isDlq: boolean;
  inRate: number | null;
  producers: { nodeId: string; name: string; rate: number | null }[];
  consumers: FlowConsumer[];
  /** The most this flow could carry before its slowest consumer, at its largest size, falls behind. */
  maxInRate: number | null;
  storage: { bytes: number; limit: number | null; fillEtaSec: number | null } | null;
  verdict: FlowVerdict | 'no-consumer';
}

const GROWTH_NOISE = 0.02;

export function consumerVerdict(
  input: { arrival: number | null; processed: number | null; capacityNow: number | null; capacityMax: number | null; backlog: number | null; backlogGrowth: number | null; rateSource?: string | null },
  target: number,
): FlowVerdict {
  const { arrival } = input;
  if (arrival === null) return input.backlog && input.backlog > 0 && !input.processed ? 'behind' : 'unknown';
  if (arrival <= 0) return input.backlog && input.backlog > 0 && !input.processed ? 'behind' : 'idle';
  if (input.backlogGrowth !== null && input.backlogGrowth > Math.max(arrival * GROWTH_NOISE, 0.01)) return 'behind';
  /* A rate measured on a queue that never backs up is what arrived, not what the consumer could do: it keeps up, by how much is unknown. */
  if (input.rateSource === 'lower-bound') return 'ok';
  if (input.capacityNow !== null && arrival > input.capacityNow) return 'behind';
  if (input.capacityNow !== null && arrival / input.capacityNow >= target) return 'tight';
  if (input.capacityMax !== null && arrival > input.capacityMax * target) return 'tight';
  return input.capacityNow === null && input.capacityMax === null ? 'unknown' : 'ok';
}

const VERDICT_ORDER: (FlowVerdict | 'no-consumer')[] = ['behind', 'no-consumer', 'tight', 'unknown', 'ok', 'idle'];

export function worstVerdict(verdicts: (FlowVerdict | 'no-consumer')[]): FlowVerdict | 'no-consumer' {
  for (const verdict of VERDICT_ORDER) if (verdicts.includes(verdict)) return verdict;
  return 'unknown';
}

/** For every flow through a hub: who writes into it, who reads it, and whether the readers keep up. */
export function flowBalance(model: SystemModel): FlowRow[] {
  const nodes = nodeMap(model);
  const rows: FlowRow[] = [];
  for (const hub of model.nodes.filter((node) => node.role === 'hub')) {
    for (const channel of hub.channels) {
      const producers = model.edges
        .filter((edge) => edge.kind === 'produces' && edge.to === hub.id && edge.channel === channel.name)
        .map((edge) => ({ nodeId: edge.from, name: nodes.get(edge.from)?.name ?? edge.from, rate: edge.rate }));
      const consumers: FlowConsumer[] = model.edges
        .filter((edge) => edge.kind === 'consumes' && edge.to === hub.id && edge.channel === channel.name)
        .map((edge) => {
          const arrival = edge.rate;
          return {
            edgeId: edge.id,
            nodeId: edge.from,
            name: nodes.get(edge.from)?.name ?? edge.from,
            label: edge.label,
            arrival,
            processed: edge.processed,
            capacityNow: edge.capacityNow,
            capacityMax: edge.capacityMax,
            rateSource: edge.rateSource,
            backlog: edge.backlog,
            backlogGrowth: edge.backlogGrowth,
            drainEtaSec: edge.drainEtaSec,
            utilization: arrival !== null && edge.capacityNow && edge.rateSource !== 'lower-bound' ? arrival / edge.capacityNow : null,
            headroom: arrival && edge.capacityMax ? edge.capacityMax / arrival : null,
            verdict: consumerVerdict({ ...edge, arrival }, model.targetUtilization),
          };
        });
      if (!producers.length && !consumers.length && !channel.inRate) continue;
      const inRate = channel.inRate ?? (producers.some((item) => item.rate !== null) ? producers.reduce((total, item) => total + (item.rate ?? 0), 0) : null);
      const limits = consumers
        .map((consumer) => (consumer.capacityMax !== null && consumer.arrival && inRate ? consumer.capacityMax * (inRate / consumer.arrival) : null))
        .filter((value): value is number => value !== null);
      const growth = consumers.reduce((total, consumer) => total + Math.max(0, consumer.backlogGrowth ?? 0), 0);
      const avgSize = channel.bytes > 0 && channel.inRate ? (channel.bytesRate ?? 0) / channel.inRate : null;
      const fillRate = channel.maxAgeSec > 0 ? null : growth > 0 && avgSize ? growth * avgSize : null;
      rows.push({
        hubId: hub.id,
        hub: hub.name,
        channel: channel.name,
        isDlq: channel.isDlq,
        inRate,
        producers,
        consumers,
        maxInRate: limits.length ? Math.min(...limits) : null,
        storage: { bytes: channel.bytes, limit: channel.limitBytes, fillEtaSec: channel.limitBytes && fillRate ? Math.max(0, (channel.limitBytes - channel.bytes) / fillRate) : null },
        verdict: consumers.length ? worstVerdict(consumers.map((consumer) => consumer.verdict)) : channel.isDlq ? 'idle' : 'no-consumer',
      });
    }
  }
  return rows.sort((a, b) => VERDICT_ORDER.indexOf(a.verdict) - VERDICT_ORDER.indexOf(b.verdict) || a.channel.localeCompare(b.channel));
}

export function flowNotes(rows: FlowRow[]): Note[] {
  const notes: Note[] = [];
  const lowerBound: string[] = [];
  for (const row of rows) {
    if (row.verdict === 'no-consumer' && (row.inRate ?? 0) > 0) notes.push({ severity: 'WARN', key: 'system.note.noConsumer', params: { channel: row.channel, hub: row.hub }, nodeId: row.hubId });
    for (const consumer of row.consumers) {
      const params = { consumer: consumer.name, channel: row.channel, label: consumer.label };
      if (consumer.verdict === 'behind') notes.push({ severity: 'CRIT', key: 'system.note.behind', params: { ...params, growth: round(consumer.backlogGrowth ?? 0) }, nodeId: consumer.nodeId });
      else if (consumer.verdict === 'tight' && consumer.capacityMax !== null && consumer.arrival !== null && consumer.arrival > consumer.capacityMax * 0.8)
        notes.push({ severity: 'WARN', key: 'system.note.atCeiling', params: { ...params, headroom: round(consumer.headroom ?? 0) }, nodeId: consumer.nodeId });
      else if (consumer.verdict === 'tight') notes.push({ severity: 'WARN', key: 'system.note.tight', params: { ...params, utilization: Math.round((consumer.utilization ?? 0) * 100) }, nodeId: consumer.nodeId });
      if (consumer.rateSource === 'lower-bound') lowerBound.push(consumer.label);
    }
    if (row.storage?.fillEtaSec !== null && row.storage?.fillEtaSec !== undefined && row.storage.fillEtaSec < 86_400) notes.push({ severity: 'CRIT', key: 'system.note.storageFills', params: { channel: row.channel, hours: round(row.storage.fillEtaSec / 3600) }, nodeId: row.hubId });
  }
  if (lowerBound.length) notes.push({ severity: 'INFO', key: 'system.note.lowerBound', params: { count: lowerBound.length, list: lowerBound.slice(0, 6).join(', ') + (lowerBound.length > 6 ? '…' : '') } });
  return notes;
}

/* ------------------------------------------------------------------ paths */

export interface Hop {
  nodeId: string;
  name: string;
  kind: ResourceKind;
  via: EdgeKind | 'entry';
  channel: string | null;
  rate: number | null;
  capacityNow: number | null;
  capacityMax: number | null;
  headroom: number | null;
  latencyMs: number | null;
  waitSec: number | null;
}

export interface Path {
  hops: Hop[];
  bottleneck: number | null;
  /** Measured time through the path: service latencies plus the time a message waits in each backlog. */
  latencyMs: number | null;
  complete: boolean;
}

const MAX_DEPTH = 8;
const MAX_PATHS = 24;

function headroomOf(rate: number | null, capacity: number | null): number | null {
  if (capacity === null || rate === null) return null;
  if (rate <= 0) return Number.POSITIVE_INFINITY;
  return capacity / rate;
}

/** Every route work takes from one resource onwards: through hubs to their consumers, and to whatever they call or use. */
export function pathsFrom(model: SystemModel, entryId: string): Path[] {
  const nodes = nodeMap(model);
  const entry = nodes.get(entryId);
  if (!entry) return [];
  const paths: Path[] = [];
  const first: Hop = {
    nodeId: entry.id,
    name: entry.name,
    kind: entry.kind,
    via: 'entry',
    channel: null,
    rate: entry.throughput.rate,
    capacityNow: entry.throughput.capacityNow,
    capacityMax: entry.throughput.capacityMax,
    headroom: headroomOf(entry.throughput.rate, entry.throughput.capacityMax),
    latencyMs: entry.latencyMs,
    waitSec: null,
  };
  const walk = (hops: Hop[], seen: Set<string>) => {
    if (paths.length >= MAX_PATHS) return;
    const last = hops[hops.length - 1] as Hop;
    const next: Hop[] = [];
    if (hops.length < MAX_DEPTH) {
      for (const edge of model.edges.filter((item) => item.from === last.nodeId && item.kind !== 'consumes')) {
        const target = nodes.get(edge.to);
        if (!target || seen.has(target.id)) continue;
        if (edge.kind === 'produces') {
          if (edge.isDlq) continue;
          const channel = target.channels.find((item) => item.name === edge.channel);
          next.push({ nodeId: target.id, name: target.name, kind: target.kind, via: 'produces', channel: edge.channel, rate: edge.rate ?? channel?.inRate ?? null, capacityNow: null, capacityMax: null, headroom: null, latencyMs: null, waitSec: null });
        } else {
          next.push({
            nodeId: target.id,
            name: target.name,
            kind: target.kind,
            via: edge.kind,
            channel: null,
            rate: edge.rate ?? target.throughput.rate,
            capacityNow: target.throughput.capacityNow,
            capacityMax: target.throughput.capacityMax,
            headroom: headroomOf(target.throughput.rate, target.throughput.capacityMax),
            latencyMs: target.latencyMs,
            waitSec: null,
          });
        }
      }
      if (last.via === 'produces') {
        for (const edge of model.edges.filter((item) => item.kind === 'consumes' && item.to === last.nodeId && item.channel === last.channel)) {
          const consumer = nodes.get(edge.from);
          if (!consumer || seen.has(consumer.id)) continue;
          next.push({
            nodeId: consumer.id,
            name: consumer.name,
            kind: consumer.kind,
            via: 'consumes',
            channel: edge.channel,
            rate: edge.rate,
            capacityNow: edge.capacityNow,
            capacityMax: edge.capacityMax,
            headroom: headroomOf(edge.rate, edge.capacityMax),
            latencyMs: consumer.latencyMs,
            waitSec: edge.backlog && edge.processed ? edge.backlog / edge.processed : edge.backlog ? null : 0,
          });
        }
      }
    }
    if (!next.length) {
      const headrooms = hops.map((hop) => hop.headroom).filter((value): value is number => value !== null);
      const latencies = hops.map((hop) => (hop.latencyMs ?? 0) + (hop.waitSec ?? 0) * 1000);
      paths.push({
        hops,
        bottleneck: headrooms.length ? Math.min(...headrooms) : null,
        latencyMs: hops.some((hop) => hop.latencyMs !== null || hop.waitSec !== null) ? latencies.reduce((total, value) => total + value, 0) : null,
        complete: hops.every((hop) => hop.via === 'produces' || hop.headroom !== null),
      });
      return;
    }
    for (const hop of next) walk([...hops, hop], new Set([...seen, hop.nodeId]));
  };
  walk([first], new Set([entry.id]));
  return paths.sort((a, b) => (a.bottleneck ?? Number.POSITIVE_INFINITY) - (b.bottleneck ?? Number.POSITIVE_INFINITY));
}

/** Where work can start: services nothing else feeds, then every other service. */
export function entryCandidates(model: SystemModel): SystemNode[] {
  const fed = new Set(model.edges.filter((edge) => edge.kind === 'consumes' || edge.kind === 'calls').map((edge) => (edge.kind === 'consumes' ? edge.from : edge.to)));
  const services = model.nodes.filter((node) => node.role === 'service');
  return [...services.filter((node) => !fed.has(node.id)), ...services.filter((node) => fed.has(node.id))];
}

/* ------------------------------------------------------------------ work summary */

export interface Busiest {
  nodeId: string;
  name: string;
  labelKey: string;
  params?: Record<string, string | number>;
  ratio: number;
}

export interface WorkSummary {
  /** Work per second entering the system from outside it: requests to services nothing calls, messages into queues nothing modelled writes, output of services nothing feeds. */
  incoming: number | null;
  /** Work per second the services finish. */
  processed: number | null;
  /** Work waiting in queues now. */
  waiting: number | null;
  /** The measured dimension closest to its limit, of any kind of resource. */
  busiest: Busiest | null;
  up: number;
  total: number;
}

function addKnown(total: number | null, value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? (total ?? 0) + value : total;
}

/**
 * The project's work in three numbers whatever it runs on, read from roles and relations
 * alone. Work is counted where it enters the modelled system, so a message an API publishes
 * after a request is counted once, as the request; a queue counts only what arrives from
 * outside the model; dead-letter queues are not incoming work.
 */
const PASSING: ReadonlySet<ResourceKind> = new Set(['proxy', 'zitadel']);

export function workSummary(model: SystemModel): WorkSummary {
  const nodes = model.nodes.filter((node) => node.enabled);
  const calling = new Set(model.edges.filter((edge) => edge.kind === 'calls').map((edge) => edge.from));
  const measured = nodes.some((node) => node.role === 'service' && !PASSING.has(node.kind) && node.throughput.rate !== null);
  const called = new Set(model.edges.filter((edge) => edge.kind === 'calls').map((edge) => edge.to));
  const consuming = new Set(model.edges.filter((edge) => edge.kind === 'consumes').map((edge) => edge.from));
  const producedHubs = new Set(model.edges.filter((edge) => edge.kind === 'produces').map((edge) => edge.to));
  const producedChannels = new Set(model.edges.filter((edge) => edge.kind === 'produces' && edge.channel).map((edge) => `${edge.to}\u0000${edge.channel}`));

  let incoming: number | null = null;
  let processed: number | null = null;
  let waiting: number | null = null;
  let busiest: Busiest | null = null;

  for (const node of nodes) {
    if (node.role === 'service') {
      processed = addKnown(processed, node.throughput.completed);
      const passing = PASSING.has(node.kind) && measured && !(node.kind === 'proxy' && calling.has(node.id));
      if (!passing && !called.has(node.id) && !consuming.has(node.id)) {
        if (node.throughput.rate !== null) incoming = addKnown(incoming, node.throughput.rate);
        else for (const edge of model.edges) if (edge.from === node.id && edge.kind === 'produces' && !edge.isDlq) incoming = addKnown(incoming, edge.rate);
      }
    }
    if (node.role === 'hub') {
      waiting = addKnown(waiting, node.throughput.waiting);
      if (node.channels.length > 0) {
        for (const channel of node.channels) {
          if (!channel.isDlq && !producedChannels.has(`${node.id}\u0000${channel.name}`)) incoming = addKnown(incoming, channel.inRate);
        }
      } else if (!producedHubs.has(node.id)) {
        incoming = addKnown(incoming, node.throughput.rate);
      }
    }
    for (const dimension of node.dimensions) {
      const measured = dimension.assumptionKey !== 'system.assume.window' && dimension.current !== null && dimension.limit !== null && dimension.limit > 0 ? dimension.current / dimension.limit : null;
      const ratio = dimension.fill ?? measured;
      if (ratio === null) continue;
      if (!busiest || ratio > busiest.ratio) busiest = { nodeId: node.id, name: node.name, labelKey: dimension.labelKey, params: dimension.params, ratio };
    }
  }

  return { incoming, processed, waiting, busiest, up: nodes.filter((node) => node.status === 'UP').length, total: nodes.length };
}

/* ------------------------------------------------------------------ blast radius */

export type Impact = 'publish-fails' | 'input-stops' | 'calls-fail' | 'store-unavailable' | 'output-stops' | 'dependency-down';

export interface Impacted {
  nodeId: string;
  name: string;
  kind: ResourceKind;
  impact: Impact;
  depth: number;
  via: string[];
  rate: number | null;
}

/**
 * What stops, fails or starves if one resource goes down. Only starvation travels on: a
 * consumer whose input stops produces nothing further, while a caller that sees errors may
 * retry, buffer or degrade, so it is named but not followed.
 */
export function blastRadius(model: SystemModel, nodeId: string): Impacted[] {
  const nodes = nodeMap(model);
  const origin = nodes.get(nodeId);
  if (!origin) return [];
  const found = new Map<string, Impacted>();
  const queue: { id: string; depth: number; via: string[]; stoppedChannels: { hub: string; channel: string | null }[] }[] = [];
  const add = (target: SystemNode, impact: Impact, depth: number, via: string[], rate: number | null) => {
    if (target.id === origin.id || found.has(target.id)) return false;
    found.set(target.id, { nodeId: target.id, name: target.name, kind: target.kind, impact, depth, via, rate });
    return true;
  };
  const starveConsumers = (hubId: string, channels: (string | null)[], depth: number, via: string[]) => {
    for (const edge of model.edges.filter((item) => item.kind === 'consumes' && item.to === hubId && (channels.includes(null) || channels.includes(item.channel)))) {
      const consumer = nodes.get(edge.from);
      if (consumer && add(consumer, 'input-stops', depth, via, edge.rate)) queue.push({ id: consumer.id, depth, via: [...via, consumer.name], stoppedChannels: [] });
    }
  };
  for (const edge of model.edges.filter((item) => item.to === origin.id && item.kind === 'depends')) {
    const dependent = nodes.get(edge.from);
    if (dependent) add(dependent, 'dependency-down', 1, [origin.name], null);
  }
  if (origin.role === 'hub') {
    for (const edge of model.edges.filter((item) => item.to === origin.id && item.kind === 'produces')) {
      const service = nodes.get(edge.from);
      if (service) add(service, 'publish-fails', 1, [origin.name], edge.rate);
    }
    starveConsumers(origin.id, [null], 1, [origin.name]);
  } else {
    for (const edge of model.edges.filter((item) => item.to === origin.id && (item.kind === 'calls' || item.kind === 'uses'))) {
      const caller = nodes.get(edge.from);
      if (caller) add(caller, edge.kind === 'uses' ? 'store-unavailable' : 'calls-fail', 1, [origin.name], edge.rate);
    }
    if (origin.role === 'service') queue.push({ id: origin.id, depth: 0, via: [origin.name], stoppedChannels: [] });
  }
  while (queue.length) {
    const current = queue.shift() as (typeof queue)[number];
    if (current.depth >= MAX_DEPTH) continue;
    for (const edge of model.edges.filter((item) => item.from === current.id && item.kind === 'produces' && !item.isDlq)) {
      const hub = nodes.get(edge.to);
      if (hub) starveConsumers(hub.id, [edge.channel], current.depth + 1, [...current.via, `${hub.name}/${edge.channel ?? ''}`]);
    }
  }
  return [...found.values()].sort((a, b) => a.depth - b.depth || a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ single points of failure */

export interface SinglePoint {
  nodeId: string;
  name: string;
  kind: ResourceKind;
  redundancy: Redundancy;
  dependents: number;
  severity: 'INFO' | 'WARN' | 'CRIT';
}

export function singlePoints(model: SystemModel): SinglePoint[] {
  return model.nodes
    .filter((node) => node.enabled && (node.redundancy.level === 'none' || node.redundancy.level === 'partial'))
    .map((node) => {
      const dependents = dependentsOf(model, node.id).size;
      const severity: SinglePoint['severity'] = node.redundancy.level === 'none' && dependents >= 2 ? 'CRIT' : node.redundancy.level === 'none' && dependents >= 1 ? 'WARN' : 'INFO';
      return { nodeId: node.id, name: node.name, kind: node.kind, redundancy: node.redundancy, dependents, severity };
    })
    .sort((a, b) => b.dependents - a.dependents || a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ load scenarios */

export interface Scenario {
  /** Multiply today's load by this. */
  factor: number;
  /** Scale only what this resource sends onwards; the whole system when absent. */
  entryId?: string | null;
  targetUtilization?: number;
}

/** `check`: more instances look needed, but the rate per instance is only a lower bound, so the need is an upper bound. */
export type Outcome = 'ok' | 'tight' | 'raise' | 'blocked' | 'check' | 'unknown';

export interface Projection {
  nodeId: string;
  node: string;
  kind: ResourceKind;
  key: string;
  labelKey: string;
  params: Record<string, string | number>;
  unit: Unit;
  scaled: boolean;
  current: number | null;
  projected: number | null;
  limit: number | null;
  /** The level the dimension needs at the target utilisation: instances for a service, a size otherwise. */
  required: number | null;
  /** Instances needed, and the most allowed, for work spread over instances. */
  unitsNow: number | null;
  unitsRequired: number | null;
  unitsMax: number | null;
  rateSource: string | null;
  raise: Raise;
  outcome: Outcome;
  /** projected ÷ limit: above 1 the limit breaks. */
  load: number | null;
  assumptionKey: string | null;
}

export interface Simulation {
  scenario: Required<Pick<Scenario, 'factor' | 'targetUtilization'>> & { entryId: string | null };
  scaledNodes: string[];
  projections: Projection[];
  /** The first thing to break as the factor grows, with the factor at which it breaks. */
  firstLimit: { nodeId: string; node: string; labelKey: string; params: Record<string, string | number>; atFactor: number } | null;
  missing: { nodeId: string; node: string; key: string }[];
}

/** The nodes and flows a scenario scaled from one entry reaches. */
export function reach(model: SystemModel, entryId: string): { nodes: Set<string>; channels: Set<string> } {
  const nodes = new Set<string>([entryId]);
  const channels = new Set<string>();
  const queue = [entryId];
  while (queue.length) {
    const id = queue.shift() as string;
    for (const edge of model.edges.filter((item) => item.from === id)) {
      if (edge.kind === 'produces') {
        if (edge.isDlq) continue;
        const key = `${edge.to}|${edge.channel ?? ''}`;
        if (channels.has(key)) continue;
        channels.add(key);
        nodes.add(edge.to);
        for (const consumer of model.edges.filter((item) => item.kind === 'consumes' && item.to === edge.to && item.channel === edge.channel)) {
          if (!nodes.has(consumer.from)) {
            nodes.add(consumer.from);
            queue.push(consumer.from);
          }
        }
      } else if (edge.kind === 'calls' || edge.kind === 'uses') {
        if (!nodes.has(edge.to)) {
          nodes.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
  }
  return { nodes, channels };
}

function round(value: number): number {
  return Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 100) / 100;
}

export function simulate(model: SystemModel, scenario: Scenario): Simulation {
  const factor = Math.max(0, scenario.factor);
  const target = Math.min(Math.max(scenario.targetUtilization ?? model.targetUtilization, 0.1), 1);
  const scope = scenario.entryId ? reach(model, scenario.entryId) : null;
  const projections: Projection[] = [];
  const missing: Simulation['missing'] = [];
  const breaks: { nodeId: string; node: string; labelKey: string; params: Record<string, string | number>; atFactor: number }[] = [];

  for (const node of model.nodes.filter((item) => item.enabled)) {
    const nodeScaled = !scope || scope.nodes.has(node.id);
    const byKey = new Map<string, Projection>();
    const ordered = [...node.dimensions].sort((a, b) => (a.parts ? 1 : 0) - (b.parts ? 1 : 0));
    for (const dimension of ordered) {
      const channelScaled = dimension.channel ? !scope || scope.channels.has(`${node.id}|${dimension.channel}`) || (node.role !== 'hub' && nodeScaled) : nodeScaled;
      const scaled = dimension.scales === 'load' && channelScaled;
      let projected: number | null;
      if (dimension.parts) {
        const parts = dimension.parts.map((key) => byKey.get(key)).filter((item): item is Projection => Boolean(item));
        projected = parts.length && parts.every((item) => item.projected !== null) ? parts.reduce((total, item) => total + Math.min(item.projected as number, item.limit ?? Number.POSITIVE_INFINITY), 0) : dimension.current;
      } else {
        projected = dimension.current === null ? null : scaled ? dimension.current * factor : dimension.current;
      }
      let unitsRequired: number | null = null;
      let required: number | null = null;
      let outcome: Outcome = 'unknown';
      if (dimension.perUnit !== undefined) {
        if (projected !== null && dimension.perUnit && dimension.perUnit > 0) {
          unitsRequired = Math.max(1, Math.ceil(projected / (dimension.perUnit * target)));
          required = unitsRequired;
          const ceiling = dimension.unitsMax ?? null;
          if (ceiling !== null && unitsRequired > ceiling) outcome = 'blocked';
          else if (dimension.unitsNow !== null && dimension.unitsNow !== undefined && unitsRequired > dimension.unitsNow) outcome = ceiling === null ? 'raise' : 'tight';
          else outcome = 'ok';
          if (dimension.rateSource === 'lower-bound' && outcome !== 'ok') outcome = 'check';
          if (dimension.current && dimension.perUnit && ceiling && dimension.rateSource !== 'lower-bound') breaks.push({ nodeId: node.id, node: node.name, labelKey: dimension.labelKey, params: dimension.params ?? {}, atFactor: (dimension.perUnit * ceiling * (scaled ? 1 : Number.POSITIVE_INFINITY)) / dimension.current });
        } else missing.push({ nodeId: node.id, node: node.name, key: dimension.key });
      } else if (projected !== null && dimension.limit !== null && dimension.limit > 0) {
        required = projected / target;
        const load = projected / dimension.limit;
        outcome = load > 1 ? (dimension.raise === 'none' ? 'blocked' : 'raise') : load >= target ? 'tight' : 'ok';
        if (scaled && dimension.current && dimension.current > 0) breaks.push({ nodeId: node.id, node: node.name, labelKey: dimension.labelKey, params: dimension.params ?? {}, atFactor: dimension.limit / dimension.current });
      } else if (projected === null) missing.push({ nodeId: node.id, node: node.name, key: dimension.key });
      const projection: Projection = {
        nodeId: node.id,
        node: node.name,
        kind: node.kind,
        key: dimension.key,
        labelKey: dimension.labelKey,
        params: dimension.params ?? {},
        unit: dimension.unit,
        scaled,
        current: dimension.current,
        projected,
        limit: dimension.perUnit !== undefined ? (dimension.unitsMax ?? null) : dimension.limit,
        required,
        unitsNow: dimension.unitsNow ?? null,
        unitsRequired,
        unitsMax: dimension.unitsMax ?? null,
        rateSource: dimension.rateSource ?? null,
        raise: dimension.raise,
        outcome,
        load: dimension.perUnit !== undefined ? (unitsRequired !== null && dimension.unitsMax ? unitsRequired / dimension.unitsMax : null) : projected !== null && dimension.limit ? projected / dimension.limit : null,
        assumptionKey: dimension.assumptionKey ?? null,
      };
      byKey.set(dimension.key, projection);
      projections.push(projection);
    }
  }
  const finite = breaks.filter((item) => Number.isFinite(item.atFactor)).sort((a, b) => a.atFactor - b.atFactor);
  const order: Outcome[] = ['blocked', 'raise', 'tight', 'check', 'unknown', 'ok'];
  projections.sort((a, b) => order.indexOf(a.outcome) - order.indexOf(b.outcome) || (b.load ?? 0) - (a.load ?? 0));
  return {
    scenario: { factor, targetUtilization: target, entryId: scenario.entryId ?? null },
    scaledNodes: scope ? [...scope.nodes] : model.nodes.map((node) => node.id),
    projections,
    firstLimit: finite[0] ? { ...finite[0], atFactor: round(finite[0].atFactor) } : null,
    missing,
  };
}

/** The factor that takes one resource from today's rate to a target rate. */
export function factorForRate(model: SystemModel, entryId: string, targetRate: number): number | null {
  const entry = model.nodes.find((node) => node.id === entryId);
  const rate = entry?.throughput.rate ?? null;
  if (!rate || rate <= 0 || targetRate <= 0) return null;
  return targetRate / rate;
}
