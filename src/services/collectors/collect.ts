import type { ApiDerived, ApiView } from '@/core/apis/derive';
import { apiHealthFrom, deriveApi, healthEndpointConfig } from '@/core/apis/derive';
import type { ClickHouseCounters, ClickHouseDerived } from '@/core/clickhouse/derive';
import { deriveClickHouse } from '@/core/clickhouse/derive';
import type { PostgresCounters, PostgresDerived } from '@/core/postgres/derive';
import { derivePostgres } from '@/core/postgres/derive';
import type { ClusterDerived, MemberReading, MemberStatus } from '@/core/clusters/derive';
import { clusterStatus, mergeClickHouse, mergeNats, mergeRedis } from '@/core/clusters/derive';
import type { EndpointDerived } from '@/core/endpoints/derive';
import { deriveEndpoint } from '@/core/endpoints/derive';
import { deriveMachine, machineStopped, troubledContainers } from '@/core/machines/derive';
import type { NatsCounters, NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import type { Frame } from '@/core/metrics/flatten';
import { flattenApi, flattenClickHouse, flattenCluster, flattenEndpoint, flattenMachine, flattenNats, flattenPlatform, flattenPostgres, flattenProxy, flattenRedis, flattenStack, flattenWebapp, flattenWorker, flattenZitadel } from '@/core/metrics/flatten';
import type { NatsSnapshot } from '@/core/nats/monitor';
import { percentilesOf } from '@/core/metrics/percentiles';
import type { RedisCounters, RedisDerived, RedisSnapshot } from '@/core/redis/derive';
import type { ManagedRedis, ProviderRedisMetrics } from '@/core/redis/managed';
import { deriveRedis, evictsWhenFull } from '@/core/redis/derive';
import { evaluateRules } from '@/core/rules/catalog';
import { activeKey } from '@/core/rules/types';
import { servingRate } from '@/core/rules/api-rules';
import { accessGap, classifyFailure, targetSide, verdictOf } from '@/core/insights/reach';
import type { ApiConfig, ApiSecret, ClickHouseConfig, ClusterConfig, EndpointConfig, EndpointSecret, MachineConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, ServerHostConfig, StackConfig, WebappConfig, WorkerConfig, ZitadelConfig } from '@/core/resources/kinds';
import { assertNever } from '@/core/resources/kinds';
import type { ProxyCounters } from '@/core/proxies/derive';
import { deriveProxy, downPools, proxyReachable } from '@/core/proxies/derive';
import type { StackMemberReading, StackMemberStatus } from '@/core/stacks/derive';
import { deriveStack, stackStatus } from '@/core/stacks/derive';
import type { WebappDerived } from '@/core/webapps/derive';
import { deriveWeb } from '@/core/webapps/derive';
import type { ZitadelCounters } from '@/core/zitadel/derive';
import { deriveZitadel } from '@/core/zitadel/derive';
import type { ResourceDerived } from '@/core/resources/derived';
import type { RelationInput, WorkerDerived } from '@/core/workers/derive';
import { deriveWorker } from '@/core/workers/derive';
import { nothingRuns, partlyRuns } from '@/core/workers/instances';
import { prisma } from '@/services/db/client';
import { probeEndpoint } from '@/services/endpoints/probe';
import { reconcileFindings, ruleOverrides } from '@/services/insights/findings';
import type { LiveEntry, LiveStatus } from '@/services/live/cache';
import { liveEntry, peekLive, pushHistory } from '@/services/live/cache';
import { recentFrames, writeFrame } from '@/services/metrics/store';
import { collectNats } from '@/services/nats/monitor';
import { hostPlatform } from '@/services/hosts/platform';
import { platformInfo } from '@/services/platforms/workers';
import { relationsOfWorker } from '@/services/relations/repo';
import type { ResourceRecord } from '@/services/resources/repo';
import { apiSecretOf, clickhouseSecretOf, clusterMembers, endpointSecretOf, getResource, natsSecretOf, postgresSecretOf, proxySecretOf, rawSecretOf, redisSecretOf, stackMembers, workerSecretOf, zitadelSecretOf } from '@/services/resources/repo';
import { readProxy } from '@/services/proxies/monitor';
import { PAGE_STATUS, readWeb } from '@/services/webapps/read';
import { readZitadel } from '@/services/zitadel/monitor';
import { collectClickHouse } from '@/services/clickhouse/monitor';
import { collectPostgres } from '@/services/postgres/monitor';
import { latestCertificates } from '@/services/certs/check';
import { ruleData } from '@/services/insights/rule-data';
import { collectRedis } from '@/services/redis/monitor';
import { managedRedisInstance, managedRedisMetrics } from '@/services/redis/managed';
import { apiTraffic } from '@/services/apis/traffic';
import { consoleSettings } from '@/services/settings/settings';
import { inProject } from '@/services/remote/context';
import { readMachine } from '@/services/machines/monitor';
import { describeError } from '@/core/format/errors';
import '@/services/incidents/register';
import { noteVersion } from '@/services/deploys/record';
import { noteReach, reachContext } from './reach';

/** Connections are the part of a NATS snapshot that grows with traffic; the stored copy keeps the busiest. */
const STORED_CONNECTIONS = 50;

/**
 * The latest NATS view, from memory or, after a restart, from the stored state. For a NATS
 * cluster it is the cluster's merged view: every stream and consumer once, from its leader.
 */
export async function natsDerivedOf(resourceId: string): Promise<NatsDerived | undefined> {
  const live = peekLive(resourceId);
  if (live?.derived?.kind === 'nats') return live.derived;
  if (live?.derived?.kind === 'cluster' && live.derived.nats) return live.derived.nats;
  const state = await prisma.resourceState.findUnique({ where: { resourceId } });
  const derived = state?.derived as ResourceDerived | null | undefined;
  if (derived?.kind === 'nats') return derived;
  if (derived?.kind === 'cluster' && derived.nats) return derived.nats;
  return undefined;
}

/** Subject → ids of the connections subscribed to it, from a connection list read with subscriptions. */
function subscriberMap(snapshot: NatsSnapshot): Record<string, number[]> | null {
  if (!snapshot.connz) return null;
  const map: Record<string, number[]> = {};
  for (const connection of snapshot.connz.connections ?? []) {
    for (const subject of connection.subscriptions_list ?? []) (map[subject] ??= []).push(connection.cid);
  }
  return map;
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
  entry.subscribers = subscriberMap(snapshot);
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
  const cloud = config.platform !== 'self_managed';
  if (cloud) {
    try {
      ({ managed, serverCa } = await managedRedisInstance(config, resource.credentialId, resource.id));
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
  if (cloud && (managed || !snapshot)) {
    try {
      provider = await managedRedisMetrics(config, resource.credentialId, resource.id, snapshot === null);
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

async function collectPostgresResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as PostgresConfig;
  const snapshot = await collectPostgres(resource.id, config, await postgresSecretOf(resource.id));
  const previous = entry.counters && 'ownTotal' in entry.counters ? (entry.counters as PostgresCounters) : null;
  const { derived, counters } = derivePostgres(snapshot, previous);
  entry.counters = counters;
  let status: LiveStatus = 'UP';
  const lostSlot = derived.replication.slots.some((slot) => slot.walStatus === 'lost');
  const brokenReceiver = derived.server.role === 'standby' && derived.replication.receiver !== null && derived.replication.receiver.status !== 'streaming';
  if ((derived.connections.share ?? 0) >= 0.95 || derived.wraparound.share >= 0.5 || lostSlot || brokenReceiver) status = 'DEGRADED';
  return { derived, frame: flattenPostgres(derived), status, latencyMs: snapshot.latencyMs };
}

/** A ClickHouse server: its system tables over HTTP, without the load wizmoni's own reading puts on it. */
async function collectClickHouseResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as ClickHouseConfig;
  const snapshot = await collectClickHouse(resource.id, config, await clickhouseSecretOf(resource.id));
  const previous = entry.counters && 'errors' in entry.counters && 'events' in entry.counters ? (entry.counters as ClickHouseCounters) : null;
  const { derived, counters } = deriveClickHouse(snapshot, previous);
  entry.counters = counters;
  let status: LiveStatus = 'UP';
  const fullDisk = derived.disks.some((disk) => (disk.usedShare ?? 0) >= 0.95);
  if (derived.replication.readonly > 0 || (derived.parts.rejectedRate ?? 0) > 0 || fullDisk || (derived.memory.share ?? 0) >= 0.95 || derived.replication.keeperSession === false) status = 'DEGRADED';
  return { derived, frame: flattenClickHouse(derived), status, latencyMs: snapshot.latencyMs };
}

/** The latest reading of each member: from memory, or from the stored state after a restart. */
async function memberReadings<D>(members: ResourceRecord[]): Promise<MemberReading<D>[]> {
  const missing = members.filter((member) => !peekLive(member.id)?.collectedAt).map((member) => member.id);
  const stored = missing.length ? await prisma.resourceState.findMany({ where: { resourceId: { in: missing } } }) : [];
  return members.map((member) => {
    const live = peekLive(member.id);
    if (live?.collectedAt) {
      return {
        id: member.id,
        name: member.name,
        status: live.status as MemberStatus,
        enabled: member.enabled,
        collectedAt: live.lastSuccessAt === live.collectedAt ? live.collectedAt : live.lastSuccessAt,
        intervalSec: member.intervalSec,
        error: live.error,
        derived: (live.derived as D | null) ?? null,
        subscribers: live.subscribers ?? null,
      };
    }
    const state = stored.find((row) => row.resourceId === member.id);
    return {
      id: member.id,
      name: member.name,
      status: (state?.status as MemberStatus | undefined) ?? 'UNKNOWN',
      enabled: member.enabled,
      collectedAt: state?.lastSuccessAt?.getTime() ?? null,
      intervalSec: member.intervalSec,
      error: state?.lastError ?? null,
      derived: (state?.derived as D | null) ?? null,
      subscribers: null,
    };
  });
}

/**
 * A cluster: its members are collected as resources of their own; the cluster reads their
 * latest readings and merges them, each NATS stream and consumer from its leader. It opens no
 * connection of its own, so a cluster adds no load to the servers it describes.
 */
async function collectClusterResource(resource: ResourceRecord) {
  const config = resource.config as ClusterConfig;
  const members = (await clusterMembers(resource.id)).filter((member) => member.kind === config.memberKind);
  if (!members.length) throw new Error('collect.error.cluster');
  const now = Date.now();
  let derived: ClusterDerived;
  if (config.memberKind === 'nats') {
    derived = mergeNats({ name: resource.name, members: await memberReadings<NatsDerived>(members), now, quorum: config.quorum, entryStreams: config.entryStreams });
  } else if (config.memberKind === 'redis') {
    derived = mergeRedis({ members: await memberReadings<RedisDerived>(members), now, quorum: config.quorum });
  } else {
    derived = mergeClickHouse({ members: await memberReadings<ClickHouseDerived>(members), now, quorum: config.quorum });
  }
  if (derived.health.up === 0) throw new Error(`None of the ${members.length} members has a fresh reading.`);
  return { derived, frame: flattenCluster(derived), status: clusterStatus(derived) as LiveStatus, latencyMs: null };
}

function assertAccess(error: string | null | undefined): void {
  if (error && accessGap(classifyFailure(error))) throw new Error(error);
}

async function collectWorkerResource(resource: ResourceRecord) {
  const config = resource.config as WorkerConfig;
  const secret = await workerSecretOf(resource.id);
  const [platform, side, settings] = await Promise.all([platformInfo(config, resource.credentialId, secret), natsSide(resource.id), consoleSettings()]);
  assertAccess(platform.error);
  const derived: WorkerDerived = deriveWorker({
    at: Date.now(),
    config,
    platform,
    relations: side.inputs,
    nats: side.nats,
    targetUtilization: settings.targetUtilization,
  });
  let status: LiveStatus = 'UP';
  if (config.platform !== 'none' && !platform.reachable) status = 'UNKNOWN';
  if (partlyRuns(platform)) status = 'DEGRADED';
  if ((derived.instances === 0 && derived.consumes.length > 0) || nothingRuns(platform)) status = 'DOWN';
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
  assertAccess(platform.error);
  if (classifyFailure(probe?.error) === 'agent') assertAccess(probe?.error);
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
  if (config.platform !== 'none' && !platform.reachable && !derived.health && !derived.traffic) status = 'UNKNOWN';
  if (partlyRuns(platform)) status = 'DEGRADED';
  const requestsPerMinute = (derived.traffic?.requestRate ?? 0) * 60;
  if (derived.errorShare !== null && requestsPerMinute >= 10 && derived.errorShare * 100 >= config.errorPct) status = 'DEGRADED';
  if (derived.health && !derived.health.up) status = apiHealthStatus(derived);
  if (nothingRuns(platform) && !derived.health?.up) status = 'DOWN';
  return { derived, frame: flattenApi(derived), status, latencyMs: derived.health?.latencyMs ?? null };
}

async function collectWebappResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as WebappConfig;
  const secret = await apiSecretOf(resource.id);
  const ownCheck = Boolean(config.health.target);
  const [platform, side, settings, traffic, checked, web] = await Promise.all([
    platformInfo(config, resource.credentialId, secret),
    natsSide(resource.id),
    consoleSettings(),
    apiTraffic(resource.id, config, resource.credentialId),
    ownCheck ? probeEndpoint(healthEndpointConfig(config.health), healthSecret(secret)) : Promise.resolve(null),
    config.url ? readWeb(resource.id, config, secret) : Promise.resolve(null),
  ]);
  assertAccess(platform.error);
  const home = web?.home ?? null;
  const probe = checked ?? (home ? { at: web?.snapshot.at ?? Date.now(), ok: home.reading.ok, latencyMs: home.reading.latencyMs, statusCode: home.reading.statusCode, error: home.reading.error, certificate: home.certificate } : null);
  if (classifyFailure(probe?.error) === 'agent') assertAccess(probe?.error);
  const health = ownCheck ? config.health : { ...config.health, target: config.url, method: 'GET' as const, expectStatus: PAGE_STATUS, bodyContains: '' };
  const base = deriveApi({
    at: Date.now(),
    config,
    platform,
    relations: side.inputs,
    nats: side.nats,
    targetUtilization: settings.targetUtilization,
    traffic: traffic.traffic,
    trafficError: traffic.error,
    health: probe ? apiHealthFrom(health, probe, rolling(entry, 'health.latency_ms', probe.ok ? probe.latencyMs : null)) : null,
  });
  const derived: WebappDerived = { ...base, kind: 'webapp', web: web ? deriveWeb(config, web.snapshot, rolling(entry, 'web.latency_ms', home?.reading.ok ? home.reading.latencyMs : null)) : null };
  const known = derived.web !== null || derived.health !== null || derived.traffic !== null || derived.instances !== null || platform.reachable;
  let status: LiveStatus = known ? 'UP' : 'UNKNOWN';
  const requestsPerMinute = (derived.traffic?.requestRate ?? 0) * 60;
  if (derived.errorShare !== null && requestsPerMinute >= 10 && derived.errorShare * 100 >= config.errorPct) status = 'DEGRADED';
  if (partlyRuns(platform) || derived.web?.pages.some((page) => !page.up)) status = 'DEGRADED';
  if (derived.health && !derived.health.up) status = apiHealthStatus(derived);
  if (nothingRuns(platform) && !derived.health?.up) status = 'DOWN';
  return { derived, frame: flattenWebapp(derived), status, latencyMs: home?.reading.latencyMs ?? derived.health?.latencyMs ?? null };
}

async function collectProxyResource(resource: ResourceRecord, entry: LiveEntry): Promise<Collected> {
  const config = resource.config as ProxyConfig;
  const snapshot = await readProxy(resource, await proxySecretOf(resource.id));
  assertAccess(snapshot.statusError ?? snapshot.platform?.error);
  const previous = entry.counters && 'proxyAt' in entry.counters ? (entry.counters as ProxyCounters) : null;
  const { derived, counters } = deriveProxy(config, snapshot, previous);
  entry.counters = counters;
  if (!proxyReachable(derived)) throw new Error(snapshot.statusError ?? derived.sites.find((site) => site.error)?.error ?? snapshot.platform?.error ?? snapshot.logError ?? 'collect.error.proxy');
  const failed = derived.sites.filter((site) => !site.up).length;
  const requestsPerMinute = (derived.traffic.requestRate ?? 0) * 60;
  const errors = derived.traffic.errorShare !== null && requestsPerMinute >= 10 && derived.traffic.errorShare * 100 >= config.errorPct;
  let status: LiveStatus = 'UP';
  if (errors || failed > 0 || downPools(derived).length > 0 || derived.configOk === false || (derived.status.configured && !derived.status.reachable) || derived.platformInfo?.ready === false) status = 'DEGRADED';
  if ((derived.sites.length > 0 && failed === derived.sites.length) || (nothingRuns(derived.platformInfo) && !derived.sites.some((site) => site.up))) status = 'DOWN';
  return { derived, frame: flattenProxy(derived), status, latencyMs: derived.traffic.latency.p95 ?? derived.status.latencyMs ?? derived.sites[0]?.latencyMs ?? null };
}

async function collectZitadelResource(resource: ResourceRecord, entry: LiveEntry): Promise<Collected> {
  const config = resource.config as ZitadelConfig;
  const secret = await zitadelSecretOf(resource.id);
  const snapshot = await readZitadel(resource, secret);
  const { discovery, ready } = snapshot;
  if (discovery.statusCode === null && ready?.ok !== true && snapshot.metrics === null && snapshot.api === null) throw new Error(discovery.error ?? 'ZITADEL did not answer.');
  assertAccess(discovery.error);
  const previous = entry.counters && 'zitadelAt' in entry.counters ? (entry.counters as ZitadelCounters) : null;
  const { derived, counters } = deriveZitadel(config, Boolean(secret.token), snapshot, previous, rolling(entry, 'zt.latency_ms', discovery.ok ? discovery.latencyMs : null));
  entry.counters = counters;
  let status: LiveStatus = 'UP';
  if (derived.ready === false || derived.platformInfo?.ready === false || (derived.pool.share ?? 0) >= 0.95) status = 'DEGRADED';
  if (!derived.up) status = discovery.statusCode !== null && discovery.statusCode < 500 ? 'DEGRADED' : 'DOWN';
  return { derived, frame: flattenZitadel(derived), status, latencyMs: derived.latencyMs };
}

async function stackReadings(members: ResourceRecord[]): Promise<StackMemberReading[]> {
  const readings = await memberReadings<ResourceDerived>(members);
  return readings.map((reading, index) => {
    const member = members[index];
    return {
      id: reading.id,
      name: reading.name,
      kind: member.kind as StackMemberReading['kind'],
      memberKind: member.kind === 'cluster' ? (member.config as ClusterConfig).memberKind : null,
      status: reading.status as StackMemberStatus,
      enabled: reading.enabled,
      collectedAt: reading.collectedAt,
      intervalSec: reading.intervalSec,
      error: reading.error,
      derived: reading.derived,
    };
  });
}

async function collectStackResource(resource: ResourceRecord): Promise<Collected> {
  const members = await stackMembers(resource.id);
  if (!members.length) throw new Error('collect.error.stack');
  const derived = deriveStack({ at: Date.now(), config: resource.config as StackConfig, members: await stackReadings(members) });
  return { derived, frame: flattenStack(derived), status: stackStatus(derived), latencyMs: null };
}

function apiHealthStatus(derived: ApiView): LiveStatus {
  const failure = classifyFailure(derived.health?.error, derived.health?.statusCode ?? null) ?? 'other';
  const serving = servingRate(derived);
  if (serving !== null && serving > 0) return 'DEGRADED';
  if (targetSide(failure)) return 'DOWN';
  return failure === 'http' ? 'DEGRADED' : 'UNKNOWN';
}

function readFailure(derived: ResourceDerived | null): { error: string | null; statusCode: number | null } {
  if (derived?.kind === 'endpoint' && !derived.up) return { error: derived.error ?? 'failed', statusCode: derived.statusCode };
  if ((derived?.kind === 'api' || derived?.kind === 'webapp') && derived.health && !derived.health.up) return { error: derived.health.error ?? 'failed', statusCode: derived.health.statusCode };
  if (derived?.kind === 'zitadel' && !derived.up) return { error: derived.error ?? 'failed', statusCode: derived.statusCode };
  if (derived?.kind === 'proxy' && derived.status.configured && !derived.status.reachable) return { error: derived.status.error ?? 'failed', statusCode: null };
  if ((derived?.kind === 'api' || derived?.kind === 'webapp' || derived?.kind === 'worker') && derived.platform !== 'none' && !derived.platformInfo.reachable) return { error: derived.platformInfo.error ?? 'platform', statusCode: null };
  return { error: null, statusCode: null };
}

async function collectEndpointResource(resource: ResourceRecord, entry: LiveEntry) {
  const config = resource.config as EndpointConfig;
  const probe = await probeEndpoint(config, await endpointSecretOf(resource.id));
  assertAccess(probe.error);
  const derived: EndpointDerived = deriveEndpoint(config, probe, rolling(entry, 'endpoint.latency_ms', probe.ok ? probe.latencyMs : null));
  const status: LiveStatus = !derived.up ? 'DOWN' : derived.slow ? 'DEGRADED' : 'UP';
  return { derived, frame: flattenEndpoint(derived), status, latencyMs: derived.latencyMs };
}

async function collectMachineResource(resource: ResourceRecord): Promise<Collected> {
  const { reading, latencyMs, cloud } = await readMachine(resource.config as MachineConfig, resource.credentialId);
  const derived = deriveMachine(reading, latencyMs, cloud);
  const degraded = cloud?.state === 'unhealthy' || troubledContainers(derived).length > 0 || derived.disks.some((disk) => disk.usedPct >= FULL_DISK_PCT);
  return { derived, frame: flattenMachine(derived), status: machineStopped(derived) ? 'DOWN' : degraded ? 'DEGRADED' : 'UP', latencyMs };
}

interface Collected {
  derived: ResourceDerived;
  frame: Frame;
  status: LiveStatus;
  latencyMs: number | null;
}

type ServerDerived = NatsDerived | RedisDerived | PostgresDerived | ClickHouseDerived;

/** A server's own numbers beside the container, pod or machine it runs in. That place failing to answer never costs the reading, and it says why a server that does not answer is gone. */
async function onHost(resource: ResourceRecord, entry: LiveEntry, reading: Promise<Collected & { derived: ServerDerived }>): Promise<Collected> {
  const [own, place] = await Promise.allSettled([reading, rawSecretOf(resource.id).then((secret) => hostPlatform(resource.kind, resource.config as ServerHostConfig, resource.credentialId, secret))]);
  const platform = place.status === 'fulfilled' ? place.value : null;
  entry.place = own.status === 'rejected' ? platform : null;
  if (own.status === 'rejected') {
    if (platform && entry.derived && 'platformInfo' in entry.derived) entry.derived = { ...entry.derived, platformInfo: platform } as ResourceDerived;
    if (platform && nothingRuns(platform)) throw new Error(`${describeError(own.reason)} (where it runs: ${[platform.note?.code, platform.note?.detail].filter(Boolean).join(', ')})`);
    throw own.reason;
  }
  const { derived, frame, status, latencyMs } = own.value;
  if (!platform) return own.value;
  const troubled = platform.ready === false && platform.note?.code !== 'missing';
  return { derived: { ...derived, platformInfo: platform }, frame: { ...frame, ...flattenPlatform(platform) }, status: status === 'UP' && troubled ? 'DEGRADED' : status, latencyMs };
}

function collectByKind(resource: ResourceRecord, entry: LiveEntry): Promise<Collected> {
  switch (resource.kind) {
    case 'nats':
      return onHost(resource, entry, collectNatsResource(resource, entry));
    case 'redis':
      return onHost(resource, entry, collectRedisResource(resource, entry));
    case 'worker':
      return collectWorkerResource(resource);
    case 'api':
      return collectApiResource(resource, entry);
    case 'webapp':
      return collectWebappResource(resource, entry);
    case 'proxy':
      return collectProxyResource(resource, entry);
    case 'zitadel':
      return collectZitadelResource(resource, entry);
    case 'stack':
      return collectStackResource(resource);
    case 'endpoint':
      return collectEndpointResource(resource, entry);
    case 'machine':
      return collectMachineResource(resource);
    case 'clickhouse':
      return onHost(resource, entry, collectClickHouseResource(resource, entry));
    case 'postgres':
      return onHost(resource, entry, collectPostgresResource(resource, entry));
    case 'cluster':
      return collectClusterResource(resource);
    default:
      return assertNever(resource.kind);
  }
}

function storedCopy(derived: ResourceDerived): object {
  if (derived.kind === 'nats') return { ...derived, connections: derived.connections.slice(0, STORED_CONNECTIONS) };
  if (derived.kind === 'cluster' && derived.nats) return { ...derived, nats: { ...derived.nats, connections: derived.nats.connections.slice(0, STORED_CONNECTIONS) } };
  return derived;
}

/** The stored last state is a fallback for a fresh process; it is rewritten when it changes, else once a minute. */
const STATE_WRITE_EVERY_MS = 60_000;
const FULL_DISK_PCT = 95;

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
      const result = await inProject(resource.projectId, () => collectByKind(resource, entry));
      entry.derived = result.derived;
      entry.status = result.status;
      entry.latencyMs = result.latencyMs;
      entry.lastSuccessAt = at;
      frame = result.frame;
    } catch (failure) {
      error = describeError(failure);
    }
    const read = error ? { error, statusCode: null } : readFailure(entry.derived ?? null);
    noteReach(resource.id, at, read.error, read.statusCode);
    const reach = reachContext(resource, at);
    if (error) entry.status = verdictOf(classifyFailure(error), reach) === 'down' ? 'DOWN' : 'UNKNOWN';
    entry.error = error;
    entry.collectedAt = at;

    if (frame) {
      pushHistory(entry, { at, values: frame });
      await writeFrame(resource.id, at, frame);
      await noteVersion(resource, entry.derived, new Date(at)).catch(() => null);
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

    const extra = await ruleData(resource).catch(() => null);
    const open = await prisma.finding.findMany({ where: { projectId: resource.projectId, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, resourceId: resource.id, source: 'collector' }, select: { ruleKey: true, subject: true } });
    const hits = evaluateRules(
      {
        now: at,
        resource: { id: resource.id, name: resource.name, kind: resource.kind, config: resource.config, clusterId: resource.clusterId },
        derived: error ? null : entry.derived,
        error,
        history: entry.history,
        certificates: await latestCertificates(resource.id),
        reach,
        active: new Set(open.map((finding) => activeKey(finding.ruleKey, finding.subject))),
        ...extra,
      },
      await ruleOverrides(resource.projectId),
      { memberKind: resource.kind === 'cluster' ? (resource.config as ClusterConfig).memberKind : null, inCluster: Boolean(resource.clusterId) },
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
