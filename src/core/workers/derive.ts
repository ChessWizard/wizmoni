import type { ConsumerDerived, NatsDerived, StreamDerived } from '../nats/derive';
import type { ManagedDatabase } from '../postgres/managed';
import type { ConsumesConfig, ProducesConfig, ShownPlatform, WorkerConfig } from '../resources/kinds';
import { shownPlatform } from '../resources/kinds';
import type { CapacityEstimate } from './capacity';
import { estimateCapacity } from './capacity';
import type { PlatformInstance, PlatformNote } from './instances';

/** What a platform API reported about the worker's compute, when it is connected. */
export interface PlatformInfo {
  reachable: boolean;
  error?: string;
  instances: number | null;
  minInstances: number | null;
  maxInstances: number | null;
  manualInstances: number | null;
  scalingMode: string | null;
  cpuThrottled: boolean | null;
  cpuUtilization: number | null;
  memoryUtilization: number | null;
  ready: boolean | null;
  restarts: number | null;
  revision: string | null;
  image: string | null;
  cpuLimit: string | null;
  memoryLimit: string | null;
  /** Requests one instance serves at once, where the platform sets it (Cloud Run). */
  concurrencyLimit: number | null;
  /** The address the platform serves the service at, when it gives one. */
  url: string | null;
  /** The runs of a job by their names. Readings from before 0.1.0-beta.20 hold the newest one in `revision` instead of `latest`. */
  job?: { lastFinished: string | null; lastState: string | null; latest?: string | null };
  /** Each instance on its own, where the platform names them. */
  instanceList?: PlatformInstance[];
  /** Why there is no instance, or fewer than there should be. */
  note?: PlatformNote | null;
  /** The storage of a managed database or a machine, in bytes, where the cloud tells it. */
  disk?: { used: number; size: number };
  /** What the cloud says about a database it runs. */
  managed?: ManagedDatabase;
  /** The App Service plan whose size and number of instances every app on it gets. */
  shared?: { plan: string; apps: number };
}

export const EMPTY_PLATFORM: PlatformInfo = {
  reachable: false,
  instances: null,
  minInstances: null,
  maxInstances: null,
  manualInstances: null,
  scalingMode: null,
  cpuThrottled: null,
  cpuUtilization: null,
  memoryUtilization: null,
  ready: null,
  restarts: null,
  revision: null,
  image: null,
  cpuLimit: null,
  memoryLimit: null,
  concurrencyLimit: null,
  url: null,
};

export interface ConsumePerf {
  relationId: string;
  natsResourceId: string;
  mode: 'durable' | 'core';
  stream: string;
  consumer: string;
  subject: string;
  found: boolean;
  inputRate: number | null;
  ackRate: number | null;
  arrivalRate: number | null;
  backlog: number;
  backlogGrowth: number | null;
  saturation: number | null;
  pushBound: boolean | null;
  instancesFromNats: number | null;
  drainEtaSec: number | null;
  redelivered: number;
  deliveryAmplification: number | null;
  capacity: CapacityEstimate;
}

export interface ProducePerf {
  relationId: string;
  natsResourceId: string;
  stream: string;
  subjects: string[];
  found: boolean;
  /** A dead-letter stream, which stays quiet while nothing fails. */
  isDlq: boolean;
  pubRate: number | null;
  bytesRate: number | null;
}

export interface WorkerDerived {
  kind: 'worker';
  at: number;
  platform: ShownPlatform;
  platformInfo: PlatformInfo;
  instances: number | null;
  instancesSource: 'platform' | 'nats' | 'unknown';
  consumes: ConsumePerf[];
  produces: ProducePerf[];
  throughput: {
    ackRate: number | null;
    arrivalRate: number | null;
    backlog: number;
  };
}

export interface RelationInput {
  id: string;
  kind: 'consumes' | 'produces';
  natsResourceId: string;
  config: ConsumesConfig | ProducesConfig;
}

/** A queue holding at least this many seconds of work means the instances are busy. */
const QUEUED_SECONDS = 5;

function sum(values: (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null);
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function findStream(nats: NatsDerived | undefined, name: string): StreamDerived | undefined {
  return nats?.streams.find((stream) => stream.name === name);
}

/**
 * A connection name pattern from the worker's configuration: an exact name, or a pattern
 * with * as a wildcard ("order-worker-*"). Empty means "do not match by name".
 */
export function connectionNameMatcher(pattern: string): ((name: string) => boolean) | null {
  const trimmed = pattern.trim();
  if (!trimmed) return null;
  if (!trimmed.includes('*')) return (name) => name === trimmed;
  const source = trimmed
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  const regex = new RegExp(`^${source}$`);
  return (name) => regex.test(name);
}

/** Connections on one server whose name matches, or null when the server's connection list is unknown. */
function namedConnections(server: NatsDerived | undefined, matches: (name: string) => boolean): number | null {
  if (!server) return null;
  if (server.connections.length === 0 && server.server.connections > 0) return null;
  return server.connections.filter((connection) => matches(connection.name)).length;
}

function findConsumer(nats: NatsDerived | undefined, stream: string, name: string): ConsumerDerived | undefined {
  return nats?.consumers.find((consumer) => consumer.stream === stream && consumer.name === name);
}

/**
 * A worker seen from both sides: what its platform says it runs, and what NATS says it
 * drains. The instance count prefers the platform; without one, the NATS connections whose
 * name matches the worker's connection name; without that, the connections subscribed to a
 * push consumer's delivery subject. A pull consumer alone cannot tell how many instances
 * fetch from it, so the count stays unknown rather than zero.
 */
export function deriveWorker(input: {
  at: number;
  config: WorkerConfig;
  platform: PlatformInfo;
  relations: RelationInput[];
  nats: Record<string, NatsDerived | undefined>;
  targetUtilization: number;
}): WorkerDerived {
  const { config, platform, relations, nats } = input;

  const consumesRelations = relations.filter((relation) => relation.kind === 'consumes');
  const natsInstances = consumesRelations
    .map((relation) => {
      const cfg = relation.config as ConsumesConfig;
      if (cfg.mode !== 'durable') return null;
      return findConsumer(nats[relation.natsResourceId], cfg.stream, cfg.consumer)?.instances ?? null;
    })
    .filter((value): value is number => value !== null);

  const matches = connectionNameMatcher(config.natsConnectionName);
  const serverIds = [...new Set(relations.map((relation) => relation.natsResourceId))];
  const byName = matches
    ? serverIds.map((id) => namedConnections(nats[id], matches)).filter((value): value is number => value !== null)
    : [];

  let instances: number | null = null;
  let instancesSource: WorkerDerived['instancesSource'] = 'unknown';
  if (platform.reachable && platform.instances !== null) {
    instances = platform.instances;
    instancesSource = 'platform';
  } else if (byName.length) {
    instances = Math.max(...byName);
    instancesSource = 'nats';
  } else if (natsInstances.length) {
    instances = Math.max(...natsInstances);
    instancesSource = 'nats';
  }

  const consumes: ConsumePerf[] = consumesRelations.map((relation) => {
    const cfg = relation.config as ConsumesConfig;
    const server = nats[relation.natsResourceId];
    const stream = findStream(server, cfg.stream);
    const consumer = cfg.mode === 'durable' ? findConsumer(server, cfg.stream, cfg.consumer) : undefined;
    const ackRate = consumer?.ackRate ?? (cfg.mode === 'core' ? stream?.pubRate ?? null : null);
    const arrivalRate = consumer?.arrivalRate ?? (cfg.mode === 'core' ? stream?.pubRate ?? null : null);
    const backlog = consumer?.backlog ?? 0;
    const queuedSeconds = consumer && ackRate !== null && ackRate > 0 ? consumer.pending / ackRate : null;
    const saturated =
      consumer !== undefined &&
      backlog > 0 &&
      ((consumer.saturation !== null && consumer.saturation >= 0.8) ||
        (consumer.pending > 0 && (queuedSeconds === null || queuedSeconds >= QUEUED_SECONDS)));

    return {
      relationId: relation.id,
      natsResourceId: relation.natsResourceId,
      mode: cfg.mode,
      stream: cfg.stream,
      consumer: cfg.consumer,
      subject: cfg.subject,
      found: cfg.mode === 'durable' ? consumer !== undefined : stream !== undefined,
      inputRate: stream?.pubRate ?? null,
      ackRate,
      arrivalRate,
      backlog,
      backlogGrowth: consumer?.backlogGrowth ?? null,
      saturation: consumer?.saturation ?? null,
      pushBound: consumer?.pushBound ?? null,
      instancesFromNats: consumer?.instances ?? null,
      drainEtaSec: consumer?.drainEtaSec ?? null,
      redelivered: consumer?.redelivered ?? 0,
      deliveryAmplification: consumer?.deliveryAmplification ?? null,
      capacity: estimateCapacity({
        arrivalRate,
        ackRate,
        backlog,
        instances,
        concurrency: config.concurrency,
        configuredRate: config.perInstanceRate,
        saturated,
        targetUtilization: input.targetUtilization,
        maxInstances: platform.maxInstances,
      }),
    };
  });

  const produces: ProducePerf[] = relations
    .filter((relation) => relation.kind === 'produces')
    .map((relation) => {
      const cfg = relation.config as ProducesConfig;
      const stream = findStream(nats[relation.natsResourceId], cfg.stream);
      return {
        relationId: relation.id,
        natsResourceId: relation.natsResourceId,
        stream: cfg.stream,
        subjects: cfg.subjects,
        found: stream !== undefined,
        isDlq: stream?.isDlq ?? false,
        pubRate: stream?.pubRate ?? null,
        bytesRate: stream?.bytesRate ?? null,
      };
    });

  return {
    kind: 'worker',
    at: input.at,
    platform: shownPlatform(config),
    platformInfo: platform,
    instances,
    instancesSource,
    consumes,
    produces,
    throughput: {
      ackRate: sum(consumes.map((item) => item.ackRate)),
      arrivalRate: sum(consumes.map((item) => item.arrivalRate)),
      backlog: consumes.reduce((total, item) => total + item.backlog, 0),
    },
  };
}
