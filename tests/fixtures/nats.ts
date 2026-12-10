import type { LinkCounter, NatsSnapshot } from '@/core/nats/monitor';
import { connzSchema, jszSchema, varzSchema } from '@/core/nats/monitor';

/**
 * Monitoring payloads built the way a NATS server reports them, through the same lenient
 * schemas the collector uses, so a test states only the fields it is about.
 */
export interface ConsumerFixture {
  name: string;
  pending: number;
  ackPending: number;
  delivered: number;
  acked: number;
  deliverSubject?: string;
  deliverGroup?: string;
  filter?: string;
  maxAckPending?: number;
  pushBound?: boolean;
  redelivered?: number;
  maxDeliver?: number;
  /** When the server last delivered to it, and when its ack floor last moved. */
  /** The delivered stream sequence, when it differs from the consumer's (redeliveries advance only the latter). */
  deliveredStream?: number;
  lastDelivered?: string;
  lastAcked?: string;
  waiting?: number;
  /** The consumer's leader and other replicas, as this server reports them; absent for a server that is not clustered. */
  leader?: string;
  replicas?: { name: string; current: boolean; lag?: number; offline?: boolean }[];
}

export interface StreamFixture {
  name: string;
  subjects: string[];
  messages: number;
  bytes: number;
  lastSeq: number;
  maxAgeSec?: number;
  maxBytes?: number;
  maxMsgs?: number;
  discard?: 'old' | 'new';
  storage?: 'file' | 'memory';
  consumers?: ConsumerFixture[];
  numReplicas?: number;
  leader?: string;
  replicas?: { name: string; current: boolean; lag?: number; offline?: boolean }[];
}

export interface SnapshotFixture {
  at: number;
  start?: string;
  version?: string;
  inMsgs?: number;
  outMsgs?: number;
  slowConsumers?: number;
  storage?: number;
  maxStorage?: number;
  storeDir?: string;
  streams?: StreamFixture[];
  connections?: { cid: number; name: string; subs?: string[] }[];
  withConnz?: boolean;
  monitorPublic?: boolean;
  totalConnections?: number;
  serverName?: string;
  clusterName?: string;
  routes?: number;
  links?: LinkCounter[] | null;
  metaLeader?: string;
  metaSize?: number;
}

function clusterOf(leader: string | undefined, replicas: { name: string; current: boolean; lag?: number; offline?: boolean }[] | undefined, name = 'gw') {
  if (leader === undefined && !replicas) return undefined;
  return { name, leader: leader ?? '', replicas: (replicas ?? []).map((replica) => ({ name: replica.name, current: replica.current, lag: replica.lag ?? 0, offline: replica.offline ?? false, active: 1_000_000 })) };
}

const NANOS = 1e9;

export function snapshot(input: SnapshotFixture): NatsSnapshot {
  const streams = input.streams ?? [];
  const connections = input.connections ?? [];
  const varz = varzSchema.parse({
    server_id: 'NTEST',
    server_name: input.serverName ?? 'test',
    routes: input.routes ?? 0,
    cluster: input.clusterName ? { name: input.clusterName } : {},
    version: input.version ?? '2.11.4',
    start: input.start ?? '2026-12-01T00:00:00Z',
    uptime: '1h2m3s',
    cores: 2,
    gomaxprocs: 2,
    mem: 64 * 1024 * 1024,
    cpu: 12.5,
    connections: input.totalConnections ?? connections.length,
    total_connections: connections.length,
    subscriptions: 10,
    slow_consumers: input.slowConsumers ?? 0,
    in_msgs: input.inMsgs ?? 0,
    out_msgs: input.outMsgs ?? 0,
    in_bytes: 0,
    out_bytes: 0,
    max_payload: 1024 * 1024,
    jetstream: {
      config: { max_storage: input.maxStorage ?? 10 * 1024 ** 3, store_dir: input.storeDir ?? '/var/lib/nats/jetstream' },
      stats: { storage: input.storage ?? 0, api: { total: 0, errors: 0 } },
    },
  });
  const jsz = jszSchema.parse({
    meta_cluster: input.metaLeader !== undefined ? { ...clusterOf(input.metaLeader, [], input.clusterName ?? 'gw'), cluster_size: input.metaSize ?? 3 } : undefined,
    storage: input.storage ?? 0,
    streams: streams.length,
    account_details: [
      {
        name: '$G',
        id: '$G',
        stream_detail: streams.map((stream) => ({
          name: stream.name,
          config: {
            name: stream.name,
            subjects: stream.subjects,
            retention: 'limits',
            max_msgs: stream.maxMsgs ?? -1,
            max_bytes: stream.maxBytes ?? -1,
            max_age: (stream.maxAgeSec ?? 86_400) * NANOS,
            discard: stream.discard ?? 'old',
            storage: stream.storage ?? 'file',
            num_replicas: stream.numReplicas ?? 1,
          },
          cluster: clusterOf(stream.leader, stream.replicas),
          state: {
            messages: stream.messages,
            bytes: stream.bytes,
            first_seq: Math.max(1, stream.lastSeq - stream.messages + 1),
            first_ts: '2026-12-01T00:00:00Z',
            last_seq: stream.lastSeq,
            last_ts: '2026-12-01T01:00:00Z',
            consumer_count: stream.consumers?.length ?? 0,
          },
          consumer_detail: (stream.consumers ?? []).map((consumer) => ({
            stream_name: stream.name,
            name: consumer.name,
            config: {
              durable_name: consumer.name,
              deliver_subject: consumer.deliverSubject,
              deliver_group: consumer.deliverGroup,
              filter_subject: consumer.filter,
              ack_policy: 'explicit',
              ack_wait: 30 * NANOS,
              max_deliver: consumer.maxDeliver ?? -1,
              max_ack_pending: consumer.maxAckPending ?? 1000,
              deliver_policy: 'all',
            },
            delivered: { consumer_seq: consumer.delivered, stream_seq: consumer.deliveredStream ?? consumer.delivered, last_active: consumer.lastDelivered },
            ack_floor: { consumer_seq: consumer.acked, stream_seq: consumer.acked, last_active: consumer.lastAcked },
            num_ack_pending: consumer.ackPending,
            num_redelivered: consumer.redelivered ?? 0,
            num_waiting: consumer.waiting ?? 0,
            num_pending: consumer.pending,
            push_bound: consumer.pushBound,
            cluster: clusterOf(consumer.leader, consumer.replicas),
          })),
        })),
      },
    ],
  });
  const connz =
    input.withConnz === false
      ? null
      : connzSchema.parse({
          num_connections: connections.length,
          total: connections.length,
          connections: connections.map((connection) => ({
            cid: connection.cid,
            name: connection.name,
            ip: '10.0.0.10',
            port: 50_000 + connection.cid,
            lang: 'go',
            version: '1.41.0',
            rtt: '1ms',
            uptime: '10m',
            idle: '0s',
            subscriptions: connection.subs?.length ?? 0,
            subscriptions_list: connection.subs ?? [],
          })),
        });
  return {
    at: input.at,
    latencyMs: 5,
    healthy: true,
    varz,
    jsz,
    connz,
    links: input.links ?? null,
    monitorPublic: input.monitorPublic ?? false,
  };
}
