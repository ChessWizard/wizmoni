import type { ApiDerived } from '@/core/apis/derive';
import type { EndpointDerived } from '@/core/endpoints/derive';
import type { NatsDerived } from '@/core/nats/derive';
import type { RedisDerived } from '@/core/redis/derive';
import type { ResourceDerived } from '@/core/resources/derived';
import type { WorkerDerived } from '@/core/workers/derive';
import { prisma } from '@/services/db/client';
import { peekLive } from '@/services/live/cache';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';
import { historyDigest } from './metric-history';
import { translateDynamic } from '@/shared/i18n/translate';

/**
 * What the assistant is shown: a compact, deterministic picture of the project built from
 * what the collectors measured. Numbers are rounded, lists are capped, and nothing is
 * added that was not measured.
 */
const r = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits;

function natsSummary(derived: NatsDerived) {
  return {
    server: {
      version: derived.server.version,
      uptimeSec: r(derived.server.uptimeSec, 0),
      cpuPct: derived.server.cpu,
      memBytes: derived.server.memBytes,
      connections: derived.server.connections,
      slowConsumersTotal: derived.server.slowConsumers,
      inMsgsPerSec: r(derived.server.inMsgsRate),
      outMsgsPerSec: r(derived.server.outMsgsRate),
      inBytesPerSec: r(derived.server.inBytesRate, 0),
      outBytesPerSec: r(derived.server.outBytesRate, 0),
      monitorOnPublicAddress: derived.server.monitorPublic,
      tlsRequired: derived.server.tlsRequired,
      maxPayloadBytes: derived.server.maxPayload,
    },
    jetstream: {
      storeDir: derived.jetstream.storeDir,
      storageUsedBytes: derived.jetstream.storageUsed,
      storageMaxBytes: derived.jetstream.storageMax,
      storagePct: r(derived.jetstream.storagePct === null ? null : derived.jetstream.storagePct * 100, 1),
      projectedStorageBytes: r(derived.jetstream.projectedStorage, 0),
      syncIntervalSec: derived.jetstream.syncIntervalSec,
    },
    streams: derived.streams.map((stream) => ({
      name: stream.name,
      subjects: stream.subjects,
      messages: stream.messages,
      bytes: stream.bytes,
      avgMsgBytes: r(stream.avgMsgSize, 0),
      pubPerSec: r(stream.pubRate),
      maxAgeSec: stream.maxAgeSec,
      maxBytes: stream.maxBytes,
      projectedBytesAtMaxAge: r(stream.projectedBytes, 0),
      replicas: stream.replicas,
      isDeadLetter: stream.isDlq,
    })),
    consumers: derived.consumers.slice(0, 40).map((consumer) => ({
      key: consumer.key,
      filter: consumer.filter,
      pending: consumer.pending,
      ackPending: consumer.ackPending,
      maxAckPending: consumer.maxAckPending,
      ackWaitSec: consumer.ackWaitSec,
      maxDeliver: consumer.maxDeliver,
      ackPerSec: r(consumer.ackRate),
      arrivalPerSec: r(consumer.arrivalRate),
      backlogGrowthPerSec: r(consumer.backlogGrowth),
      redelivered: consumer.redelivered,
      deliveryAmplification: r(consumer.deliveryAmplification),
      boundSubscriber: consumer.pushBound,
      instancesSubscribed: consumer.instances,
    })),
    busiestConnections: derived.connections.slice(0, 10).map((connection) => ({
      name: connection.name,
      ip: connection.ip,
      rttMs: r(connection.rttMs),
      pendingBytes: connection.pendingBytes,
      subscriptions: connection.subscriptions,
      consumers: connection.consumers,
    })),
  };
}

function workerSummary(derived: WorkerDerived) {
  return {
    platform: derived.platform,
    instances: derived.instances,
    instancesSource: derived.instancesSource,
    platformInfo: derived.platformInfo,
    consumes: derived.consumes.map((item) => ({
      stream: item.stream,
      consumer: item.consumer,
      mode: item.mode,
      arrivalPerSec: r(item.arrivalRate),
      ackPerSec: r(item.ackRate),
      backlog: item.backlog,
      saturation: r(item.saturation),
      capacity: {
        perInstancePerSec: r(item.capacity.perInstanceRate),
        rateSource: item.capacity.rateSource,
        utilization: r(item.capacity.utilization),
        requiredInstances: item.capacity.requiredInstances,
        requiredIsUpperBound: item.capacity.requiredIsUpperBound,
      },
    })),
    produces: derived.produces.map((item) => ({ stream: item.stream, subjects: item.subjects, pubPerSec: r(item.pubRate) })),
  };
}

function endpointSummary(derived: EndpointDerived) {
  return {
    target: derived.target,
    up: derived.up,
    slow: derived.slow,
    latencyMs: derived.latencyMs,
    statusCode: derived.statusCode,
    expected: derived.expected,
    error: derived.error,
    certificateDaysLeft: derived.certificate?.daysLeft ?? null,
  };
}

function apiSummary(derived: ApiDerived) {
  const traffic = derived.traffic;
  return {
    platform: derived.platform,
    instances: derived.instances,
    instancesSource: derived.instancesSource,
    url: derived.platformInfo.url,
    traffic: traffic
      ? {
          requestsPerSec: r(traffic.requestRate),
          byClassPerSec: Object.fromEntries(Object.entries(traffic.byClass).map(([item, rate]) => [item, r(rate)])),
          errorSharePct: derived.errorShare === null ? null : r(derived.errorShare * 100),
          clientErrorSharePct: derived.clientErrorShare === null ? null : r(derived.clientErrorShare * 100),
          latencyMs: { p50: r(traffic.latency.p50), p95: r(traffic.latency.p95), p99: r(traffic.latency.p99), mean: r(traffic.latency.mean) },
        }
      : null,
    trafficError: derived.trafficError,
    targets: derived.slo,
    capacity: {
      concurrencyLimit: derived.capacity.limit,
      concurrencyUsedP95: r(derived.capacity.used),
      concurrencyPeak: r(derived.capacity.peak),
      utilization: r(derived.capacity.utilization),
      inFlight: r(derived.capacity.inFlight),
    },
    health: derived.health
      ? { target: derived.health.target, up: derived.health.up, latencyMs: derived.health.latencyMs, statusCode: derived.health.statusCode, error: derived.health.error, certificateDaysLeft: derived.health.certificate?.daysLeft ?? null }
      : null,
    platformInfo: {
      cpu: r(derived.platformInfo.cpuUtilization),
      memory: r(derived.platformInfo.memoryUtilization),
      minInstances: derived.platformInfo.minInstances,
      maxInstances: derived.platformInfo.maxInstances,
      cpuThrottled: derived.platformInfo.cpuThrottled,
      ready: derived.platformInfo.ready,
      restarts: derived.platformInfo.restarts,
      revision: derived.platformInfo.revision,
      limits: { cpu: derived.platformInfo.cpuLimit, memory: derived.platformInfo.memoryLimit },
    },
    consumes: derived.consumes.map((item) => ({ stream: item.stream, consumer: item.consumer, mode: item.mode, ackPerSec: r(item.ackRate), backlog: item.backlog })),
    produces: derived.produces.map((item) => ({ stream: item.stream, subjects: item.subjects, pubPerSec: r(item.pubRate) })),
  };
}

function redisSummary(derived: RedisDerived) {
  return {
    address: derived.address,
    version: derived.version,
    role: derived.replication.role,
    uptimeSec: derived.uptimeSec,
    restarted: derived.restarted,
    roundTripMs: { now: r(derived.latencyMs), p50: r(derived.rtt.p50), p95: r(derived.rtt.p95), p99: r(derived.rtt.p99) },
    memory: { usedBytes: derived.memory.used, maxBytes: derived.memory.max, usedPct: r(derived.memory.usedPct), policy: derived.memory.policy, fragmentation: r(derived.memory.fragmentation) },
    clients: derived.clients,
    perSec: {
      ops: r(derived.rates.ops),
      hits: r(derived.rates.hits),
      misses: r(derived.rates.misses),
      evicted: r(derived.rates.evicted),
      expired: r(derived.rates.expired),
      rejectedConnections: r(derived.rates.rejected),
      errorReplies: r(derived.rates.errors),
      oomErrors: r(derived.rates.oom),
    },
    hitRatio: r(derived.rates.hitRatio),
    cpuPctOfOneCore: r(derived.rates.cpuPct),
    keyspace: { keys: derived.keyspace.keys, withTtl: derived.keyspace.expires },
    persistence: derived.persistence,
    replication: derived.replication,
    commandsServerLatencyUsec: derived.commands.slice(0, 8).map((command) => ({ name: command.name, calls: command.calls, avg: r(command.usecPerCall), p50: command.p50, p99: command.p99, p999: command.p999 })),
    errors: derived.errors.slice(0, 5),
    slowlogLength: derived.slowlogLen,
  };
}

function summaryOf(derived: ResourceDerived) {
  switch (derived.kind) {
    case 'redis':
      return redisSummary(derived);
    case 'nats':
      return natsSummary(derived);
    case 'worker':
      return workerSummary(derived);
    case 'api':
      return apiSummary(derived);
    case 'endpoint':
      return endpointSummary(derived);
  }
}

export async function buildContext(input: { projectId: string; resourceId?: string | null; findingId?: string | null; history?: boolean }): Promise<string> {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) return '';
  const [resources, relations, findings, flowRuns, backupRuns] = await Promise.all([
    listResources(project.id),
    listRelations(project.id),
    prisma.finding.findMany({
      where: { projectId: project.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
      take: 30,
    }),
    prisma.flowRun.findMany({ where: { projectId: project.id }, orderBy: { at: 'desc' }, take: 5, include: { flow: true } }),
    prisma.backupRun.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: 5, include: { policy: true } }),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));

  const resourceBlocks = await Promise.all(
    resources.map(async (resource) => {
      const live = peekLive(resource.id);
      const state = live ? null : await prisma.resourceState.findUnique({ where: { resourceId: resource.id } });
      const derived = (live?.derived ?? (state?.derived as ResourceDerived | null)) ?? null;
      return {
        name: resource.name,
        kind: resource.kind,
        status: live?.status ?? state?.status ?? 'UNKNOWN',
        collectedAt: live?.collectedAt ? new Date(live.collectedAt).toISOString() : state?.lastCollectedAt?.toISOString() ?? null,
        lastError: live?.error ?? state?.lastError ?? null,
        data: derived ? summaryOf(derived) : null,
      };
    }),
  );

  const doc = {
    project: { name: project.name, environment: project.environment, generatedAt: new Date().toISOString() },
    resources: resourceBlocks,
    relations: relations.map((relation) => ({
      kind: relation.kind,
      from: nameOf.get(relation.fromId),
      to: nameOf.get(relation.toId),
      config: relation.config,
    })),
    openFindings: findings.map((finding) => ({
      id: finding.id,
      severity: finding.severity,
      status: finding.status,
      rule: finding.ruleKey,
      title: translateDynamic('en', `rule.${finding.ruleKey}.title`, undefined, finding.ruleKey),
      message: translateDynamic('en', `rule.${finding.ruleKey}.message`, finding.params as Record<string, string | number>),
      resource: finding.resourceId ? nameOf.get(finding.resourceId) : null,
      firstSeenAt: finding.firstSeenAt.toISOString(),
      occurrences: finding.occurrences,
      evidence: finding.evidence,
    })),
    recentFlowRuns: flowRuns.map((run) => ({ flow: run.flow.name, outcome: run.outcome, reason: run.reasonKey, at: run.at.toISOString() })),
    recentBackups: backupRuns.map((run) => ({
      policy: run.policy.name,
      status: run.status,
      startedAt: run.startedAt.toISOString(),
      bytes: run.bytes === null ? null : Number(run.bytes),
      error: run.error,
    })),
    focus: {
      resource: input.resourceId ? nameOf.get(input.resourceId) ?? null : null,
      findingId: input.findingId ?? null,
    },
    ...(input.history ? { history: await historyDigest(project.id).catch((error: unknown) => ({ unavailable: describeError(error) })) } : {}),
  };
  return JSON.stringify(doc, null, 1);
}
