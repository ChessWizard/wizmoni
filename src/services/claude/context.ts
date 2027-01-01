import type { AccessScope } from '@/core/bots/model';
import type { ApiDerived } from '@/core/apis/derive';
import type { PostgresDerived } from '@/core/postgres/derive';
import type { ClickHouseDerived } from '@/core/clickhouse/derive';
import type { ClusterDerived } from '@/core/clusters/derive';
import { queriesFor, settingsContext } from '@/core/explorer/catalog';
import { logsReadable } from '@/core/logs/query';
import type { EndpointDerived } from '@/core/endpoints/derive';
import type { MachineDerived } from '@/core/machines/derive';
import type { NatsDerived } from '@/core/nats/derive';
import type { ProxyDerived } from '@/core/proxies/derive';
import type { RedisDerived } from '@/core/redis/derive';
import type { ResourceDerived } from '@/core/resources/derived';
import { isGroup, stackConfigSchema } from '@/core/resources/kinds';
import type { StackDerived } from '@/core/stacks/derive';
import type { WebappDerived } from '@/core/webapps/derive';
import type { PlatformInfo, WorkerDerived } from '@/core/workers/derive';
import { zitadelAdvice } from '@/core/zitadel/derive';
import type { ZitadelDerived } from '@/core/zitadel/derive';
import { statusBoard } from '@/services/status/incidents';
import { statusSettings } from '@/services/status/page';
import { prisma } from '@/services/db/client';
import { operationsDigest } from './operations-digest';
import { peekLive } from '@/services/live/cache';
import { listRelations } from '@/services/relations/repo';
import { securityDigest } from '@/services/security/reads';
import { visibleFindings, visibleResources } from './visible';
import { describeError } from '@/core/format/errors';
import { historyDigest } from './metric-history';
import { ownText, translateDynamic } from '@/shared/i18n/translate';

const r = (value: number | null | undefined, digits = 2) =>
  value === null || value === undefined || !Number.isFinite(value) ? null : Math.round(value * 10 ** digits) / 10 ** digits;

function workSummary(published: number | null, processed: number | null) {
  return {
    publishedPerSec: r(published),
    processedPerSec: r(processed),
    meaning: 'real messages: published is what the streams stored, each stream counted once; processed is what the consumers acknowledged, retries excluded, a stream read by two consumers counted twice',
  };
}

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
      clientInMsgsPerSec: r(derived.server.traffic.clientInMsgsRate),
      clientOutMsgsPerSec: r(derived.server.traffic.clientOutMsgsRate),
      betweenServersInMsgsPerSec: r(derived.server.traffic.routeInMsgsRate),
      inBytesPerSec: r(derived.server.inBytesRate, 0),
      outBytesPerSec: r(derived.server.outBytesRate, 0),
      monitorOnPublicAddress: derived.server.monitorPublic,
      tlsRequired: derived.server.tlsRequired,
      maxPayloadBytes: derived.server.maxPayload,
    },
    work: workSummary(derived.totals.pubRate, derived.totals.processedRate),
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
    platformInfo: { ...derived.platformInfo, ...instancesOf(derived.platformInfo) },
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
      job: derived.platformInfo.job,
      limits: { cpu: derived.platformInfo.cpuLimit, memory: derived.platformInfo.memoryLimit },
      ...instancesOf(derived.platformInfo),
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

function postgresSummary(derived: PostgresDerived) {
  return {
    server: derived.server,
    perSec: {
      transactions: r(derived.load.tps),
      commits: r(derived.load.commitRate),
      rollbacks: r(derived.load.rollbackRate),
      rowsRead: r(derived.load.rowsReadRate, 0),
      rowsWritten: r(derived.load.rowsWrittenRate, 0),
      walBytes: r(derived.load.walBytesRate, 0),
      tempBytes: r(derived.load.tempBytesRate, 0),
    },
    wizmoniTransactionsExcluded: true,
    cacheHitPct: derived.load.cacheHit === null ? null : r(derived.load.cacheHit * 100, 2),
    rollbackSharePct: derived.load.rollbackShare === null ? null : r(derived.load.rollbackShare * 100, 2),
    deadlocksSinceLastCollection: derived.load.deadlocksNew,
    requestedCheckpointSharePct: derived.load.checkpointsRequestedShare === null ? null : r(derived.load.checkpointsRequestedShare * 100, 1),
    connections: { ...derived.connections, sharePct: derived.connections.share === null ? null : r(derived.connections.share * 100, 1) },
    activity: derived.activity,
    replication: derived.replication,
    wraparound: { maxAge: derived.wraparound.maxAge, sharePct: r(derived.wraparound.share * 100, 2) },
    databases: derived.databases,
    largestTables: derived.tables.slice(0, 10).map((table) => ({ ...table, deadShare: table.deadShare === null ? null : r(table.deadShare, 3) })),
    topStatements: derived.statements?.slice(0, 5).map((statement) => ({ ...statement, query: statement.query.slice(0, 300) })) ?? null,
    settings: derived.settings,
  };
}

function clickhouseSummary(derived: ClickHouseDerived) {
  return {
    server: { version: derived.server.version, uptimeSec: derived.server.uptimeSec, restarted: derived.server.restarted, latencyMs: r(derived.server.latencyMs), cores: derived.server.cores },
    perSec: {
      queries: r(derived.load.queryRate),
      selects: r(derived.load.selectRate),
      inserts: r(derived.load.insertRate),
      failedQueries: r(derived.load.failedRate),
      insertedRows: r(derived.load.insertedRowsRate),
      insertedBytes: r(derived.load.insertedBytesRate, 0),
      readRows: r(derived.load.readRowsRate),
      readBytes: r(derived.load.readBytesRate, 0),
    },
    failedSharePct: derived.load.failedShare === null ? null : r(derived.load.failedShare * 100),
    meanQueryMs: r(derived.load.meanQueryMs),
    wizmoniQueriesPerCollectionExcluded: derived.load.ownQueriesPerCollection,
    running: { queries: derived.queries.running, longestSec: r(derived.queries.longestSec, 0), memoryBytes: derived.queries.memoryBytes },
    connections: derived.connections,
    memory: { trackedBytes: derived.memory.tracked, limitBytes: derived.memory.limit, sharePct: derived.memory.share === null ? null : r(derived.memory.share * 100, 1) },
    cpuSharePct: derived.cpu.share === null ? null : r(derived.cpu.share * 100, 1),
    disks: derived.disks.map((disk) => ({ name: disk.name, freeBytes: disk.free, totalBytes: disk.total, usedPct: disk.usedShare === null ? null : r(disk.usedShare * 100, 1) })),
    merges: derived.merges,
    parts: {
      maxPerPartition: derived.parts.maxPerPartition,
      insertsDelayedAt: derived.parts.delayAt,
      insertsRejectedAt: derived.parts.throwAt,
      delayedNow: derived.parts.delayedNow,
      delayedPerSec: r(derived.parts.delayedRate),
      rejectedPerSec: r(derived.parts.rejectedRate),
    },
    replication: derived.replication,
    distributed: derived.distributed,
    mutations: { pending: derived.mutations.pending, oldestAgeSec: derived.mutations.oldestAgeSec, failing: derived.mutations.failing.slice(0, 5) },
    largestTables: derived.tables.slice(0, 10),
    storage: derived.storage,
    errors: { newPerMin: r(derived.errors.newPerMin), recent: derived.errors.recent.slice(0, 5) },
  };
}

function clusterSummary(derived: ClusterDerived) {
  return {
    memberKind: derived.memberKind,
    health: derived.health,
    ...(derived.nats ? { work: workSummary(derived.load.publishedRate, derived.load.processedRate) } : {}),
    clientLoad: {
      inPerSec: r(derived.load.inRate),
      outPerSec: r(derived.load.outRate),
      unit: derived.load.unit,
      measured: derived.load.source,
      ...(derived.nats ? { meaning: 'every message on client connections, including acks, pull requests and heartbeats; use work for real messages' } : {}),
    },
    internalChatter: {
      inPerSec: r(derived.load.internalInRate),
      outPerSec: r(derived.load.internalOutRate),
      meaning: 'traffic between the members themselves (routes, gateways, replication), not load from clients',
    },
    members: derived.members.map((member) => ({
      name: member.name,
      serverName: member.serverName,
      status: member.status,
      fresh: member.fresh,
      role: member.role,
      version: member.version,
      clientInPerSec: r(member.clientInRate),
      clientOutPerSec: r(member.clientOutRate),
      internalInPerSec: r(member.internalInRate),
      internalOutPerSec: r(member.internalOutRate),
      connections: member.connections,
      cpuShare: r(member.cpuShare, 3),
      error: member.error,
    })),
    nats: derived.nats ? natsSummary(derived.nats) : null,
    replicated: derived.natsCluster
      ? {
          metaLeader: derived.natsCluster.metaLeader,
          leadersPerServer: derived.natsCluster.leaderCounts,
          entries: [...derived.natsCluster.streams, ...derived.natsCluster.consumers].slice(0, 40).map((entry) => ({
            kind: entry.kind,
            key: entry.key,
            leader: entry.leader,
            readFrom: entry.source,
            readFromLeader: entry.fromLeader,
            replicas: entry.replicas,
            peers: entry.peers,
          })),
        }
      : null,
    redis: derived.redis,
    clickhouse: derived.clickhouse,
  };
}

function machineSummary(derived: MachineDerived) {
  return {
    system: { kernel: derived.kernel, arch: derived.arch, cores: derived.cores, uptimeSec: derived.uptimeSec },
    cpuPct: r(derived.cpuPct),
    stealPct: r(derived.stealPct),
    load: derived.load,
    memory: { ...derived.memory, usedPct: r(derived.memory.usedPct) },
    disks: derived.disks.map((disk) => ({ name: disk.name, totalBytes: disk.total, freeBytes: disk.free, usedPct: r(disk.usedPct), inodesPct: r(disk.inodesPct) })),
    containers: derived.containers.map((container) => ({ name: container.name, image: container.image, state: container.state, health: container.health, trouble: container.trouble, restarts: container.restarts, exitCode: container.exitCode, cpuCores: r(container.cores, 2), memoryBytes: container.memory })),
  };
}

function hostSummary(info: PlatformInfo | null) {
  if (!info) return null;
  return {
    reachable: info.reachable,
    ready: info.ready,
    instances: info.instances,
    restarts: info.restarts,
    cpu: r(info.cpuUtilization),
    memory: r(info.memoryUtilization),
    limits: { cpu: info.cpuLimit, memory: info.memoryLimit },
    revision: info.revision,
    ...instancesOf(info),
  };
}

function withHost<T extends object>(summary: T, info: PlatformInfo | null | undefined): T & { runsIn?: ReturnType<typeof hostSummary> } {
  return info ? { ...summary, runsIn: hostSummary(info) } : summary;
}

/** The instances with their reasons and use, the ones in trouble first; only a few when there are many. */
function instancesOf(info: PlatformInfo) {
  const list = info.instanceList ?? [];
  if (!list.length && !info.note) return {};
  return {
    note: info.note ?? null,
    instanceList: list.slice(0, 12).map((item) => ({ name: item.name, state: item.state, why: item.detail || undefined, exitCode: item.exitCode ?? undefined, killedForMemory: item.oom || undefined, restarts: item.restarts, startedAt: item.startedAt, cpuCores: r(item.cores, 2), cpuLimitCores: item.cpuLimit, memoryBytes: item.memory, memoryLimitBytes: item.memoryLimit, node: item.node || undefined, ports: item.ports || undefined })),
  };
}

function webappSummary(derived: WebappDerived) {
  const web = derived.web;
  return {
    ...apiSummary({ ...derived, kind: 'api' }),
    site: web
      ? {
          url: web.url,
          framework: web.framework,
          build: web.buildId,
          developmentBuild: web.facts?.development ?? null,
          title: web.facts?.title ?? null,
          hiddenFromSearch: web.facts?.noindex ?? null,
          filesFromOtherSites: web.facts?.thirdParty ?? null,
          homePageMs: { p50: r(web.rolling.p50), p95: r(web.rolling.p95), target: web.slowMs },
          pages: web.pages.slice(0, 20).map((page) => ({ path: page.path, up: page.up, slow: page.slow, latencyMs: page.latencyMs, statusCode: page.statusCode, htmlKb: page.kb, compressed: page.compressed, cache: page.cache, error: page.error })),
          securityHeaders: web.headers.map((header) => ({ header: header.id, state: header.state })),
          files: web.assets
            ? {
                checked: web.assets.checked,
                notChecked: web.assets.skipped,
                scriptKb: web.assets.scriptKb,
                styleKb: web.assets.styleKb,
                scriptAndStyleKb: web.assets.totalKb,
                budgetKb: web.budgetKb,
                broken: web.assets.broken.slice(0, 5),
                withoutCompression: web.assets.uncompressed,
                withoutLongCaching: web.assets.uncached,
                publicSourceMaps: web.assets.sourceMaps.slice(0, 5),
              }
            : null,
        }
      : null,
  };
}

function proxySummary(derived: ProxyDerived) {
  const { traffic, connections } = derived;
  const pct = (value: number | null) => (value === null ? null : r(value * 100));
  return {
    engine: derived.engine,
    version: derived.version,
    uptimeSec: r(derived.uptimeSec, 0),
    statusPage: derived.status,
    traffic: {
      readFrom: traffic.source,
      requestsPerSec: r(traffic.requestRate),
      byClassPerSec: traffic.byClass ? Object.fromEntries(Object.entries(traffic.byClass).map(([item, rate]) => [item, r(rate)])) : null,
      errorSharePct: pct(traffic.errorShare),
      clientErrorSharePct: pct(traffic.clientErrorShare),
      bytesInPerSec: r(traffic.bytesInRate, 0),
      bytesOutPerSec: r(traffic.bytesOutRate, 0),
      latencyMs: { p50: r(traffic.latency.p50), p95: r(traffic.latency.p95), mean: r(traffic.latency.mean) },
      clientAddresses: traffic.clients,
    },
    targets: derived.slo,
    connections: { ...connections, share: undefined, usedPct: pct(connections.share), acceptRate: r(connections.acceptRate), droppedRate: r(connections.droppedRate) },
    lastConfigurationAccepted: derived.configOk,
    sites: derived.sites.map((site) => ({ url: site.url, up: site.up, slow: site.slow, latencyMs: site.latencyMs, statusCode: site.statusCode, certificateDaysLeft: site.certificate?.daysLeft ?? null, error: site.error })),
    routes: [...derived.routes].sort((a, b) => (b.requestRate ?? 0) - (a.requestRate ?? 0)).slice(0, 15).map((route) => ({ name: route.name, level: route.level, requestsPerSec: r(route.requestRate), errorSharePct: pct(route.errorShare), meanMs: r(route.meanMs) })),
    serversBehind: derived.backends.slice(0, 30).map((backend) => ({ pool: backend.pool, address: backend.address, up: backend.up, state: backend.state, active: backend.active, failuresPerSec: r(backend.failureRate) })),
    certificates: derived.certificates.slice(0, 10).map((item) => ({ name: item.name, daysLeft: item.daysLeft })),
    accessLog: derived.log,
    platform: hostSummary(derived.platformInfo),
  };
}

function zitadelSummary(derived: ZitadelDerived) {
  const pct = (value: number | null | undefined) => (value === null || value === undefined ? null : r(value * 100));
  return {
    hosting: derived.hosting,
    url: derived.url,
    version: derived.version,
    instance: derived.instance,
    up: derived.up,
    ready: derived.ready,
    error: derived.error,
    checkMs: { now: derived.latencyMs, p50: r(derived.rolling.p50), p95: r(derived.rolling.p95) },
    certificateDaysLeft: derived.certificate?.daysLeft ?? null,
    processMetrics: derived.metrics,
    apiAccess: { tokenSet: derived.access.token, error: derived.access.error, unreadable: derived.access.parts },
    process: derived.process,
    traffic: { requestsPerSec: r(derived.traffic.requestRate), errorSharePct: pct(derived.traffic.errorShare), clientErrorSharePct: pct(derived.traffic.clientErrorShare), latencyMs: { p50: r(derived.traffic.p50), p95: r(derived.traffic.p95), mean: r(derived.traffic.meanMs) } },
    databasePool: { ...derived.pool, share: undefined, usedPct: pct(derived.pool.share) },
    projections: { maxLagSec: r(derived.projections.maxLagSec), slowest: derived.projections.slowest, failedEventsLast24h: derived.projections.failed, failures: derived.projections.failures.slice(0, 5), items: derived.projections.items.filter((item) => (item.lagSec ?? 0) > 1 || (item.failedRate ?? 0) > 0).slice(0, 10) },
    events: derived.events ? { perSec: r(derived.events.rate, 3), windowSec: derived.events.windowSec, countsInWindow: derived.events.counts, failedSignInSharePct: pct(derived.events.loginFailShare) } : null,
    counts: derived.counts,
    policies: derived.policies,
    weakSettings: zitadelAdvice(derived).map((item) => item.id),
    platform: hostSummary(derived.platformInfo),
  };
}

function stackSummary(derived: StackDerived) {
  return {
    product: derived.template,
    note: derived.note || null,
    health: derived.health,
    missingParts: derived.missing,
    members: derived.members.map((member) => ({ name: member.name, kind: member.kind, role: member.role, status: member.status, required: member.required, fresh: member.fresh, error: member.error, facts: Object.fromEntries(member.facts.map((fact) => [fact.unit === 'text' || fact.unit === 'count' ? fact.id : `${fact.id}_${fact.unit}`, fact.value])) })),
  };
}

export function summaryOf(derived: ResourceDerived) {
  switch (derived.kind) {
    case 'postgres':
      return withHost(postgresSummary(derived), derived.platformInfo);
    case 'clickhouse':
      return withHost(clickhouseSummary(derived), derived.platformInfo);
    case 'cluster':
      return clusterSummary(derived);
    case 'redis':
      return withHost(redisSummary(derived), derived.platformInfo);
    case 'nats':
      return withHost(natsSummary(derived), derived.platformInfo);
    case 'worker':
      return workerSummary(derived);
    case 'api':
      return apiSummary(derived);
    case 'endpoint':
      return endpointSummary(derived);
    case 'machine':
      return machineSummary(derived);
    case 'webapp':
      return webappSummary(derived);
    case 'proxy':
      return proxySummary(derived);
    case 'zitadel':
      return zitadelSummary(derived);
    case 'stack':
      return stackSummary(derived);
  }
}

async function consoleDigest(project: { id: string; name: string; slug: string }, nameOf: Map<string, string>) {
  const [board, settings] = await Promise.all([statusBoard(project.id), statusSettings(project)]);
  const components = new Map(settings.components.map((component) => [component.id, component.name]));
  const follows = (source: { type: string; id: string }) => (source.type === 'resource' ? `resource ${nameOf.get(source.id) ?? source.id}` : `${source.type} ${source.id}`);
  return {
    openIncidents: board.active.map((incident) => ({
      number: incident.number,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      origin: incident.origin,
      startedAt: new Date(incident.startedAt).toISOString(),
      statusPage: { shown: incident.shown, impact: incident.impact ?? 'auto', components: incident.matched.map((id) => components.get(id) ?? id) },
    })),
    statusPage: settings.exists
      ? {
          enabled: settings.enabled,
          path: settings.path,
          autoIncidents: settings.autoIncidents,
          components: settings.components.map((component) => ({ id: component.id, name: component.name, group: component.group, follows: [component.source, ...component.extra].map(follows), live: component.automatic })),
        }
      : null,
  };
}

export async function buildContext(input: { projectId: string; resourceId?: string | null; findingId?: string | null; history?: boolean; scopes?: ReadonlySet<AccessScope> | null }): Promise<string> {
  const project = await prisma.project.findUnique({ where: { id: input.projectId } });
  if (!project) return '';
  const [resources, relations, findings, flowRuns, backupRuns, releaseRuns, releaseSchedules, operations] = await Promise.all([
    visibleResources(project.id),
    listRelations(project.id),
    prisma.finding.findMany({
      where: { projectId: project.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] }, ...(await visibleFindings(project.id)) },
      orderBy: [{ severity: 'desc' }, { lastSeenAt: 'desc' }],
      take: 30,
    }),
    prisma.flowRun.findMany({ where: { projectId: project.id }, orderBy: { at: 'desc' }, take: 5, include: { flow: true } }),
    prisma.backupRun.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: 5, include: { policy: true } }),
    prisma.deployFlowRun.findMany({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' }, take: 5, select: { name: true, status: true, trigger: true, startedAt: true, endedAt: true, error: true } }),
    prisma.deploySchedule.findMany({ where: { projectId: project.id, enabled: true, nextRunAt: { not: null } }, orderBy: { nextRunAt: 'asc' }, take: 5, select: { name: true, nextRunAt: true } }),
    operationsDigest(project.id),
  ]);
  const nameOf = new Map(resources.map((resource) => [resource.id, resource.name]));

  const resourceBlocks = await Promise.all(
    resources.map(async (resource) => {
      const live = peekLive(resource.id);
      const state = live ? null : await prisma.resourceState.findUnique({ where: { resourceId: resource.id } });
      const derived = (live?.derived ?? (state?.derived as ResourceDerived | null)) ?? null;
      const members = resources.filter((item) => item.clusterId === resource.id || item.stackId === resource.id);
      const targets = isGroup(resource.kind) ? members : [resource];
      const product = resources.find((item) => item.id === resource.stackId || (resource.clusterId && item.id === resources.find((parent) => parent.id === resource.clusterId)?.stackId));
      const base = `/p/${project.slug}/resources/${resource.id}`;
      return {
        name: resource.name,
        kind: resource.kind,
        ...(isGroup(resource.kind) ? { members: members.map((member) => member.name) } : {}),
        ...(resource.clusterId ? { memberOf: nameOf.get(resource.clusterId) ?? null } : {}),
        ...(resource.stackId ? { partOfProduct: nameOf.get(resource.stackId) ?? null } : {}),
        links: { page: base, logs: targets.some(logsReadable) ? `${base}/logs` : null, explorer: resource.kind === 'stack' ? null : `${base}/explorer` },
        explorerQueries: (resource.kind === 'stack' ? [] : queriesFor(settingsContext({ ...resource, product: stackConfigSchema.safeParse(product?.config).data?.template ?? null }, members))).map(
          (query) => `${query.id}${query.params.length ? `(${query.params.map((param) => param.name).join(',')})` : ''}${query.permission === 'operate' ? ' [operate]' : ''}`,
        ),
        status: live?.status ?? state?.status ?? 'UNKNOWN',
        collectedAt: live?.collectedAt ? new Date(live.collectedAt).toISOString() : state?.lastCollectedAt?.toISOString() ?? null,
        lastError: ownText(live?.error ?? state?.lastError),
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
    delivery: operations.delivery,
    tests: operations.tests,
    costs: operations.costs,
    dashboards: operations.dashboards,
    recentReleases: releaseRuns.map((run) => ({ name: run.name, status: run.status, trigger: run.trigger, startedAt: run.startedAt.toISOString(), endedAt: run.endedAt?.toISOString() ?? null, error: run.error ? translateDynamic('en', run.error, {}, run.error) : null })),
    nextScheduledReleases: releaseSchedules.map((schedule) => ({ name: schedule.name, at: schedule.nextRunAt?.toISOString() ?? null })),
    recentFlowRuns: flowRuns.map((run) => ({ flow: run.flow.name, outcome: run.outcome, reason: run.reasonKey, at: run.at.toISOString() })),
    recentBackups: backupRuns.map((run) => ({
      policy: run.policy.name,
      status: run.status,
      startedAt: run.startedAt.toISOString(),
      bytes: run.bytes === null ? null : Number(run.bytes),
      error: run.error,
    })),
    security: await securityDigest(project, (id) => nameOf.has(id)).catch((error: unknown) => ({ unavailable: describeError(error) })),
    wizmoni: await consoleDigest(project, nameOf).catch((error: unknown) => ({ unavailable: describeError(error) })),
    focus: {
      resource: input.resourceId ? nameOf.get(input.resourceId) ?? null : null,
      findingId: input.findingId ?? null,
    },
    ...(input.history ? { history: await historyDigest(project.id).catch((error: unknown) => ({ unavailable: describeError(error) })) } : {}),
  };
  return JSON.stringify(input.scopes ? scopedDoc(doc, input.scopes) : doc, null, 1);
}

function scopedDoc<T extends { resources: { name: string; kind: string; status: unknown }[]; wizmoni: unknown }>(doc: T, scopes: ReadonlySet<AccessScope>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...doc };
  if (!scopes.has('resources')) {
    out.resources = doc.resources.map((resource) => ({ name: resource.name, kind: resource.kind, status: resource.status }));
    delete out.relations;
  }
  if (!scopes.has('findings')) delete out.openFindings;
  if (!scopes.has('automation')) {
    delete out.recentFlowRuns;
    delete out.recentReleases;
    delete out.nextScheduledReleases;
    delete out.recentBackups;
  }
  if (!scopes.has('metrics')) delete out.history;
  if (!scopes.has('delivery')) delete out.delivery;
  if (!scopes.has('tests')) delete out.tests;
  if (!scopes.has('costs')) delete out.costs;
  if (!scopes.has('dashboards')) delete out.dashboards;
  if (!scopes.has('security')) delete out.security;
  const digest = doc.wizmoni && typeof doc.wizmoni === 'object' ? { ...(doc.wizmoni as Record<string, unknown>) } : null;
  if (digest) {
    if (!scopes.has('incidents')) delete digest.openIncidents;
    if (!scopes.has('status')) delete digest.statusPage;
    out.wizmoni = digest;
  }
  return out;
}
