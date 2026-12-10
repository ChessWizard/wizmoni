import { z } from 'zod';

/**
 * The NATS monitoring endpoints, read leniently: fields differ between server versions,
 * and a missing number must read as "not reported" rather than fail the whole collection.
 */
const num = z.number().catch(0);
const optNum = z.number().optional().catch(undefined);
const str = z.string().catch('');

const jetstreamVarz = z
  .looseObject({
    config: z
      .looseObject({
        max_memory: num,
        max_storage: num,
        store_dir: str,
        sync_interval: optNum,
      })
      .optional()
      .catch(undefined),
    stats: z
      .looseObject({
        memory: num,
        storage: num,
        reserved_memory: num,
        reserved_storage: num,
        accounts: num,
        api: z.looseObject({ total: num, errors: num }).optional().catch(undefined),
      })
      .optional()
      .catch(undefined),
  })
  .optional()
  .catch(undefined);

export const varzSchema = z.looseObject({
  server_id: str,
  server_name: str,
  version: str,
  go: str,
  host: str,
  port: num,
  http_port: num,
  max_payload: num,
  max_pending: num,
  write_deadline: num,
  start: str,
  now: str,
  uptime: str,
  cores: num,
  gomaxprocs: num,
  mem: num,
  cpu: num,
  connections: num,
  total_connections: num,
  subscriptions: num,
  slow_consumers: num,
  in_msgs: num,
  out_msgs: num,
  in_bytes: num,
  out_bytes: num,
  auth_required: z.boolean().catch(false),
  tls_required: z.boolean().catch(false),
  routes: num,
  remotes: num,
  leafnodes: num,
  cluster: z.looseObject({ name: str }).optional().catch(undefined),
  gateway: z.looseObject({ name: str }).optional().catch(undefined),
  jetstream: jetstreamVarz,
});
export type Varz = z.infer<typeof varzSchema>;

const sequenceInfo = z
  .looseObject({
    consumer_seq: num,
    stream_seq: num,
    last_active: z.string().optional().catch(undefined),
  })
  .catch({ consumer_seq: 0, stream_seq: 0 });

/**
 * Who holds a replicated stream or consumer, as one server reports it: the leader's name and
 * the other replicas with whether they are current, how far behind they are (`lag`, in
 * operations) and when they were last heard from (`active`, nanoseconds ago).
 */
export const clusterInfoSchema = z.looseObject({
  name: str,
  leader: str,
  replicas: z
    .array(
      z.looseObject({
        name: str,
        current: z.boolean().catch(false),
        offline: z.boolean().catch(false),
        active: num,
        lag: num,
        peer: str,
      }),
    )
    .catch([]),
});
export type ClusterInfo = z.infer<typeof clusterInfoSchema>;

export const consumerDetailSchema = z.looseObject({
  stream_name: str,
  name: str,
  created: str,
  config: z
    .looseObject({
      durable_name: z.string().optional().catch(undefined),
      deliver_subject: z.string().optional().catch(undefined),
      deliver_group: z.string().optional().catch(undefined),
      filter_subject: z.string().optional().catch(undefined),
      filter_subjects: z.array(z.string()).optional().catch(undefined),
      ack_policy: str,
      ack_wait: num,
      max_deliver: num,
      max_ack_pending: num,
      deliver_policy: str,
    })
    .catch({ ack_policy: '', ack_wait: 0, max_deliver: 0, max_ack_pending: 0, deliver_policy: '' }),
  delivered: sequenceInfo,
  ack_floor: sequenceInfo,
  num_ack_pending: num,
  num_redelivered: num,
  num_waiting: num,
  num_pending: num,
  push_bound: z.boolean().optional().catch(undefined),
  cluster: clusterInfoSchema.optional().catch(undefined),
});
export type ConsumerDetail = z.infer<typeof consumerDetailSchema>;

export const streamDetailSchema = z.looseObject({
  name: str,
  created: str,
  config: z
    .looseObject({
      name: str,
      subjects: z.array(z.string()).catch([]),
      retention: str,
      max_consumers: num,
      max_msgs: num,
      max_bytes: num,
      max_age: num,
      max_msg_size: num,
      discard: str,
      storage: str,
      num_replicas: num,
      duplicate_window: num,
    })
    .catch({
      name: '',
      subjects: [],
      retention: '',
      max_consumers: 0,
      max_msgs: 0,
      max_bytes: 0,
      max_age: 0,
      max_msg_size: 0,
      discard: '',
      storage: '',
      num_replicas: 0,
      duplicate_window: 0,
    }),
  state: z
    .looseObject({
      messages: num,
      bytes: num,
      first_seq: num,
      first_ts: str,
      last_seq: num,
      last_ts: str,
      num_subjects: optNum,
      num_deleted: optNum,
      consumer_count: num,
    })
    .catch({ messages: 0, bytes: 0, first_seq: 0, first_ts: '', last_seq: 0, last_ts: '', consumer_count: 0 }),
  consumer_detail: z.array(consumerDetailSchema).catch([]),
  cluster: clusterInfoSchema.optional().catch(undefined),
});
export type StreamDetail = z.infer<typeof streamDetailSchema>;

export const jszSchema = z.looseObject({
  now: str,
  server_id: str,
  meta_cluster: clusterInfoSchema.extend({ cluster_size: num }).optional().catch(undefined),
  memory: num,
  storage: num,
  streams: num,
  consumers: num,
  messages: num,
  bytes: num,
  api: z.looseObject({ total: num, errors: num }).optional().catch(undefined),
  account_details: z
    .array(
      z.looseObject({
        name: str,
        id: str,
        stream_detail: z.array(streamDetailSchema).catch([]),
      }),
    )
    .catch([]),
});
export type Jsz = z.infer<typeof jszSchema>;

export const connzSchema = z.looseObject({
  num_connections: num,
  total: num,
  connections: z
    .array(
      z.looseObject({
        cid: num,
        ip: str,
        port: num,
        name: str,
        lang: str,
        version: str,
        rtt: str,
        uptime: str,
        idle: str,
        pending_bytes: num,
        in_msgs: num,
        out_msgs: num,
        in_bytes: num,
        out_bytes: num,
        subscriptions: num,
        subscriptions_list: z.array(z.string()).optional().catch(undefined),
      }),
    )
    .catch([]),
});
export type Connz = z.infer<typeof connzSchema>;

const linkCounters = {
  in_msgs: num,
  out_msgs: num,
  in_bytes: num,
  out_bytes: num,
};

/** The routes to the other servers of the cluster: replication, interest and system chatter, not client work. */
export const routezSchema = z.looseObject({
  num_routes: num,
  routes: z
    .array(z.looseObject({ rid: num, remote_id: str, remote_name: str, ip: str, port: num, pending_size: num, rtt: str, ...linkCounters }))
    .catch([]),
});

const gatewayConnection = z.looseObject({ connection: z.looseObject({ cid: num, name: str, ...linkCounters }).optional().catch(undefined) });

/** Connections to other clusters of a super-cluster. */
export const gatewayzSchema = z.looseObject({
  name: str,
  outbound_gateways: z.record(z.string(), gatewayConnection).catch({}),
  inbound_gateways: z.record(z.string(), z.array(gatewayConnection).catch([])).catch({}),
});

/** Leaf node connections: servers that extend this one, from the edge or another account. */
export const leafzSchema = z.looseObject({
  leafnodes: num,
  leafs: z.array(z.looseObject({ name: str, account: str, ip: str, port: num, rtt: str, ...linkCounters })).catch([]),
});

/** One server-to-server connection's counters, whatever kind it is. */
export interface LinkCounter {
  id: string;
  kind: 'route' | 'gateway' | 'leaf';
  name: string;
  inMsgs: number;
  outMsgs: number;
  inBytes: number;
  outBytes: number;
}

/** The connections a server keeps to other servers, read from routez, gatewayz and leafz. */
export function linksOf(input: { routez?: unknown; gatewayz?: unknown; leafz?: unknown }): LinkCounter[] {
  const links: LinkCounter[] = [];
  if (input.routez) {
    for (const route of routezSchema.parse(input.routez).routes) {
      links.push({ id: `r:${route.rid}`, kind: 'route', name: route.remote_name || route.remote_id || `${route.ip}:${route.port}`, inMsgs: route.in_msgs, outMsgs: route.out_msgs, inBytes: route.in_bytes, outBytes: route.out_bytes });
    }
  }
  if (input.gatewayz) {
    const gatewayz = gatewayzSchema.parse(input.gatewayz);
    for (const [name, gateway] of Object.entries(gatewayz.outbound_gateways)) {
      const connection = gateway.connection;
      if (connection) links.push({ id: `go:${name}:${connection.cid}`, kind: 'gateway', name, inMsgs: connection.in_msgs, outMsgs: connection.out_msgs, inBytes: connection.in_bytes, outBytes: connection.out_bytes });
    }
    for (const [name, list] of Object.entries(gatewayz.inbound_gateways)) {
      for (const gateway of list) {
        const connection = gateway.connection;
        if (connection) links.push({ id: `gi:${name}:${connection.cid}`, kind: 'gateway', name, inMsgs: connection.in_msgs, outMsgs: connection.out_msgs, inBytes: connection.in_bytes, outBytes: connection.out_bytes });
      }
    }
  }
  if (input.leafz) {
    for (const leaf of leafzSchema.parse(input.leafz).leafs) {
      links.push({ id: `l:${leaf.ip}:${leaf.port}`, kind: 'leaf', name: leaf.name || `${leaf.ip}:${leaf.port}`, inMsgs: leaf.in_msgs, outMsgs: leaf.out_msgs, inBytes: leaf.in_bytes, outBytes: leaf.out_bytes });
    }
  }
  return links;
}

/** What one collection of a NATS server holds. */
export interface NatsSnapshot {
  at: number;
  latencyMs: number;
  healthy: boolean;
  healthError?: string;
  varz: Varz;
  jsz: Jsz | null;
  connz: Connz | null;
  /** Server-to-server connections, read only when the server has routes, gateways or leaf nodes; null when not read. */
  links: LinkCounter[] | null;
  /** Whether the monitoring address resolved to a public IP when it was read. */
  monitorPublic: boolean | null;
}

/** NATS writes durations like `284d21h56m33s`, `9.003007ms`, `16s`, `1h2m`. */
export function parseGoDuration(text: string): number | null {
  if (!text) return null;
  const pattern = /(\d+(?:\.\d+)?)(d|h|ms|m|s|µs|us|ns)/g;
  let total = 0;
  let matched = false;
  for (const match of text.matchAll(pattern)) {
    matched = true;
    const value = Number(match[1]);
    switch (match[2]) {
      case 'd':
        total += value * 86_400;
        break;
      case 'h':
        total += value * 3_600;
        break;
      case 'm':
        total += value * 60;
        break;
      case 's':
        total += value;
        break;
      case 'ms':
        total += value / 1_000;
        break;
      case 'µs':
      case 'us':
        total += value / 1_000_000;
        break;
      case 'ns':
        total += value / 1_000_000_000;
        break;
    }
  }
  return matched ? total : null;
}

/** Compare two `major.minor.patch` versions; pre-release suffixes are ignored. */
export function compareVersions(left: string, right: string): number {
  const parts = (value: string) =>
    value
      .replace(/^v/, '')
      .split(/[.-]/)
      .slice(0, 3)
      .map((part) => Number.parseInt(part, 10) || 0);
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
