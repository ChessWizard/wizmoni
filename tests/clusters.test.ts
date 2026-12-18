import { describe, expect, it } from 'vitest';
import type { MemberReading, MemberStatus } from '@/core/clusters/derive';
import { entryRate, mergeNats, pickEntry } from '@/core/clusters/derive';
import { flattenCluster } from '@/core/metrics/flatten';
import { clusterConfigSchema } from '@/core/resources/kinds';
import type { NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import type { StreamFixture } from './fixtures/nats';
import { snapshot } from './fixtures/nats';

const T0 = Date.UTC(2026, 11, 10, 9, 0, 0);
const NAMES = ['nats-1', 'nats-2', 'nats-3'] as const;
const replicas = NAMES.map((name) => ({ name, current: true }));

/** The R3 stream ORDERS with one push consumer; nats-2 leads both. Followers may lag behind. */
function orders(lastSeq: number): StreamFixture {
  return {
    name: 'ORDERS',
    subjects: ['orders.>'],
    messages: lastSeq,
    bytes: lastSeq * 100,
    lastSeq,
    numReplicas: 3,
    leader: 'nats-2',
    replicas,
    consumers: [{ name: 'billing', pending: 5, ackPending: 1, delivered: lastSeq - 5, acked: lastSeq - 6, deliverSubject: 'deliver.billing', leader: 'nats-2', replicas }],
  };
}

interface MemberInput {
  lastSeq: number;
  connections: { cid: number; name: string; subs?: string[] }[];
  /** Messages that came in over ten seconds, and how many of them came from the other servers. */
  inMsgs: number;
  routeIn: number;
  /** Messages the stream stored over the same ten seconds. */
  published?: number;
  status?: MemberStatus;
}

/** One member read twice, ten seconds apart, so its rates and its client/route split are measured. */
function member(name: (typeof NAMES)[number], input: MemberInput): MemberReading<NatsDerived> {
  const base = { serverName: name, clusterName: 'gw', routes: 2, metaLeader: 'nats-1', metaSize: 3, connections: input.connections };
  const link = (inMsgs: number) => [{ id: `route-${name}`, kind: 'route' as const, name: 'peer', inMsgs, outMsgs: inMsgs, inBytes: inMsgs * 50, outBytes: inMsgs * 50 }];
  const first = deriveNats(snapshot({ ...base, streams: [orders(input.lastSeq - (input.published ?? 0))], at: T0 - 10_000, inMsgs: 10_000, outMsgs: 10_000, links: link(5_000) }), null);
  const second = deriveNats(snapshot({ ...base, streams: [orders(input.lastSeq)], at: T0, inMsgs: 10_000 + input.inMsgs, outMsgs: 10_000 + input.inMsgs, links: link(5_000 + input.routeIn) }), first.counters);
  const subscribers: Record<string, number[]> = {};
  for (const connection of input.connections) for (const subject of connection.subs ?? []) (subscribers[subject] ??= []).push(connection.cid);
  return { id: name, name, status: input.status ?? 'UP', enabled: true, collectedAt: input.status === 'DOWN' ? T0 - 600_000 : T0, intervalSec: 10, error: null, derived: second.derived, subscribers };
}

function cluster(down: (typeof NAMES)[number][] = [], published = 0, entryStreams: string[] = []) {
  const inputs: Record<(typeof NAMES)[number], MemberInput> = {
    'nats-1': { lastSeq: 990, connections: [{ cid: 5, name: 'billing-a', subs: ['deliver.billing'] }], inMsgs: 80, routeIn: 80, published },
    'nats-2': { lastSeq: 1000, connections: [{ cid: 7, name: 'billing-b', subs: ['deliver.billing'] }, { cid: 9, name: 'api' }], inMsgs: 180 + 2 * published, routeIn: 80, published },
    'nats-3': { lastSeq: 995, connections: [], inMsgs: 80, routeIn: 80, published },
  };
  return mergeNats({
    name: 'gw-nats',
    now: T0,
    quorum: null,
    entryStreams,
    members: NAMES.map((name) => member(name, { ...inputs[name], status: down.includes(name) ? 'DOWN' : 'UP' })),
  });
}

describe('reading a replicated entry once', () => {
  it('takes the leader’s copy, otherwise the most advanced and freshest one, and still names the leader', () => {
    const candidate = (member: string, lastSeq: number, isLeader: boolean, at = T0) => ({ member, entry: { lastSeq }, isLeader, leader: 'nats-2', at });
    expect(pickEntry([candidate('nats-1', 990, false), candidate('nats-2', 1000, true)], (entry) => entry.lastSeq)).toMatchObject({ member: 'nats-2', fromLeader: true });
    expect(pickEntry([candidate('nats-1', 990, false), candidate('nats-3', 995, false)], (entry) => entry.lastSeq)).toMatchObject({ member: 'nats-3', fromLeader: false, leader: 'nats-2' });
    expect(pickEntry([candidate('nats-1', 995, false, T0 - 5_000), candidate('nats-3', 995, false, T0)], (entry) => entry.lastSeq)?.member).toBe('nats-3');
    expect(pickEntry([])).toBeNull();
  });
});

describe('a three-node NATS cluster', () => {
  it('counts an R3 stream and its consumer once, read from their leader', () => {
    const merged = cluster();
    expect(merged.nats?.streams).toHaveLength(1);
    expect(merged.nats?.totals.messages).toBe(1000);
    expect(merged.nats?.consumers).toHaveLength(1);
    expect(merged.natsCluster?.streams[0]).toMatchObject({ key: 'ORDERS', source: 'nats-2', fromLeader: true, leader: 'nats-2', replicas: 3 });
    expect(merged.natsCluster?.consumers[0]).toMatchObject({ key: 'ORDERS/billing', source: 'nats-2', fromLeader: true });
    expect(merged.natsCluster?.leaderCounts).toEqual({ 'nats-2': 2 });
  });

  it('falls over to a healthy member when the leader stops answering', () => {
    const merged = cluster(['nats-2']);
    expect(merged.natsCluster?.streams[0]).toMatchObject({ source: 'nats-3', fromLeader: false, leader: 'nats-2' });
    expect(merged.nats?.totals.messages).toBe(995);
    expect(merged.health).toMatchObject({ size: 3, up: 2, quorum: 2, hasQuorum: true, leader: 'nats-1' });
    expect(cluster(['nats-2', 'nats-3']).health.hasQuorum).toBe(false);
  });

  it('merges the members’ connection lists to count subscribers and instances', () => {
    const merged = cluster();
    expect(merged.nats?.connections.map((connection) => connection.ref).sort()).toEqual(['nats-1#5', 'nats-2#7', 'nats-2#9']);
    const consumer = merged.nats?.consumers[0];
    expect(consumer?.instances).toBe(2);
    expect(consumer?.instanceRefs.sort()).toEqual(['nats-1#5', 'nats-2#7']);
  });

  it('keeps the servers’ own chatter apart from what clients send', () => {
    const merged = cluster();
    expect(merged.load.source).toBe('measured');
    expect(merged.load.inRate).toBeCloseTo(10);
    expect(merged.load.internalInRate).toBeCloseTo(24);
    const idle = merged.members.find((row) => row.name === 'nats-1');
    expect(idle?.clientInRate).toBe(0);
    expect(idle?.internalInRate).toBeCloseTo(8);
  });

  it('counts real messages from the streams and consumers, not from the connection traffic', () => {
    const idle = cluster();
    expect(idle.load.publishedRate).toBe(0);
    expect(idle.load.processedRate).toBe(0);
    expect(idle.load.internalInRate).toBeGreaterThan(0);

    const busy = cluster([], 100);
    expect(busy.load.publishedRate).toBeCloseTo(10);
    expect(busy.load.processedRate).toBeCloseTo(10);
    expect(busy.load.inRate).toBeCloseTo(30);
    expect(busy.nats?.totals.processedRate).toBeCloseTo(10);
  });

  it('counts what arrives from outside only on the streams marked as entry', () => {
    expect(cluster([], 100).load.entryRate).toBeNull();
    expect(cluster([], 100, ['MISSING']).load.entryRate).toBeNull();
    const marked = cluster([], 100, ['ORDERS']);
    expect(marked.load.entryRate).toBeCloseTo(10);
    expect(flattenCluster(marked)['cluster.entry_rate']).toBeCloseTo(10);
    expect(flattenCluster(cluster([], 100))['cluster.entry_rate']).toBeUndefined();
    const streams = [
      { name: 'INGEST', pubRate: 4 },
      { name: 'WORK', pubRate: 4 },
      { name: 'ARCHIVE', pubRate: 4 },
      { name: 'IDLE', pubRate: null },
    ];
    expect(entryRate(streams, ['INGEST'])).toBe(4);
    expect(entryRate(streams, ['INGEST', 'IDLE'])).toBe(4);
    expect(entryRate(streams, ['IDLE'])).toBeNull();
    expect(clusterConfigSchema.parse({ memberKind: 'nats' }).entryStreams).toEqual([]);
    expect(clusterConfigSchema.safeParse({ memberKind: 'nats', entryStreams: [''] }).success).toBe(false);
  });

  it('gives each member the messages of the streams and consumers it leads', () => {
    const busy = cluster([], 100);
    const leaders = new Set([...(busy.natsCluster?.streams ?? []), ...(busy.natsCluster?.consumers ?? [])].map((entry) => entry.leader));
    const total = (pick: (member: (typeof busy.members)[number]) => number | null) => busy.members.reduce((sum, member) => sum + (pick(member) ?? 0), 0);
    expect(total((member) => member.publishedRate)).toBeCloseTo(busy.load.publishedRate ?? 0);
    expect(total((member) => member.processedRate)).toBeCloseTo(busy.load.processedRate ?? 0);
    for (const member of busy.members) {
      if (!leaders.has(member.serverName)) {
        expect(member.publishedRate ?? 0).toBe(0);
        expect(member.processedRate ?? 0).toBe(0);
      }
    }

    const down = cluster(['nats-3'], 100);
    expect(down.members.find((member) => member.name === 'nats-3')?.publishedRate).toBeNull();
  });
});
