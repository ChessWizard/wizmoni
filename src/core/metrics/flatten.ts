import type { ApiDerived } from '../apis/derive';
import type { EndpointDerived } from '../endpoints/derive';
import type { NatsDerived } from '../nats/derive';
import type { RedisDerived } from '../redis/derive';
import type { WorkerDerived } from '../workers/derive';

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
  put(frame, 'js.storage', jetstream.storageUsed);
  put(frame, 'js.storage_max', jetstream.storageMax);
  put(frame, 'js.storage_pct', jetstream.storagePct === null ? null : jetstream.storagePct * 100);
  put(frame, 'js.projected_storage', jetstream.projectedStorage);
  put(frame, 'js.api_errors_rate', jetstream.apiErrorsRate);
  put(frame, 'total.pub_rate', derived.totals.pubRate);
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

function putPlatform(frame: Frame, info: WorkerDerived['platformInfo']): void {
  put(frame, 'platform.cpu', info.cpuUtilization === null ? null : info.cpuUtilization * 100);
  put(frame, 'platform.memory', info.memoryUtilization === null ? null : info.memoryUtilization * 100);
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
export function flattenApi(derived: ApiDerived): Frame {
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
  if (derived.health) {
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
