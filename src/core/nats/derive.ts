import type { NatsSnapshot } from './monitor';
import { parseGoDuration } from './monitor';

/** A counter's per-second rate, or null when it cannot be known (first read, reset). */
export function rate(previous: number | undefined, current: number, seconds: number): number | null {
  if (previous === undefined || seconds <= 0) return null;
  if (current < previous) return null;
  return (current - previous) / seconds;
}

export interface ServerDerived {
  name: string;
  id: string;
  version: string;
  go: string;
  startedAt: string;
  uptimeSec: number | null;
  restarted: boolean;
  cores: number;
  gomaxprocs: number;
  cpu: number;
  memBytes: number;
  connections: number;
  totalConnections: number;
  subscriptions: number;
  slowConsumers: number;
  slowConsumersDelta: number;
  inMsgsRate: number | null;
  outMsgsRate: number | null;
  inBytesRate: number | null;
  outBytesRate: number | null;
  maxPayload: number;
  writeDeadlineSec: number;
  authRequired: boolean;
  tlsRequired: boolean;
  healthy: boolean;
  healthError?: string;
  latencyMs: number;
  monitorPublic: boolean | null;
}

export interface JetStreamDerived {
  enabled: boolean;
  storeDir: string;
  syncIntervalSec: number | null;
  storageUsed: number;
  storageMax: number;
  storagePct: number | null;
  memoryUsed: number;
  memoryMax: number;
  apiTotal: number;
  apiErrors: number;
  apiErrorsRate: number | null;
  /** What every stream would hold at its current publish rate over its age limit. */
  projectedStorage: number | null;
}

export interface StreamDerived {
  name: string;
  subjects: string[];
  storage: string;
  retention: string;
  replicas: number;
  discard: string;
  maxAgeSec: number;
  maxBytes: number;
  maxMsgs: number;
  maxMsgSize: number;
  messages: number;
  bytes: number;
  avgMsgSize: number | null;
  firstSeq: number;
  lastSeq: number;
  firstTs: string;
  lastTs: string;
  oldestAgeSec: number | null;
  subjectsCount: number | null;
  consumerCount: number;
  pubRate: number | null;
  bytesRate: number | null;
  /** Bytes the stream would hold at the current rate once its age limit is reached. */
  projectedBytes: number | null;
  isDlq: boolean;
}

export interface ConsumerDerived {
  key: string;
  stream: string;
  name: string;
  filter: string;
  deliverSubject: string;
  deliverGroup: string;
  push: boolean;
  pushBound: boolean | null;
  ackPolicy: string;
  ackWaitSec: number;
  maxAckPending: number;
  maxDeliver: number;
  pending: number;
  ackPending: number;
  redelivered: number;
  waiting: number;
  backlog: number;
  saturation: number | null;
  deliverRate: number | null;
  ackRate: number | null;
  backlogGrowth: number | null;
  /** New messages matching the filter per second: what was settled plus what piled up. */
  arrivalRate: number | null;
  drainEtaSec: number | null;
  deliveryAmplification: number | null;
  /** Seconds since the server last delivered to this consumer (`delivered.last_active`). */
  lastActiveAgeSec: number | null;
  /** Seconds since the ack floor last moved (`ack_floor.last_active`). */
  ackFloorAgeSec: number | null;
  /** Deliveries in the last interval, redeliveries included; null on the first collection or after the consumer was recreated. */
  deliveredDelta: number | null;
  /** Messages settled (acked or terminated) in the last interval, as a cautious estimate that never counts a redelivery. */
  settledDelta: number | null;
  /**
   * The ack floor stayed put while deliveries went on: an older message is being retried or
   * processed slowly and holds the floor, while the messages behind it are handled.
   */
  headHeld: boolean;
  instances: number | null;
  instanceCids: number[];
}

export interface ConnectionDerived {
  cid: number;
  name: string;
  ip: string;
  lang: string;
  version: string;
  rttMs: number | null;
  uptimeSec: number | null;
  idleSec: number | null;
  pendingBytes: number;
  inMsgs: number;
  outMsgs: number;
  inMsgsRate: number | null;
  outMsgsRate: number | null;
  subscriptions: number;
  consumers: string[];
}

export interface NatsDerived {
  kind: 'nats';
  at: number;
  intervalSec: number | null;
  server: ServerDerived;
  jetstream: JetStreamDerived;
  streams: StreamDerived[];
  consumers: ConsumerDerived[];
  connections: ConnectionDerived[];
  totals: {
    pubRate: number | null;
    bytesRate: number | null;
    backlog: number;
    messages: number;
    bytes: number;
  };
}

/** Kept between collections so the next one can turn counters into rates. */
export interface NatsCounters {
  at: number;
  start: string;
  inMsgs: number;
  outMsgs: number;
  inBytes: number;
  outBytes: number;
  slowConsumers: number;
  apiErrors: number;
  streams: Record<string, { lastSeq: number }>;
  consumers: Record<string, { delivered: number; acked: number; backlog: number; ackPending?: number; redelivered?: number; deliveredStream?: number }>;
  connections: Record<string, { inMsgs: number; outMsgs: number }>;
}

const DLQ_NAME = /(^|[_.-])(dlq|dead|deadletter|dead_letter)([_.-]|$)/i;

export function consumerKey(stream: string, name: string): string {
  return `${stream}/${name}`;
}

function ageSeconds(timestamp: string | undefined, now: number): number | null {
  if (!timestamp || timestamp.startsWith('0001-')) return null;
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, (now - parsed) / 1000);
}

export function deriveNats(
  snapshot: NatsSnapshot,
  previous: NatsCounters | null,
  options: { dlqStreams?: string[] } = {},
): { derived: NatsDerived; counters: NatsCounters } {
  const { varz, jsz, connz } = snapshot;
  const sameServer = previous !== null && previous.start === varz.start;
  const prev = sameServer ? previous : null;
  const seconds = prev ? (snapshot.at - prev.at) / 1000 : 0;
  const now = snapshot.at;

  const server: ServerDerived = {
    name: varz.server_name,
    id: varz.server_id,
    version: varz.version,
    go: varz.go,
    startedAt: varz.start,
    uptimeSec: parseGoDuration(varz.uptime),
    restarted: previous !== null && !sameServer,
    cores: varz.cores,
    gomaxprocs: varz.gomaxprocs,
    cpu: varz.cpu,
    memBytes: varz.mem,
    connections: varz.connections,
    totalConnections: varz.total_connections,
    subscriptions: varz.subscriptions,
    slowConsumers: varz.slow_consumers,
    slowConsumersDelta: prev ? Math.max(0, varz.slow_consumers - prev.slowConsumers) : 0,
    inMsgsRate: rate(prev?.inMsgs, varz.in_msgs, seconds),
    outMsgsRate: rate(prev?.outMsgs, varz.out_msgs, seconds),
    inBytesRate: rate(prev?.inBytes, varz.in_bytes, seconds),
    outBytesRate: rate(prev?.outBytes, varz.out_bytes, seconds),
    maxPayload: varz.max_payload,
    writeDeadlineSec: varz.write_deadline / 1e9,
    authRequired: varz.auth_required,
    tlsRequired: varz.tls_required,
    healthy: snapshot.healthy,
    healthError: snapshot.healthError,
    latencyMs: snapshot.latencyMs,
    monitorPublic: snapshot.monitorPublic,
  };

  const config = varz.jetstream?.config;
  const stats = varz.jetstream?.stats;
  const apiErrors = stats?.api?.errors ?? jsz?.api?.errors ?? 0;
  const storageMax = config?.max_storage ?? 0;
  const storageUsed = stats?.storage ?? jsz?.storage ?? 0;

  const dlqNames = new Set(options.dlqStreams ?? []);
  const streamDetails = (jsz?.account_details ?? []).flatMap((account) => account.stream_detail);

  const subscribersOf = new Map<string, number[]>();
  for (const connection of connz?.connections ?? []) {
    for (const subject of connection.subscriptions_list ?? []) {
      const list = subscribersOf.get(subject) ?? [];
      list.push(connection.cid);
      subscribersOf.set(subject, list);
    }
  }

  const streams: StreamDerived[] = [];
  const consumers: ConsumerDerived[] = [];
  const nextStreams: NatsCounters['streams'] = {};
  const nextConsumers: NatsCounters['consumers'] = {};
  const consumersOfConnection = new Map<number, string[]>();

  for (const detail of streamDetails) {
    const name = detail.name || detail.config.name;
    const pubRate = rate(prev?.streams[name]?.lastSeq, detail.state.last_seq, seconds);
    const avgMsgSize = detail.state.messages > 0 ? detail.state.bytes / detail.state.messages : null;
    const bytesRate = pubRate !== null && avgMsgSize !== null ? pubRate * avgMsgSize : null;
    const maxAgeSec = detail.config.max_age / 1e9;
    let projectedBytes: number | null = null;
    if (bytesRate !== null && maxAgeSec > 0) {
      projectedBytes = bytesRate * maxAgeSec;
      if (detail.config.max_bytes > 0) projectedBytes = Math.min(projectedBytes, detail.config.max_bytes);
    }

    streams.push({
      name,
      subjects: detail.config.subjects,
      storage: detail.config.storage,
      retention: detail.config.retention,
      replicas: detail.config.num_replicas,
      discard: detail.config.discard,
      maxAgeSec,
      maxBytes: detail.config.max_bytes,
      maxMsgs: detail.config.max_msgs,
      maxMsgSize: detail.config.max_msg_size,
      messages: detail.state.messages,
      bytes: detail.state.bytes,
      avgMsgSize,
      firstSeq: detail.state.first_seq,
      lastSeq: detail.state.last_seq,
      firstTs: detail.state.first_ts,
      lastTs: detail.state.last_ts,
      oldestAgeSec: detail.state.messages > 0 ? ageSeconds(detail.state.first_ts, now) : null,
      subjectsCount: detail.state.num_subjects ?? null,
      consumerCount: detail.state.consumer_count,
      pubRate,
      bytesRate,
      projectedBytes,
      isDlq: dlqNames.has(name) || DLQ_NAME.test(name),
    });
    nextStreams[name] = { lastSeq: detail.state.last_seq };

    for (const consumer of detail.consumer_detail) {
      const key = consumerKey(name, consumer.name);
      const before = prev?.consumers[key];
      const backlog = consumer.num_pending + consumer.num_ack_pending;
      const deliverRate = rate(before?.delivered, consumer.delivered.consumer_seq, seconds);
      const backlogGrowth = before && seconds > 0 ? (backlog - before.backlog) / seconds : null;
      const filters = consumer.config.filter_subjects?.length
        ? consumer.config.filter_subjects
        : consumer.config.filter_subject
          ? [consumer.config.filter_subject]
          : [];
      const wholeStream =
        filters.length === 0 ||
        filters.includes('>') ||
        (filters.length === detail.config.subjects.length && filters.every((subject) => detail.config.subjects.includes(subject)));
      const floorRate = rate(before?.acked, consumer.ack_floor.consumer_seq, seconds);
      const deliveredDelta = before && consumer.delivered.consumer_seq >= before.delivered ? consumer.delivered.consumer_seq - before.delivered : null;
      const floorDelta = before && consumer.ack_floor.consumer_seq >= before.acked ? consumer.ack_floor.consumer_seq - before.acked : null;
      /*
       * The ack floor only moves when the oldest unacknowledged message is settled, so one
       * message waiting for a retry freezes it while everything behind it is acked. What left
       * the ack-pending set is a better count: deliveries minus the growth of ack-pending,
       * minus the redeliveries. A redelivery advances the consumer sequence but not the
       * delivered stream sequence, so deliveries beyond the stream's progress are retries for
       * certain, and so are messages newly marked redelivered.
       */
      const streamDelta = before?.deliveredStream !== undefined && consumer.delivered.stream_seq >= before.deliveredStream ? consumer.delivered.stream_seq - before.deliveredStream : null;
      const retries =
        deliveredDelta === null ? 0 : Math.max(streamDelta === null ? 0 : deliveredDelta - streamDelta, consumer.num_redelivered - (before?.redelivered ?? consumer.num_redelivered), 0);
      const settledDelta =
        deliveredDelta !== null && floorDelta !== null && before?.ackPending !== undefined
          ? Math.max(floorDelta, deliveredDelta - retries - (consumer.num_ack_pending - before.ackPending), 0)
          : floorDelta;
      const settledRate = settledDelta !== null && seconds > 0 ? settledDelta / seconds : floorRate;
      const headHeld = floorDelta === 0 && (deliveredDelta ?? 0) > 0 && consumer.num_ack_pending > 0;
      const exact = wholeStream && pubRate !== null && backlogGrowth !== null;
      const arrivalRate = exact
        ? pubRate
        : settledRate !== null && backlogGrowth !== null
          ? Math.max(0, settledRate + backlogGrowth)
          : null;
      const ackRate = exact ? Math.max(0, pubRate - backlogGrowth) : settledRate;
      let drainEtaSec: number | null = null;
      if (backlog === 0 || consumer.num_pending === 0) drainEtaSec = 0;
      else if (backlogGrowth !== null && backlogGrowth < 0) drainEtaSec = backlog / -backlogGrowth;

      const deliverSubject = consumer.config.deliver_subject ?? '';
      const cids = deliverSubject ? subscribersOf.get(deliverSubject) ?? [] : [];
      for (const cid of cids) {
        const list = consumersOfConnection.get(cid) ?? [];
        list.push(key);
        consumersOfConnection.set(cid, list);
      }
      const filter =
        consumer.config.filter_subject ?? (consumer.config.filter_subjects ?? []).join(', ');

      consumers.push({
        key,
        stream: name,
        name: consumer.name,
        filter,
        deliverSubject,
        deliverGroup: consumer.config.deliver_group ?? '',
        push: Boolean(deliverSubject),
        pushBound: consumer.push_bound ?? (deliverSubject ? false : null),
        ackPolicy: consumer.config.ack_policy,
        ackWaitSec: consumer.config.ack_wait / 1e9,
        maxAckPending: consumer.config.max_ack_pending,
        maxDeliver: consumer.config.max_deliver,
        pending: consumer.num_pending,
        ackPending: consumer.num_ack_pending,
        redelivered: consumer.num_redelivered,
        waiting: consumer.num_waiting,
        backlog,
        saturation:
          consumer.config.max_ack_pending > 0
            ? consumer.num_ack_pending / consumer.config.max_ack_pending
            : null,
        deliverRate,
        ackRate,
        backlogGrowth,
        arrivalRate,
        drainEtaSec,
        deliveryAmplification:
          deliverRate !== null && ackRate !== null && ackRate > 0 ? deliverRate / ackRate : null,
        lastActiveAgeSec: ageSeconds(consumer.delivered.last_active, now),
        ackFloorAgeSec: ageSeconds(consumer.ack_floor.last_active, now),
        deliveredDelta,
        settledDelta,
        headHeld,
        instances: connz && deliverSubject ? cids.length : null,
        instanceCids: cids,
      });
      nextConsumers[key] = {
        delivered: consumer.delivered.consumer_seq,
        acked: consumer.ack_floor.consumer_seq,
        backlog,
        ackPending: consumer.num_ack_pending,
        redelivered: consumer.num_redelivered,
        deliveredStream: consumer.delivered.stream_seq,
      };
    }
  }

  const nextConnections: NatsCounters['connections'] = {};
  const connections: ConnectionDerived[] = (connz?.connections ?? []).map((connection) => {
    const id = `${connection.cid}`;
    const before = prev?.connections[id];
    nextConnections[id] = { inMsgs: connection.in_msgs, outMsgs: connection.out_msgs };
    const rtt = parseGoDuration(connection.rtt);
    return {
      cid: connection.cid,
      name: connection.name,
      ip: connection.ip,
      lang: connection.lang,
      version: connection.version,
      rttMs: rtt === null ? null : rtt * 1000,
      uptimeSec: parseGoDuration(connection.uptime),
      idleSec: parseGoDuration(connection.idle),
      pendingBytes: connection.pending_bytes,
      inMsgs: connection.in_msgs,
      outMsgs: connection.out_msgs,
      inMsgsRate: rate(before?.inMsgs, connection.in_msgs, seconds),
      outMsgsRate: rate(before?.outMsgs, connection.out_msgs, seconds),
      subscriptions: connection.subscriptions,
      consumers: consumersOfConnection.get(connection.cid) ?? [],
    };
  });

  const knownPub = streams.filter((stream) => stream.pubRate !== null);
  const knownBytes = streams.filter((stream) => stream.bytesRate !== null);
  const projectable = streams.filter((stream) => stream.maxAgeSec > 0 || stream.maxBytes > 0);
  let projectedStorage: number | null = null;
  if (streams.length > 0 && projectable.every((stream) => stream.projectedBytes !== null || stream.maxAgeSec === 0)) {
    projectedStorage = streams.reduce((sum, stream) => {
      if (stream.projectedBytes !== null) return sum + stream.projectedBytes;
      return sum + stream.bytes;
    }, 0);
  }

  const jetstream: JetStreamDerived = {
    enabled: Boolean(config) && storageMax > 0,
    storeDir: config?.store_dir ?? '',
    syncIntervalSec: config?.sync_interval ? config.sync_interval / 1e9 : null,
    storageUsed,
    storageMax,
    storagePct: storageMax > 0 ? storageUsed / storageMax : null,
    memoryUsed: stats?.memory ?? 0,
    memoryMax: config?.max_memory ?? 0,
    apiTotal: stats?.api?.total ?? jsz?.api?.total ?? 0,
    apiErrors,
    apiErrorsRate: rate(prev?.apiErrors, apiErrors, seconds),
    projectedStorage,
  };

  const derived: NatsDerived = {
    kind: 'nats',
    at: snapshot.at,
    intervalSec: prev ? seconds : null,
    server,
    jetstream,
    streams: streams.sort((a, b) => a.name.localeCompare(b.name)),
    consumers: consumers.sort((a, b) => a.key.localeCompare(b.key)),
    connections: connections.sort((a, b) => b.outMsgs - a.outMsgs),
    totals: {
      pubRate: knownPub.length ? knownPub.reduce((sum, stream) => sum + (stream.pubRate ?? 0), 0) : null,
      bytesRate: knownBytes.length
        ? knownBytes.reduce((sum, stream) => sum + (stream.bytesRate ?? 0), 0)
        : null,
      backlog: consumers.reduce((sum, consumer) => sum + consumer.backlog, 0),
      messages: streams.reduce((sum, stream) => sum + stream.messages, 0),
      bytes: streams.reduce((sum, stream) => sum + stream.bytes, 0),
    },
  };

  const counters: NatsCounters = {
    at: snapshot.at,
    start: varz.start,
    inMsgs: varz.in_msgs,
    outMsgs: varz.out_msgs,
    inBytes: varz.in_bytes,
    outBytes: varz.out_bytes,
    slowConsumers: varz.slow_consumers,
    apiErrors,
    streams: nextStreams,
    consumers: nextConsumers,
    connections: nextConnections,
  };

  return { derived, counters };
}
