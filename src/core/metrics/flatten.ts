import type { ApiView } from '../apis/derive';
import type { ClickHouseDerived } from '../clickhouse/derive';
import type { PostgresDerived } from '../postgres/derive';
import type { ClusterDerived } from '../clusters/derive';
import type { EndpointDerived } from '../endpoints/derive';
import { accessGap, classifyFailure } from '../insights/reach';
import type { MachineDerived } from '../machines/derive';
import { fullestDisk, troubledContainers } from '../machines/derive';
import type { NatsDerived } from '../nats/derive';
import type { ProxyDerived } from '../proxies/derive';
import { downPools, proxyReachable } from '../proxies/derive';
import type { RedisDerived } from '../redis/derive';
import type { StackDerived } from '../stacks/derive';
import type { WebappDerived } from '../webapps/derive';
import { headerScore } from '../web/headers';
import type { WorkerDerived } from '../workers/derive';
import type { ZitadelDerived } from '../zitadel/derive';

/**
 * A derived snapshot flattened to `key → number`, the shape a metric frame is stored in.
 * Keys are stable and readable: `server.in_msgs_rate`, `stream.ORDERS.pub_rate`,
 * `consumer.ORDERS/fulfiller.backlog`. A value that could not be measured is left
 * out rather than written as zero.
 */
export type Frame = Record<string, number>;

function put(frame: Frame, key: string, value: number | null | undefined): void {
  if (value === null || value === undefined || !Number.isFinite(value)) return;
  frame[key] = Math.round(value * 1000) / 1000;
}

export function flattenNats(derived: NatsDerived): Frame {
  const frame: Frame = {};
  const { server, jetstream } = derived;
  put(frame, 'server.up', server.healthy ? 1 : 0);
  put(frame, 'server.cpu', server.cpu);
  put(frame, 'server.mem', server.memBytes);
  put(frame, 'server.connections', server.connections);
  put(frame, 'server.subscriptions', server.subscriptions);
  put(frame, 'server.slow_consumers', server.slowConsumers);
  put(frame, 'server.in_msgs_rate', server.inMsgsRate);
  put(frame, 'server.out_msgs_rate', server.outMsgsRate);
  put(frame, 'server.in_bytes_rate', server.inBytesRate);
  put(frame, 'server.out_bytes_rate', server.outBytesRate);
  put(frame, 'server.latency_ms', server.latencyMs);
  put(frame, 'server.client_in_rate', server.traffic.clientInMsgsRate);
  put(frame, 'server.client_out_rate', server.traffic.clientOutMsgsRate);
  put(frame, 'server.client_in_bytes_rate', server.traffic.clientInBytesRate);
  put(frame, 'server.client_out_bytes_rate', server.traffic.clientOutBytesRate);
  put(frame, 'server.route_in_rate', server.traffic.routeInMsgsRate);
  put(frame, 'server.route_out_rate', server.traffic.routeOutMsgsRate);
  put(frame, 'server.link_in_rate', server.traffic.linkInMsgsRate);
  put(frame, 'server.link_out_rate', server.traffic.linkOutMsgsRate);
  put(frame, 'server.routes', server.routes);
  put(frame, 'js.storage', jetstream.storageUsed);
  put(frame, 'js.storage_max', jetstream.storageMax);
  put(frame, 'js.storage_pct', jetstream.storagePct === null ? null : jetstream.storagePct * 100);
  put(frame, 'js.projected_storage', jetstream.projectedStorage);
  put(frame, 'js.api_errors_rate', jetstream.apiErrorsRate);
  put(frame, 'total.pub_rate', derived.totals.pubRate);
  put(frame, 'total.processed_rate', derived.totals.processedRate);
  put(frame, 'total.bytes_rate', derived.totals.bytesRate);
  put(frame, 'total.backlog', derived.totals.backlog);
  put(frame, 'total.messages', derived.totals.messages);
  put(frame, 'total.bytes', derived.totals.bytes);

  for (const stream of derived.streams) {
    const prefix = `stream.${stream.name}`;
    put(frame, `${prefix}.messages`, stream.messages);
    put(frame, `${prefix}.bytes`, stream.bytes);
    put(frame, `${prefix}.pub_rate`, stream.pubRate);
    put(frame, `${prefix}.bytes_rate`, stream.bytesRate);
    put(frame, `${prefix}.avg_size`, stream.avgMsgSize);
    put(frame, `${prefix}.projected_bytes`, stream.projectedBytes);
  }

  for (const consumer of derived.consumers) {
    const prefix = `consumer.${consumer.key}`;
    put(frame, `${prefix}.pending`, consumer.pending);
    put(frame, `${prefix}.ack_pending`, consumer.ackPending);
    put(frame, `${prefix}.backlog`, consumer.backlog);
    put(frame, `${prefix}.redelivered`, consumer.redelivered);
    put(frame, `${prefix}.delivered_delta`, consumer.deliveredDelta);
    put(frame, `${prefix}.settled_delta`, consumer.settledDelta);
    put(frame, `${prefix}.head_held`, consumer.headHeld ? 1 : 0);
    put(frame, `${prefix}.saturation`, consumer.saturation === null ? null : consumer.saturation * 100);
    put(frame, `${prefix}.ack_rate`, consumer.ackRate);
    put(frame, `${prefix}.deliver_rate`, consumer.deliverRate);
    put(frame, `${prefix}.arrival_rate`, consumer.arrivalRate);
    put(frame, `${prefix}.backlog_growth`, consumer.backlogGrowth);
    put(frame, `${prefix}.instances`, consumer.instances);
  }
  return frame;
}

export function flattenPostgres(derived: PostgresDerived): Frame {
  const frame: Frame = {};
  const pct = (value: number | null) => (value === null ? null : value * 100);
  put(frame, 'pg.up', 1);
  put(frame, 'pg.latency_ms', derived.server.latencyMs);
  put(frame, 'pg.uptime', derived.server.uptimeSec);
  put(frame, 'pg.tps', derived.load.tps);
  put(frame, 'pg.commit_rate', derived.load.commitRate);
  put(frame, 'pg.rollback_rate', derived.load.rollbackRate);
  put(frame, 'pg.rollback_pct', pct(derived.load.rollbackShare));
  put(frame, 'pg.rows_read_rate', derived.load.rowsReadRate);
  put(frame, 'pg.rows_written_rate', derived.load.rowsWrittenRate);
  put(frame, 'pg.insert_rate', derived.load.insertRate);
  put(frame, 'pg.update_rate', derived.load.updateRate);
  put(frame, 'pg.delete_rate', derived.load.deleteRate);
  put(frame, 'pg.cache_hit_pct', pct(derived.load.cacheHit));
  put(frame, 'pg.blocks_read_rate', derived.load.blocksReadRate);
  put(frame, 'pg.temp_bytes_rate', derived.load.tempBytesRate);
  put(frame, 'pg.wal_bytes_rate', derived.load.walBytesRate);
  put(frame, 'pg.deadlocks', derived.load.deadlocksNew);
  put(frame, 'pg.conflicts', derived.load.conflictsNew);
  put(frame, 'pg.checkpoints_requested_pct', pct(derived.load.checkpointsRequestedShare));
  put(frame, 'pg.connections', derived.connections.total);
  put(frame, 'pg.connections_active', derived.connections.active);
  put(frame, 'pg.connections_idle_tx', derived.connections.idleInTransaction + derived.connections.idleInTransactionAborted);
  put(frame, 'pg.connections_pct', pct(derived.connections.share));
  put(frame, 'pg.lock_waits', derived.connections.waitingOnLocks);
  put(frame, 'pg.longest_query_sec', derived.activity.longestQuerySec);
  put(frame, 'pg.longest_tx_sec', derived.activity.longestTransactionSec);
  put(frame, 'pg.idle_tx_sec', derived.activity.oldestIdleInTransactionSec);
  put(frame, 'pg.replication_lag_bytes', derived.replication.maxLagBytes);
  put(frame, 'pg.replication_lag_sec', derived.replication.maxLagSec);
  put(frame, 'pg.standbys', derived.server.role === 'primary' ? derived.replication.standbys.length : null);
  put(frame, 'pg.slot_retained_bytes', derived.replication.slots.reduce<number | null>((max, slot) => (slot.retainedBytes === null ? max : Math.max(max ?? 0, slot.retainedBytes)), null));
  put(frame, 'pg.inactive_slots', derived.replication.slots.filter((slot) => !slot.active).length);
  put(frame, 'pg.wraparound_pct', derived.wraparound.share * 100);
  put(frame, 'pg.bytes', derived.storage.bytes);
  return frame;
}

export function flattenClickHouse(derived: ClickHouseDerived): Frame {
  const frame: Frame = {};
  put(frame, 'ch.up', 1);
  put(frame, 'ch.latency_ms', derived.server.latencyMs);
  put(frame, 'ch.uptime', derived.server.uptimeSec);
  put(frame, 'ch.query_rate', derived.load.queryRate);
  put(frame, 'ch.select_rate', derived.load.selectRate);
  put(frame, 'ch.insert_rate', derived.load.insertRate);
  put(frame, 'ch.failed_rate', derived.load.failedRate);
  put(frame, 'ch.failed_pct', derived.load.failedShare === null ? null : derived.load.failedShare * 100);
  put(frame, 'ch.inserted_rows_rate', derived.load.insertedRowsRate);
  put(frame, 'ch.inserted_bytes_rate', derived.load.insertedBytesRate);
  put(frame, 'ch.read_rows_rate', derived.load.readRowsRate);
  put(frame, 'ch.read_bytes_rate', derived.load.readBytesRate);
  put(frame, 'ch.mean_query_ms', derived.load.meanQueryMs);
  put(frame, 'ch.queries_running', derived.queries.running);
  put(frame, 'ch.longest_query_sec', derived.queries.longestSec);
  put(frame, 'ch.connections', derived.connections.total);
  put(frame, 'ch.memory', derived.memory.tracked);
  put(frame, 'ch.memory_pct', derived.memory.share === null ? null : derived.memory.share * 100);
  put(frame, 'ch.cpu', derived.cpu.share === null ? null : derived.cpu.share * 100);
  put(frame, 'ch.merges', derived.merges.running);
  put(frame, 'ch.merge_pool_pct', derived.merges.poolUsed !== null && derived.merges.poolSize ? (derived.merges.poolUsed / derived.merges.poolSize) * 100 : null);
  put(frame, 'ch.max_parts', derived.parts.maxPerPartition);
  put(frame, 'ch.parts', derived.parts.total);
  put(frame, 'ch.delayed_inserts', derived.parts.delayedNow);
  put(frame, 'ch.rejected_rate', derived.parts.rejectedRate);
  put(frame, 'ch.replica_delay', derived.replication.maxDelaySec);
  put(frame, 'ch.replica_queue', derived.replication.maxQueue);
  put(frame, 'ch.readonly_replicas', derived.replication.readonly);
  put(frame, 'ch.distributed_pending', derived.distributed.pendingFiles);
  put(frame, 'ch.mutations_pending', derived.mutations.pending);
  put(frame, 'ch.errors_per_min', derived.errors.newPerMin);
  put(frame, 'ch.rows', derived.storage.rows);
  put(frame, 'ch.bytes', derived.storage.bytes);
  for (const disk of derived.disks) {
    put(frame, `ch.disk.${disk.name}.used_pct`, disk.usedShare === null ? null : disk.usedShare * 100);
    put(frame, `ch.disk.${disk.name}.free`, disk.free);
  }
  return frame;
}

/** A cluster's frame: its members' health and real load, and for NATS the leader-read streams and consumers under the same keys as a server's. */
export function flattenCluster(derived: ClusterDerived): Frame {
  const frame: Frame = derived.nats ? flattenNats(derived.nats) : {};
  put(frame, 'cluster.size', derived.health.size);
  put(frame, 'cluster.up', derived.health.up);
  put(frame, 'cluster.quorum', derived.health.hasQuorum ? 1 : 0);
  put(frame, 'cluster.load_in', derived.load.inRate);
  put(frame, 'cluster.load_out', derived.load.outRate);
  put(frame, 'cluster.internal_in', derived.load.internalInRate);
  put(frame, 'cluster.internal_out', derived.load.internalOutRate);
  put(frame, 'cluster.entry_rate', derived.load.entryRate ?? null);
  if (derived.natsCluster) {
    put(frame, 'cluster.followers_read', derived.natsCluster.streams.filter((entry) => !entry.fromLeader).length + derived.natsCluster.consumers.filter((entry) => !entry.fromLeader).length);
    for (const entry of derived.natsCluster.streams) {
      const behind = entry.peers.filter((peer) => !peer.current || peer.offline).length;
      put(frame, `stream.${entry.key}.replicas_behind`, behind);
      put(frame, `stream.${entry.key}.replica_lag`, entry.peers.length ? Math.max(0, ...entry.peers.map((peer) => peer.lag)) : 0);
    }
  }
  if (derived.redis) put(frame, 'cluster.primaries', derived.redis.primaries.length);
  if (derived.clickhouse) {
    put(frame, 'cluster.replica_delay', derived.clickhouse.maxReplicaDelaySec);
    put(frame, 'cluster.readonly_replicas', derived.clickhouse.readonlyReplicas);
  }
  for (const member of derived.members) {
    put(frame, `member.${member.id}.up`, member.fresh ? 1 : 0);
    put(frame, `member.${member.id}.in`, member.clientInRate);
  }
  return frame;
}

/** What a platform says about its instances, for a server that has numbers of its own as well. */
export function flattenPlatform(info: WorkerDerived['platformInfo']): Frame {
  const frame: Frame = {};
  put(frame, 'platform.instances', info.instances);
  putPlatform(frame, info);
  return frame;
}

function putPlatform(frame: Frame, info: WorkerDerived['platformInfo']): void {
  put(frame, 'platform.cpu', info.cpuUtilization === null ? null : info.cpuUtilization * 100);
  put(frame, 'platform.memory', info.memoryUtilization === null ? null : info.memoryUtilization * 100);
  put(frame, 'platform.disk_pct', info.disk?.size ? Math.min(100, (info.disk.used / info.disk.size) * 100) : null);
  put(frame, 'platform.min_instances', info.minInstances);
  put(frame, 'platform.max_instances', info.maxInstances);
  put(frame, 'platform.restarts', info.restarts);
  put(frame, 'platform.ready', info.ready === null ? null : info.ready ? 1 : 0);
}

export function flattenWorker(derived: WorkerDerived): Frame {
  const frame: Frame = {};
  put(frame, 'worker.instances', derived.instances);
  put(frame, 'worker.ack_rate', derived.throughput.ackRate);
  put(frame, 'worker.arrival_rate', derived.throughput.arrivalRate);
  put(frame, 'worker.backlog', derived.throughput.backlog);
  putPlatform(frame, derived.platformInfo);
  for (const item of derived.consumes) {
    const prefix = `rel.${item.relationId}`;
    put(frame, `${prefix}.ack_rate`, item.ackRate);
    put(frame, `${prefix}.arrival_rate`, item.arrivalRate);
    put(frame, `${prefix}.backlog`, item.backlog);
    put(frame, `${prefix}.utilization`, item.capacity.utilization === null ? null : item.capacity.utilization * 100);
    put(frame, `${prefix}.required_instances`, item.capacity.requiredInstances);
    put(frame, `${prefix}.per_instance_rate`, item.capacity.perInstanceRate);
  }
  for (const item of derived.produces) {
    put(frame, `out.${item.relationId}.pub_rate`, item.pubRate);
  }
  return frame;
}

/**
 * An API's frame: `api.*` for its traffic and capacity, `health.*` for its health check,
 * `platform.*` as for a worker, and `out.` / `rel.` keys for its NATS relations. Traffic
 * keys are left out when the platform counts no requests, so they never read as zero.
 */
export function flattenApi(derived: ApiView): Frame {
  const frame: Frame = {};
  put(frame, 'api.instances', derived.instances);
  const traffic = derived.traffic;
  if (traffic) {
    put(frame, 'api.request_rate', traffic.requestRate);
    for (const [item, rate] of Object.entries(traffic.byClass)) put(frame, `api.rate.${item}`, rate);
    put(frame, 'api.latency_p50', traffic.latency.p50);
    put(frame, 'api.latency_p95', traffic.latency.p95);
    put(frame, 'api.latency_p99', traffic.latency.p99);
    put(frame, 'api.latency_mean', traffic.latency.mean);
  }
  put(frame, 'api.error_pct', derived.errorShare === null ? null : derived.errorShare * 100);
  put(frame, 'api.client_error_pct', derived.clientErrorShare === null ? null : derived.clientErrorShare * 100);
  put(frame, 'api.concurrency', derived.capacity.used);
  put(frame, 'api.concurrency_peak', derived.capacity.peak);
  put(frame, 'api.concurrency_pct', derived.capacity.utilization === null ? null : derived.capacity.utilization * 100);
  put(frame, 'api.in_flight', derived.capacity.inFlight);
  if (derived.health && !accessGap(classifyFailure(derived.health.error))) {
    put(frame, 'health.up', derived.health.up ? 1 : 0);
    put(frame, 'health.latency_ms', derived.health.latencyMs);
    put(frame, 'health.status', derived.health.statusCode);
    put(frame, 'health.cert_days_left', derived.health.certificate?.daysLeft);
    put(frame, 'health.latency_p50', derived.health.rolling.p50);
    put(frame, 'health.latency_p95', derived.health.rolling.p95);
    put(frame, 'health.latency_p99', derived.health.rolling.p99);
  }
  putPlatform(frame, derived.platformInfo);
  for (const item of derived.consumes) {
    const prefix = `rel.${item.relationId}`;
    put(frame, `${prefix}.ack_rate`, item.ackRate);
    put(frame, `${prefix}.arrival_rate`, item.arrivalRate);
    put(frame, `${prefix}.backlog`, item.backlog);
  }
  for (const item of derived.produces) {
    put(frame, `out.${item.relationId}.pub_rate`, item.pubRate);
  }
  return frame;
}

const SITES_KEPT = 30;
const ROUTES_KEPT = 20;

export function flattenProxy(derived: ProxyDerived): Frame {
  const frame: Frame = {};
  const pct = (value: number | null) => (value === null ? null : value * 100);
  const failed = derived.sites.filter((site) => !site.up).length;
  put(frame, 'px.up', proxyReachable(derived) && !(derived.sites.length > 0 && failed === derived.sites.length) ? 1 : 0);
  put(frame, 'px.status_ms', derived.status.latencyMs);
  put(frame, 'px.uptime', derived.uptimeSec);
  put(frame, 'px.request_rate', derived.traffic.requestRate);
  put(frame, 'px.error_pct', pct(derived.traffic.errorShare));
  put(frame, 'px.client_error_pct', pct(derived.traffic.clientErrorShare));
  put(frame, 'px.latency_p50', derived.traffic.latency.p50);
  put(frame, 'px.latency_p95', derived.traffic.latency.p95);
  put(frame, 'px.latency_mean', derived.traffic.latency.mean);
  put(frame, 'px.in_bytes_rate', derived.traffic.bytesInRate);
  put(frame, 'px.out_bytes_rate', derived.traffic.bytesOutRate);
  put(frame, 'px.clients', derived.traffic.clients);
  put(frame, 'px.connections', derived.connections.active);
  put(frame, 'px.connections_pct', pct(derived.connections.share));
  put(frame, 'px.waiting', derived.connections.waiting);
  put(frame, 'px.accept_rate', derived.connections.acceptRate);
  put(frame, 'px.dropped_rate', derived.connections.droppedRate);
  if (derived.workers) put(frame, 'px.workers_busy_pct', derived.workers.busy + derived.workers.idle > 0 ? (derived.workers.busy / (derived.workers.busy + derived.workers.idle)) * 100 : null);
  if (derived.backends.length) {
    put(frame, 'px.backends', derived.backends.length);
    put(frame, 'px.backends_down', downPools(derived).reduce((total, pool) => total + pool.down.length, 0));
  }
  if (derived.sites.length) {
    put(frame, 'px.sites', derived.sites.length);
    put(frame, 'px.sites_down', failed);
  }
  const days = [...derived.certificates.map((item) => item.daysLeft), ...derived.sites.flatMap((site) => (site.certificate ? [site.certificate.daysLeft] : []))];
  put(frame, 'px.cert_days_left', days.length ? Math.min(...days) : null);
  if (derived.platformInfo) putPlatform(frame, derived.platformInfo);
  for (const site of derived.sites.slice(0, SITES_KEPT)) {
    put(frame, `px.site.${site.url}.up`, site.up ? 1 : 0);
    put(frame, `px.site.${site.url}.latency_ms`, site.latencyMs);
  }
  for (const route of [...derived.routes].sort((a, b) => (b.requestRate ?? 0) - (a.requestRate ?? 0)).slice(0, ROUTES_KEPT)) {
    put(frame, `px.route.${route.name}.request_rate`, route.requestRate);
    put(frame, `px.route.${route.name}.error_pct`, pct(route.errorShare));
  }
  return frame;
}

export function flattenWebapp(derived: WebappDerived): Frame {
  const frame = flattenApi(derived);
  const web = derived.web;
  if (!web || !web.pages.length) return frame;
  const [home] = web.pages;
  put(frame, 'web.up', home.up ? 1 : 0);
  put(frame, 'web.latency_ms', home.latencyMs);
  put(frame, 'web.latency_p50', web.rolling.p50);
  put(frame, 'web.latency_p95', web.rolling.p95);
  put(frame, 'web.pages', web.pages.length);
  put(frame, 'web.pages_down', web.pages.filter((page) => !page.up).length);
  put(frame, 'web.page_bytes', home.kb === null ? null : home.kb * 1024);
  if (web.assets) {
    put(frame, 'web.assets_bytes', web.assets.totalKb * 1024);
    put(frame, 'web.script_bytes', web.assets.scriptKb * 1024);
    put(frame, 'web.style_bytes', web.assets.styleKb * 1024);
    put(frame, 'web.assets_broken', web.assets.broken.length);
  }
  if (web.headers.length) {
    const score = headerScore(web.headers);
    put(frame, 'web.headers_pct', (score.ok / score.total) * 100);
  }
  for (const page of web.pages) {
    put(frame, `web.page.${page.path}.up`, page.up ? 1 : 0);
    put(frame, `web.page.${page.path}.latency_ms`, page.latencyMs);
  }
  return frame;
}

const PROJECTIONS_KEPT = 10;

export function flattenZitadel(derived: ZitadelDerived): Frame {
  const frame: Frame = {};
  const pct = (value: number | null) => (value === null ? null : value * 100);
  put(frame, 'zt.up', derived.up && derived.ready !== false ? 1 : 0);
  put(frame, 'zt.latency_ms', derived.latencyMs);
  put(frame, 'zt.latency_p50', derived.rolling.p50);
  put(frame, 'zt.latency_p95', derived.rolling.p95);
  put(frame, 'zt.request_rate', derived.traffic.requestRate);
  put(frame, 'zt.error_pct', pct(derived.traffic.errorShare));
  put(frame, 'zt.client_error_pct', pct(derived.traffic.clientErrorShare));
  put(frame, 'zt.request_p95_ms', derived.traffic.p95);
  put(frame, 'zt.request_mean_ms', derived.traffic.meanMs);
  put(frame, 'zt.memory_bytes', derived.process.memoryBytes);
  put(frame, 'zt.cpu', derived.process.cpuPct);
  put(frame, 'zt.goroutines', derived.process.goroutines);
  put(frame, 'zt.uptime', derived.process.uptimeSec);
  put(frame, 'zt.pool_used', derived.pool.used);
  put(frame, 'zt.pool_pct', pct(derived.pool.share));
  put(frame, 'zt.pool_waits_rate', derived.pool.waitsRate);
  put(frame, 'zt.projection_lag_sec', derived.projections.maxLagSec);
  put(frame, 'zt.failed_events', derived.projections.failed);
  if (derived.events) {
    const { counts } = derived.events;
    put(frame, 'zt.event_rate', derived.events.rate);
    put(frame, 'zt.logins', counts.loginOk ?? 0);
    put(frame, 'zt.logins_failed', counts.loginFailed ?? 0);
    put(frame, 'zt.mfa_failed', counts.mfaFailed ?? 0);
    put(frame, 'zt.locked', counts.locked ?? 0);
    put(frame, 'zt.new_users', counts.users ?? 0);
    put(frame, 'zt.credentials', counts.credentials ?? 0);
    put(frame, 'zt.role_changes', counts.roles ?? 0);
    put(frame, 'zt.login_fail_pct', pct(derived.events.loginFailShare));
  }
  put(frame, 'zt.organizations', derived.counts.organizations);
  put(frame, 'zt.users', derived.counts.users);
  put(frame, 'zt.sessions', derived.counts.sessions);
  put(frame, 'zt.cert_days_left', derived.certificate?.daysLeft);
  if (derived.platformInfo) putPlatform(frame, derived.platformInfo);
  for (const item of derived.projections.items.filter((entry) => entry.lagSec !== null).slice(0, PROJECTIONS_KEPT)) put(frame, `zt.projection.${item.name}.lag_sec`, item.lagSec);
  return frame;
}

export function flattenStack(derived: StackDerived): Frame {
  const frame: Frame = {};
  put(frame, 'stack.ok', derived.health.requiredDown === 0 && derived.health.up + derived.health.degraded > 0 ? 1 : 0);
  put(frame, 'stack.size', derived.health.total);
  put(frame, 'stack.up', derived.health.up);
  put(frame, 'stack.degraded', derived.health.degraded);
  put(frame, 'stack.down', derived.health.down);
  put(frame, 'stack.unknown', derived.health.unknown);
  return frame;
}

/** Commands whose server-side percentiles are kept as history; the busiest few are enough to see a trend. */
const REDIS_COMMANDS_KEPT = 5;

/**
 * A Redis frame: `redis.*` for memory, clients, rates, keyspace, replication and the round
 * trip from wizmoni (its value and rolling percentiles); `redis.cmd.<name>.*` for the
 * busiest commands' server-side latency in microseconds.
 */
export function flattenRedis(derived: RedisDerived): Frame {
  const frame: Frame = {};
  const percent = (value: number | null) => (value === null ? null : value * 100);
  put(frame, 'redis.up', 1);
  put(frame, 'redis.direct', derived.source.direct ? 1 : 0);
  put(frame, 'redis.latency_ms', derived.latencyMs);
  put(frame, 'redis.system_mem_pct', derived.systemMemoryRatio === null ? null : derived.systemMemoryRatio * 100);
  if (derived.managed) {
    put(frame, 'redis.ready', derived.managed.state === 'READY' ? 1 : 0);
    put(frame, 'redis.maintenance_hours', derived.managed.maintenance ? Math.max(0, (derived.managed.maintenance.start - derived.at) / 3_600_000) : null);
  }
  put(frame, 'redis.rtt_p50', derived.rtt.p50);
  put(frame, 'redis.rtt_p95', derived.rtt.p95);
  put(frame, 'redis.rtt_p99', derived.rtt.p99);
  put(frame, 'redis.mem_used', derived.memory.used);
  put(frame, 'redis.mem_rss', derived.memory.rss);
  put(frame, 'redis.mem_max', derived.memory.max);
  put(frame, 'redis.mem_pct', percent(derived.memory.usedPct));
  put(frame, 'redis.frag', derived.memory.fragmentation);
  put(frame, 'redis.clients', derived.clients.connected);
  put(frame, 'redis.blocked', derived.clients.blocked);
  put(frame, 'redis.clients_pct', percent(derived.clients.usedPct));
  put(frame, 'redis.ops_rate', derived.rates.ops);
  put(frame, 'redis.hits_rate', derived.rates.hits);
  put(frame, 'redis.misses_rate', derived.rates.misses);
  put(frame, 'redis.hit_ratio', percent(derived.rates.hitRatio));
  put(frame, 'redis.evicted_rate', derived.rates.evicted);
  put(frame, 'redis.expired_rate', derived.rates.expired);
  put(frame, 'redis.rejected_rate', derived.rates.rejected);
  put(frame, 'redis.error_rate', derived.rates.errors);
  put(frame, 'redis.oom_rate', derived.rates.oom);
  put(frame, 'redis.net_in_rate', derived.rates.netIn);
  put(frame, 'redis.net_out_rate', derived.rates.netOut);
  put(frame, 'redis.cpu', derived.rates.cpuPct);
  put(frame, 'redis.keys', derived.keyspace.keys);
  put(frame, 'redis.expires', derived.keyspace.expires);
  put(frame, 'redis.slowlog_len', derived.slowlogLen);
  put(frame, 'redis.uptime', derived.uptimeSec);
  const lags = derived.replication.replicas.map((replica) => replica.lagSec).filter((value): value is number => value !== null);
  put(frame, 'redis.repl_lag', lags.length ? Math.max(...lags) : derived.replication.role === 'slave' ? derived.replication.lastIoSec : null);
  if (derived.replication.role === 'slave') put(frame, 'redis.link_up', derived.replication.linkStatus === 'up' ? 1 : 0);
  for (const command of derived.commands.slice(0, REDIS_COMMANDS_KEPT)) {
    put(frame, `redis.cmd.${command.name}.p50`, command.p50);
    put(frame, `redis.cmd.${command.name}.p99`, command.p99);
    put(frame, `redis.cmd.${command.name}.usec`, command.usecPerCall);
  }
  return frame;
}

export function flattenEndpoint(derived: EndpointDerived): Frame {
  const frame: Frame = {};
  put(frame, 'endpoint.up', derived.up ? 1 : 0);
  put(frame, 'endpoint.latency_ms', derived.latencyMs);
  put(frame, 'endpoint.status', derived.statusCode);
  put(frame, 'endpoint.cert_days_left', derived.certificate?.daysLeft);
  put(frame, 'endpoint.latency_p50', derived.rolling.p50);
  put(frame, 'endpoint.latency_p95', derived.rolling.p95);
  put(frame, 'endpoint.latency_p99', derived.rolling.p99);
  return frame;
}

export function flattenMachine(derived: MachineDerived): Frame {
  const frame: Frame = {};
  put(frame, 'machine.up', 1);
  put(frame, 'machine.latency_ms', derived.latencyMs);
  put(frame, 'machine.uptime', derived.uptimeSec);
  put(frame, 'machine.cpu_pct', derived.cpuPct);
  put(frame, 'machine.steal_pct', derived.stealPct);
  put(frame, 'machine.load', derived.load?.[0]);
  put(frame, 'machine.mem_used', derived.memory.used);
  put(frame, 'machine.mem_total', derived.memory.total);
  put(frame, 'machine.mem_pct', derived.memory.usedPct);
  put(frame, 'machine.swap_used', derived.memory.swapUsed);
  put(frame, 'machine.disk_pct', fullestDisk(derived)?.usedPct);
  put(frame, 'machine.containers', derived.containers.filter((container) => container.state === 'running').length);
  put(frame, 'machine.containers_down', troubledContainers(derived).length);
  for (const disk of derived.disks) {
    put(frame, `machine.disk.${disk.name}.free`, disk.free);
    put(frame, `machine.disk.${disk.name}.used_pct`, disk.usedPct);
    put(frame, `machine.disk.${disk.name}.inodes_pct`, disk.inodesPct);
  }
  for (const container of derived.containers) {
    put(frame, `container.${container.name}.cores`, container.cores);
    put(frame, `container.${container.name}.memory`, container.memory);
    put(frame, `container.${container.name}.restarts`, container.restarts);
  }
  return frame;
}

/** The latest value of a key across a window of frames, oldest first. */
export function seriesOf(frames: { at: number; values: Frame }[], key: string): { at: number; value: number }[] {
  const out: { at: number; value: number }[] = [];
  for (const frame of frames) {
    const value = frame.values[key];
    if (typeof value === 'number') out.push({ at: frame.at, value });
  }
  return out;
}

export function mean(values: number[]): number | null {
  if (!values.length) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}
