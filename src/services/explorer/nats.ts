import { jetstreamManager } from '@nats-io/jetstream';
import type { ConsumerInfo, MsgRequest, StreamInfo } from '@nats-io/jetstream';
import type { BrowsedMessage, ExplorerResult } from '@/core/explorer/catalog';
import { decodeBody, previewOf } from '@/core/explorer/catalog';
import type { NatsConfig, NatsSecret } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { withNats } from '@/services/nats/client';
import { monitorAccess } from '@/services/nats/monitor';
import { HttpError, httpJson } from '@/services/net/http';
import type { Reachable } from '@/services/hosts/access';

/**
 * NATS answers for the explorer: monitoring endpoints of one server (varz, connz, routez…),
 * and JetStream through a client connection, which reaches every stream of the account
 * whichever server leads it. Without a client address, streams and consumers come from the
 * servers' jsz pages, merged across a cluster's members.
 */
function natsOf(target: Reachable): { config: NatsConfig; secret: NatsSecret } {
  return { config: target.config as NatsConfig, secret: target.secret as NatsSecret };
}

async function monitor(target: Reachable, path: string): Promise<unknown> {
  const { config, secret } = natsOf(target);
  const access = monitorAccess(config, secret);
  const url = new URL(path, access.base.endsWith('/') ? access.base : `${access.base}/`);
  try {
    return await httpJson(url.toString(), { auth: access.auth, tls: access.tls, timeoutMs: 10_000 });
  } catch (error) {
    if (error instanceof HttpError && path.startsWith('healthz') && error.body) return JSON.parse(error.body) as unknown;
    throw error;
  }
}

interface Connz {
  connections?: Record<string, unknown>[];
  total?: number;
}

interface RouteInfo {
  rid?: number;
  remote_id?: string;
  remote_name?: string;
  ip?: string;
  port?: number;
  rtt?: string;
  pending_size?: number;
  in_msgs?: number;
  out_msgs?: number;
  in_bytes?: number;
  out_bytes?: number;
  subscriptions?: number;
  did_solicit?: boolean;
}

/** Monitoring queries of one server. */
export async function natsMemberQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  switch (id) {
    case 'nats.varz':
      return { type: 'json', value: await monitor(target, 'varz') };
    case 'nats.healthz':
      return { type: 'json', value: await monitor(target, 'healthz') };
    case 'nats.jsz':
      return { type: 'json', value: await monitor(target, 'jsz?accounts=true') };
    case 'nats.accountz':
      return { type: 'json', value: await monitor(target, 'accountz') };
    case 'nats.connz': {
      const limit = Number(params.limit ?? 100);
      const connz = (await monitor(target, `connz?sort=${encodeURIComponent(params.sort ?? 'msgs_to')}&limit=${limit}&auth=true`)) as Connz;
      const name = (params.name ?? '').toLowerCase();
      const rows = (connz.connections ?? [])
        .filter((connection) => !name || String(connection.name ?? '').toLowerCase().includes(name))
        .map((connection) => ({
          cid: connection.cid,
          name: connection.name ?? '',
          ip: connection.ip,
          port: connection.port,
          account: connection.account ?? '',
          lang: [connection.lang, connection.version].filter(Boolean).join(' '),
          subscriptions: connection.subscriptions,
          pending_bytes: connection.pending_bytes,
          in_msgs: connection.in_msgs,
          out_msgs: connection.out_msgs,
          in_bytes: connection.in_bytes,
          out_bytes: connection.out_bytes,
          uptime: connection.uptime,
          idle: connection.idle,
          rtt: connection.rtt ?? '',
        }));
      return {
        type: 'table',
        columns: [
          { key: 'cid', unit: 'code' },
          { key: 'name' },
          { key: 'ip', unit: 'code' },
          { key: 'port', unit: 'code' },
          { key: 'account', unit: 'code' },
          { key: 'lang' },
          { key: 'subscriptions', unit: 'number' },
          { key: 'pending_bytes', unit: 'bytes' },
          { key: 'in_msgs', unit: 'number' },
          { key: 'out_msgs', unit: 'number' },
          { key: 'in_bytes', unit: 'bytes' },
          { key: 'out_bytes', unit: 'bytes' },
          { key: 'uptime' },
          { key: 'idle' },
          { key: 'rtt' },
        ],
        rows,
        truncated: (connz.total ?? rows.length) > rows.length,
      };
    }
    case 'nats.routez': {
      const routez = (await monitor(target, 'routez')) as { routes?: RouteInfo[] };
      const rows = (routez.routes ?? []).map((route) => ({
        rid: route.rid,
        remote: route.remote_name || route.remote_id,
        ip: route.ip,
        port: route.port,
        rtt: route.rtt ?? '',
        solicited: route.did_solicit ?? false,
        subscriptions: route.subscriptions,
        pending_bytes: route.pending_size,
        in_msgs: route.in_msgs,
        out_msgs: route.out_msgs,
        in_bytes: route.in_bytes,
        out_bytes: route.out_bytes,
      }));
      return {
        type: 'table',
        columns: [
          { key: 'rid', unit: 'code' },
          { key: 'remote', unit: 'code' },
          { key: 'ip', unit: 'code' },
          { key: 'port', unit: 'code' },
          { key: 'rtt' },
          { key: 'solicited', unit: 'bool' },
          { key: 'subscriptions', unit: 'number' },
          { key: 'pending_bytes', unit: 'bytes' },
          { key: 'in_msgs', unit: 'number' },
          { key: 'out_msgs', unit: 'number' },
          { key: 'in_bytes', unit: 'bytes' },
          { key: 'out_bytes', unit: 'bytes' },
        ],
        rows,
      };
    }
    case 'nats.leafz': {
      const leafz = (await monitor(target, 'leafz')) as { leafs?: Record<string, unknown>[] };
      const rows = (leafz.leafs ?? []).map((leaf) => ({
        name: leaf.name ?? '',
        account: leaf.account ?? '',
        ip: leaf.ip,
        port: leaf.port,
        rtt: leaf.rtt ?? '',
        subscriptions: leaf.subscriptions,
        in_msgs: leaf.in_msgs,
        out_msgs: leaf.out_msgs,
        in_bytes: leaf.in_bytes,
        out_bytes: leaf.out_bytes,
      }));
      return {
        type: 'table',
        columns: [{ key: 'name' }, { key: 'account', unit: 'code' }, { key: 'ip', unit: 'code' }, { key: 'port', unit: 'code' }, { key: 'rtt' }, { key: 'subscriptions', unit: 'number' }, { key: 'in_msgs', unit: 'number' }, { key: 'out_msgs', unit: 'number' }, { key: 'in_bytes', unit: 'bytes' }, { key: 'out_bytes', unit: 'bytes' }],
        rows,
      };
    }
    default:
      throw new Error(`Unknown NATS query ${id}`);
  }
}

const STREAM_COLUMNS = [
  { key: 'name', unit: 'code' as const },
  { key: 'subjects', unit: 'code' as const },
  { key: 'replicas', unit: 'number' as const },
  { key: 'leader', unit: 'code' as const },
  { key: 'storage' },
  { key: 'retention' },
  { key: 'messages', unit: 'number' as const },
  { key: 'bytes', unit: 'bytes' as const },
  { key: 'first_seq', unit: 'number' as const },
  { key: 'last_seq', unit: 'number' as const },
  { key: 'consumers', unit: 'number' as const },
  { key: 'last_ts', unit: 'time' as const },
];

const CONSUMER_COLUMNS = [
  { key: 'stream', unit: 'code' as const },
  { key: 'name', unit: 'code' as const },
  { key: 'filter', unit: 'code' as const },
  { key: 'ack_policy' },
  { key: 'num_pending', unit: 'number' as const },
  { key: 'num_ack_pending', unit: 'number' as const },
  { key: 'num_redelivered', unit: 'number' as const },
  { key: 'num_waiting', unit: 'number' as const },
  { key: 'delivered_seq', unit: 'number' as const },
  { key: 'ack_floor_seq', unit: 'number' as const },
  { key: 'last_active', unit: 'time' as const },
  { key: 'leader', unit: 'code' as const },
];

function streamRow(info: StreamInfo) {
  return {
    name: info.config.name,
    subjects: (info.config.subjects ?? []).join(', '),
    replicas: info.config.num_replicas,
    leader: info.cluster?.leader ?? '',
    storage: info.config.storage,
    retention: info.config.retention,
    messages: info.state.messages,
    bytes: info.state.bytes,
    first_seq: info.state.first_seq,
    last_seq: info.state.last_seq,
    consumers: info.state.consumer_count,
    last_ts: info.state.last_ts,
  };
}

function consumerRow(info: ConsumerInfo) {
  const config = info.config as ConsumerInfo['config'] & { filter_subjects?: string[] };
  return {
    stream: info.stream_name,
    name: info.name,
    filter: config.filter_subject || (config.filter_subjects ?? []).join(', '),
    ack_policy: config.ack_policy,
    num_pending: info.num_pending,
    num_ack_pending: info.num_ack_pending,
    num_redelivered: info.num_redelivered,
    num_waiting: info.num_waiting,
    delivered_seq: info.delivered.stream_seq,
    ack_floor_seq: info.ack_floor.stream_seq,
    last_active: (info.delivered as unknown as { last_active?: string }).last_active ?? null,
    leader: info.cluster?.leader ?? '',
  };
}

interface JszStream {
  name: string;
  cluster?: { leader?: string };
  config?: { subjects?: string[]; num_replicas?: number; storage?: string; retention?: string };
  state: { messages: number; bytes: number; first_seq: number; last_seq: number; consumer_count: number; last_ts?: string };
  consumer_detail?: (Omit<ConsumerInfo, 'config'> & { config?: ConsumerInfo['config'] })[];
}

/** Streams of every member's jsz page, one record per stream: the one furthest along, which is its leader's. */
async function jszStreams(targets: Reachable[]): Promise<JszStream[]> {
  const byName = new Map<string, JszStream>();
  const answers = await Promise.allSettled(targets.map((target) => monitor(target, 'jsz?accounts=true&streams=true&consumers=true&config=true')));
  for (const answer of answers) {
    if (answer.status !== 'fulfilled') continue;
    const jsz = answer.value as { account_details?: { stream_detail?: JszStream[] }[] };
    for (const account of jsz.account_details ?? []) {
      for (const stream of account.stream_detail ?? []) {
        const known = byName.get(stream.name);
        if (!known || stream.state.last_seq > known.state.last_seq) byName.set(stream.name, stream);
      }
    }
  }
  if (!byName.size && answers.every((answer) => answer.status === 'rejected')) throw new Error(describeError((answers[0] as PromiseRejectedResult).reason));
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The first member with a client address that answers runs the work; the next one is tried when it does not. */
async function throughClient<T>(targets: Reachable[], work: (jsm: Awaited<ReturnType<typeof jetstreamManager>>) => Promise<T>): Promise<T> {
  const clients = targets.filter((target) => natsOf(target).config.serverUrl);
  let last: unknown = new Error('No member has a client address.');
  for (const target of clients) {
    const { config, secret } = natsOf(target);
    try {
      return await withNats(config, secret, async (nc) => work(await jetstreamManager(nc)));
    } catch (error) {
      last = error;
      if (error instanceof Error && /not found|no responders/i.test(error.message)) throw error;
    }
  }
  throw last;
}

function browsed(message: { seq: number; subject: string; time: Date; data?: Uint8Array; header?: Iterable<[string, string[]]> }): BrowsedMessage {
  const headers: Record<string, string> = {};
  for (const [key, values] of message.header ?? []) headers[key] = values.join(', ');
  const data = message.data ?? new Uint8Array();
  const body = decodeBody(data.subarray(0, 4096));
  return { seq: message.seq, subject: message.subject, time: message.time.toISOString(), size: data.length, headers, preview: previewOf(body), encoding: body.encoding };
}

/** Queries about what the cluster shares: streams, consumers, subjects and messages. */
export async function natsSharedQuery(id: string, targets: Reachable[], params: Record<string, string>): Promise<ExplorerResult> {
  const hasClient = targets.some((target) => natsOf(target).config.serverUrl);
  switch (id) {
    case 'nats.streams': {
      if (hasClient) {
        const infos = await throughClient(targets, async (jsm) => {
          const list: StreamInfo[] = [];
          for await (const info of jsm.streams.list()) list.push(info);
          return list;
        });
        return { type: 'table', columns: STREAM_COLUMNS, rows: infos.map(streamRow).sort((a, b) => a.name.localeCompare(b.name)) };
      }
      const streams = await jszStreams(targets);
      return {
        type: 'table',
        columns: STREAM_COLUMNS,
        rows: streams.map((stream) => ({
          name: stream.name,
          subjects: (stream.config?.subjects ?? []).join(', '),
          replicas: stream.config?.num_replicas ?? null,
          leader: stream.cluster?.leader ?? '',
          storage: stream.config?.storage ?? '',
          retention: stream.config?.retention ?? '',
          messages: stream.state.messages,
          bytes: stream.state.bytes,
          first_seq: stream.state.first_seq,
          last_seq: stream.state.last_seq,
          consumers: stream.state.consumer_count,
          last_ts: stream.state.last_ts ?? null,
        })),
        note: 'explorer.note.jsz',
      };
    }
    case 'nats.stream': {
      if (hasClient) return { type: 'json', value: await throughClient(targets, (jsm) => jsm.streams.info(params.stream)) };
      const stream = (await jszStreams(targets)).find((item) => item.name === params.stream);
      if (!stream) throw new Error(`Stream ${params.stream} was not found.`);
      return { type: 'json', value: { ...stream, consumer_detail: undefined }, note: 'explorer.note.jsz' };
    }
    case 'nats.consumers': {
      if (hasClient) {
        const infos = await throughClient(targets, async (jsm) => {
          const streams: string[] = [];
          if (params.stream) streams.push(params.stream);
          else for await (const info of jsm.streams.list()) streams.push(info.config.name);
          const list: ConsumerInfo[] = [];
          for (const stream of streams) for await (const info of jsm.consumers.list(stream)) list.push(info);
          return list;
        });
        return { type: 'table', columns: CONSUMER_COLUMNS, rows: infos.map(consumerRow) };
      }
      const streams = (await jszStreams(targets)).filter((stream) => !params.stream || stream.name === params.stream);
      const rows = streams.flatMap((stream) => (stream.consumer_detail ?? []).map((consumer) => consumerRow({ ...consumer, stream_name: stream.name, config: consumer.config ?? ({} as ConsumerInfo['config']) } as ConsumerInfo)));
      return { type: 'table', columns: CONSUMER_COLUMNS, rows, note: 'explorer.note.jsz' };
    }
    case 'nats.consumer': {
      if (hasClient) return { type: 'json', value: await throughClient(targets, (jsm) => jsm.consumers.info(params.stream, params.consumer)) };
      const stream = (await jszStreams(targets)).find((item) => item.name === params.stream);
      const consumer = stream?.consumer_detail?.find((item) => item.name === params.consumer);
      if (!consumer) throw new Error(`Consumer ${params.stream}/${params.consumer} was not found.`);
      return { type: 'json', value: consumer, note: 'explorer.note.jsz' };
    }
    case 'nats.subjects': {
      const subjects = await throughClient(targets, async (jsm) => {
        const info = await jsm.streams.info(params.stream, { subjects_filter: '>' });
        return Object.entries((info.state.subjects ?? {}) as Record<string, number>).map(([subject, count]) => ({ stream: params.stream, subject, count }));
      });
      subjects.sort((a, b) => b.count - a.count);
      return { type: 'table', columns: [{ key: 'subject', unit: 'code' }, { key: 'count', unit: 'number' }], rows: subjects.slice(0, 5000), truncated: subjects.length > 5000 };
    }
    case 'nats.messages':
      return throughClient(targets, async (jsm) => {
        const info = await jsm.streams.info(params.stream);
        const count = Number(params.count ?? 20);
        const messages: BrowsedMessage[] = [];
        const first = info.state.first_seq;
        const last = info.state.last_seq;
        if (params.subject) {
          let seq = Math.max(first, Number(params.seq ?? first));
          while (messages.length < count && seq <= last) {
            const message = await jsm.streams.getMessage(params.stream, { next_by_subj: params.subject, seq } as unknown as MsgRequest).catch(() => null);
            if (!message) break;
            messages.push(browsed(message));
            seq = message.seq + 1;
          }
          const lastShown = messages.at(-1)?.seq ?? null;
          return { type: 'messages', stream: params.stream, messages, firstSeq: first, lastSeq: last, olderSeq: null, newerSeq: lastShown !== null && lastShown < last ? lastShown + 1 : null };
        }
        let seq = Math.min(last, Number(params.seq ?? last));
        let misses = 0;
        while (messages.length < count && seq >= first && seq > 0 && misses < count * 4) {
          const message = await jsm.streams.getMessage(params.stream, { seq }).catch(() => null);
          if (message) messages.push(browsed(message));
          else misses += 1;
          seq -= 1;
        }
        return { type: 'messages', stream: params.stream, messages, firstSeq: first, lastSeq: last, olderSeq: seq >= first && seq > 0 ? seq : null, newerSeq: null };
      });
    case 'nats.message':
      return throughClient(targets, async (jsm) => {
        const message = await jsm.streams.getMessage(params.stream, { seq: Number(params.seq) });
        if (!message) throw new Error(`Message ${params.seq} is not in ${params.stream}.`);
        return { type: 'message', stream: params.stream, message: browsed(message), body: decodeBody(message.data ?? new Uint8Array()) };
      });
    default:
      throw new Error(`Unknown NATS query ${id}`);
  }
}
