import type { ApiDerived } from '@/core/apis/derive';
import { apiHealthFrom, deriveApi, healthEndpointConfig } from '@/core/apis/derive';
import type { EndpointDerived } from '@/core/endpoints/derive';
import { deriveEndpoint } from '@/core/endpoints/derive';
import type { NatsCounters, NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import type { Frame } from '@/core/metrics/flatten';
import { flattenApi, flattenEndpoint, flattenNats, flattenRedis, flattenWorker } from '@/core/metrics/flatten';
import { percentilesOf } from '@/core/metrics/percentiles';
import type { RedisCounters, RedisSnapshot } from '@/core/redis/derive';
import type { ManagedRedis, ProviderRedisMetrics } from '@/core/redis/managed';
import { deriveRedis, evictsWhenFull } from '@/core/redis/derive';
import { evaluateRules } from '@/core/rules/catalog';
import type { ApiConfig, ApiSecret, EndpointConfig, EndpointSecret, NatsConfig, RedisConfig, WorkerConfig } from '@/core/resources/kinds';
import { assertNever } from '@/core/resources/kinds';
import type { ResourceDerived } from '@/core/resources/derived';
import type { RelationInput, WorkerDerived } from '@/core/workers/derive';
import { deriveWorker } from '@/core/workers/derive';
import { prisma } from '@/services/db/client';
import { probeEndpoint } from '@/services/endpoints/probe';
import { reconcileFindings, ruleOverrides } from '@/services/insights/findings';
import type { LiveEntry, LiveStatus } from '@/services/live/cache';
import { liveEntry, peekLive, pushHistory } from '@/services/live/cache';
import { recentFrames, writeFrame } from '@/services/metrics/store';
import { collectNats } from '@/services/nats/monitor';
import { platformInfo } from '@/services/platforms/workers';
import { relationsOfWorker } from '@/services/relations/repo';
import type { ResourceRecord } from '@/services/resources/repo';
import { apiSecretOf, endpointSecretOf, getResource, natsSecretOf, redisSecretOf, workerSecretOf } from '@/services/resources/repo';
import { collectRedis } from '@/services/redis/monitor';
import { memorystoreInstance, memorystoreMetrics } from '@/services/gcp/memorystore';
import { apiTraffic } from '@/services/apis/traffic';
import { consoleSettings } from '@/services/settings/settings';
import { describeError } from '@/core/format/errors';

/** Connections are the part of a NATS snapshot that grows with traffic; the stored copy keeps the busiest. */
const STORED_CONNECTIONS = 50;

/** The latest NATS view, from memory or, after a restart, from the stored state. */
export async function natsDerivedOf(resourceId: string): Promise<NatsDerived | undefined> {
  const live = peekLive(resourceId);
  if (live?.derived?.kind === 'nats') return live.derived;
  const state = await prisma.resourceState.findUnique({ where: { resourceId } });
  const derived = state?.derived as NatsDerived | null | undefined;
  return derived?.kind === 'nats' ? derived : undefined;
}

/** How many recent collections the rolling response-time percentiles are read from. */
const ROLLING_SAMPLES = 40;

/** Percentiles of one history key over the recent collections, with the value just measured. */
function rolling(entry: LiveEntry, key: string, current: number | null) {
  const values = entry.history.slice(-(ROLLING_SAMPLES - 1)).map((frame) => frame.values[key]).filter((value): value is number => typeof value === 'number');
  if (current !== null) values.push(current);
  return percentilesOf(values);
}

async function collectNatsResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as NatsConfig;
  const snapshot = await collectNats(config, await natsSecretOf(resource.id));
  const { derived, counters } = deriveNats(snapshot, entry.kind === 'nats' ? (entry.counters as NatsCounters | null) : null, { dlqStreams: config.dlqStreams });
  entry.counters = counters;
  const status: LiveStatus = derived.server.healthy ? 'UP' : 'DEGRADED';
  return { derived, frame: flattenNats(derived), status, latencyMs: snapshot.latencyMs };
}

/** A service's NATS relations, with the latest view of every server they point at. */
async function natsSide(serviceId: string): Promise<{ inputs: RelationInput[]; nats: Record<string, NatsDerived | undefined> }> {
  const relations = await relationsOfWorker(serviceId);
  const inputs: RelationInput[] = relations.flatMap((relation) =>
    relation.kind === 'consumes' || relation.kind === 'produces' ? [{ id: relation.id, kind: relation.kind, natsResourceId: relation.toId, config: relation.config } as RelationInput] : [],
  );
  const nats: Record<string, NatsDerived | undefined> = {};
  for (const id of new Set(inputs.map((input) => input.natsResourceId))) nats[id] = await natsDerivedOf(id);
  return { inputs, nats };
}

/**
 * A Redis: INFO over a direct connection where wizmoni can reach it, and for a managed
 * instance the provider's view as well — the instance, and its metrics when INFO is out of
 * reach. Either is enough for a reading; only both failing is a failed collection.
 */
async function collectRedisResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as RedisConfig;
  const secret = await redisSecretOf(resource.id);
  let managed: ManagedRedis | null = null;
  let serverCa: string | null = null;
  let providerError: string | null = null;
  if (config.platform === 'gcp_memorystore') {
    try {
      ({ managed, serverCa } = await memorystoreInstance(resource.credentialId, config.memorystore, resource.id));
    } catch (error) {
      providerError = describeError(error);
    }
  }
  const managedAddress = managed?.host ? `${managed.transitEncryption ? 'rediss' : 'redis'}://${managed.host}:${managed.port ?? 6379}` : '';
  const address = config.address || managedAddress;
  let snapshot: RedisSnapshot | null = null;
  let directError: string | null = null;
  if (address) {
    try {
      const tls = serverCa && !config.tls.ca ? { ...config.tls, ca: serverCa } : config.tls;
      snapshot = await collectRedis({ ...config, address, tls }, secret);
    } catch (error) {
      directError = describeError(error);
    }
  }
  let provider: ProviderRedisMetrics | null = null;
  if (config.platform === 'gcp_memorystore' && (managed || !snapshot)) {
    try {
      provider = await memorystoreMetrics(resource.credentialId, config.memorystore, resource.id, snapshot === null);
    } catch (error) {
      providerError ??= describeError(error);
    }
  }
  if (!snapshot && !provider) throw new Error(directError ?? providerError ?? 'There is no address to connect to.');
  const previous = entry.counters && 'commands' in entry.counters ? (entry.counters as RedisCounters) : null;
  const { derived, counters } = deriveRedis({
    snapshot,
    previous,
    rtt: rolling(entry, 'redis.latency_ms', snapshot?.latencyMs ?? null),
    address,
    platform: config.platform,
    managed,
    provider,
    directError,
    providerError,
  });
  entry.counters = counters;
  let status: LiveStatus = 'UP';
  const failing =
    (derived.rates.oom ?? 0) > 0 ||
    (derived.rates.rejected ?? 0) > 0 ||
    (derived.replication.role === 'slave' && derived.replication.linkStatus !== 'up') ||
    derived.persistence.rdbStatus === 'err' ||
    (derived.persistence.aofEnabled && derived.persistence.aofStatus === 'err') ||
    (managed !== null && managed.state !== null && managed.state !== 'READY');
  const full = (derived.memory.usedPct ?? 0) >= 0.95 && !evictsWhenFull(derived.memory.policy);
  if (failing || full || (derived.systemMemoryRatio ?? 0) >= 0.9) status = 'DEGRADED';
  return { derived, frame: flattenRedis(derived), status, latencyMs: snapshot?.latencyMs ?? null };
}

async function collectWorkerResource(resource: ResourceRecord) {
  const config = resource.config as WorkerConfig;
  const secret = await workerSecretOf(resource.id);
  const [platform, side, settings] = await Promise.all([platformInfo(config, resource.credentialId, secret), natsSide(resource.id), consoleSettings()]);
  const derived: WorkerDerived = deriveWorker({
    at: Date.now(),
    config,
    platform,
    relations: side.inputs,
    nats: side.nats,
    targetUtilization: settings.targetUtilization,
  });
  let status: LiveStatus = 'UP';
  if (config.platform !== 'none' && !platform.reachable) status = 'DEGRADED';
  if (derived.instances === 0 && derived.consumes.length > 0) status = 'DOWN';
  return { derived, frame: flattenWorker(derived), status, latencyMs: null };
}

function healthSecret(secret: ApiSecret): EndpointSecret {
  return { password: secret.healthPassword, token: secret.healthToken, header: secret.healthHeader, key: secret.healthKey };
}

/** An API: its platform, its traffic where the platform counts it, its health check from here, and its NATS relations. */
async function collectApiResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as ApiConfig;
  const secret = await apiSecretOf(resource.id);
  const [platform, side, settings, traffic, probe] = await Promise.all([
    platformInfo(config, resource.credentialId, secret),
    natsSide(resource.id),
    consoleSettings(),
    apiTraffic(resource.id, config, resource.credentialId),
    config.health.target ? probeEndpoint(healthEndpointConfig(config.health), healthSecret(secret)) : Promise.resolve(null),
  ]);
  const derived: ApiDerived = deriveApi({
    at: Date.now(),
    config,
    platform,
    relations: side.inputs,
    nats: side.nats,
    targetUtilization: settings.targetUtilization,
    traffic: traffic.traffic,
    trafficError: traffic.error,
    health: probe ? apiHealthFrom(config.health, probe, rolling(entry, 'health.latency_ms', probe.ok ? probe.latencyMs : null)) : null,
  });
  let status: LiveStatus = 'UP';
  if (config.platform !== 'none' && !platform.reachable) status = 'DEGRADED';
  const requestsPerMinute = (derived.traffic?.requestRate ?? 0) * 60;
  if (derived.errorShare !== null && requestsPerMinute >= 10 && derived.errorShare * 100 >= config.errorPct) status = 'DEGRADED';
  if (derived.health && !derived.health.up) status = 'DOWN';
  return { derived, frame: flattenApi(derived), status, latencyMs: derived.health?.latencyMs ?? null };
}

async function collectEndpointResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as EndpointConfig;
  const probe = await probeEndpoint(config, await endpointSecretOf(resource.id));
  const derived: EndpointDerived = deriveEndpoint(config, probe, rolling(entry, 'endpoint.latency_ms', probe.ok ? probe.latencyMs : null));
  const status: LiveStatus = !derived.up ? 'DOWN' : derived.slow ? 'DEGRADED' : 'UP';
  return { derived, frame: flattenEndpoint(derived), status, latencyMs: derived.latencyMs };
}

function collectByKind(resource: ResourceRecord, entry: LiveEntry) {
  switch (resource.kind) {
    case 'nats':
      return collectNatsResource(resource, entry);
    case 'redis':
      return collectRedisResource(resource, entry);
    case 'worker':
      return collectWorkerResource(resource);
    case 'api':
      return collectApiResource(resource, entry);
    case 'endpoint':
      return collectEndpointResource(resource, entry);
    default:
      return assertNever(resource.kind);
  }
}

function storedCopy(derived: ResourceDerived): object {
  if (derived.kind === 'nats') return { ...derived, connections: derived.connections.slice(0, STORED_CONNECTIONS) };
  return derived;
}

/** The stored last state is a fallback for a fresh process; it is rewritten when it changes, else once a minute. */
const STATE_WRITE_EVERY_MS = 60_000;

/** One full pass over a resource: read it, derive, store the frame, run the rules. */
export async function collectResource(resourceId: string): Promise<void> {
  const resource = await getResource(resourceId);
  if (!resource || !resource.enabled) return;
  const project = await prisma.project.findUnique({ where: { id: resource.projectId } });
  if (!project) return;

  const entry = liveEntry(resource);
  if (entry.running) return;
  entry.running = true;
  try {
    if (!entry.historyLoaded) {
      entry.history = await recentFrames(resource.id, 120).catch(() => []);
      entry.historyLoaded = true;
    }

    const at = Date.now();
    let error: string | null = null;
    let frame: Frame | null = null;
    try {
      const result = await collectByKind(resource, entry);
      entry.derived = result.derived;
      entry.status = result.status;
      entry.latencyMs = result.latencyMs;
      entry.lastSuccessAt = at;
      frame = result.frame;
    } catch (failure) {
      error = describeError(failure);
      entry.status = 'DOWN';
    }
    entry.error = error;
    entry.collectedAt = at;

    if (frame) {
      pushHistory(entry, { at, values: frame });
      await writeFrame(resource.id, at, frame);
    }

    const signature = `${entry.status}|${error ?? ''}`;
    const stateDue = entry.stateWrittenAt === null || entry.stateSignature !== signature || at - entry.stateWrittenAt >= STATE_WRITE_EVERY_MS;
    if (stateDue) {
      await prisma.resourceState.upsert({
        where: { resourceId: resource.id },
        create: {
          resourceId: resource.id,
          status: entry.status,
          lastCollectedAt: new Date(at),
          lastSuccessAt: entry.lastSuccessAt ? new Date(entry.lastSuccessAt) : null,
          lastError: error,
          latencyMs: entry.latencyMs,
          derived: entry.derived ? storedCopy(entry.derived) : undefined,
        },
        update: {
          status: entry.status,
          lastCollectedAt: new Date(at),
          lastSuccessAt: entry.lastSuccessAt ? new Date(entry.lastSuccessAt) : null,
          lastError: error,
          latencyMs: entry.latencyMs,
          ...(frame && entry.derived ? { derived: storedCopy(entry.derived) } : {}),
        },
      });
      entry.stateWrittenAt = at;
      entry.stateSignature = signature;
    }

    const hits = evaluateRules(
      {
        now: at,
        resource: { id: resource.id, name: resource.name, kind: resource.kind, config: resource.config },
        derived: error ? null : entry.derived,
        error,
        history: entry.history,
      },
      await ruleOverrides(resource.projectId),
    );
    await reconcileFindings({
      projectId: resource.projectId,
      projectSlug: project.slug,
      resourceId: resource.id,
      resourceName: resource.name,
      hits,
      collectionFailed: error !== null,
    });
  } finally {
    entry.running = false;
  }
}
