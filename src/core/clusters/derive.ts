import type { ClickHouseDerived } from '../clickhouse/derive';
import type { ConnectionDerived, ConsumerDerived, NatsDerived, ReplicaPeer, ServerDerived, StreamDerived, TrafficSplit } from '../nats/derive';
import { processedRate } from '../nats/derive';
import { compareVersions } from '../nats/monitor';
import type { RedisDerived } from '../redis/derive';
import type { ClusterableKind } from '../resources/kinds';
import { classifyFailure, targetSide } from '../insights/reach';

/**
 * A cluster read through its members. Every member is collected as a resource of its own;
 * the cluster takes their latest readings and builds one view of what they share:
 *
 * - each NATS stream and consumer from the member that leads it, whose numbers are
 *   authoritative (a follower's pending count can be stale or zero), falling back to the
 *   freshest member that holds it while there is no reachable leader;
 * - subscribers and instances from the connection lists of all members together, since a
 *   client is connected to one member only;
 * - the real load as the sum of the members' client traffic, without what the members
 *   tell each other.
 */
export type MemberStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface MemberReading<D> {
  id: string;
  name: string;
  status: MemberStatus;
  enabled: boolean;
  collectedAt: number | null;
  intervalSec: number;
  error: string | null;
  derived: D | null;
  /** Deliver subject → connection ids on this member, from its last connection list; null when not known. */
  subscribers?: Record<string, number[]> | null;
}

export interface ClusterMember {
  id: string;
  name: string;
  status: MemberStatus;
  fresh: boolean;
  ageSec: number | null;
  error: string | null;
  /** The member's name inside the cluster: the NATS server name, the Redis address, the ClickHouse host. */
  serverName: string | null;
  role: 'leader' | 'follower' | 'primary' | 'replica' | 'member' | null;
  version: string | null;
  clientInRate: number | null;
  clientOutRate: number | null;
  internalInRate: number | null;
  internalOutRate: number | null;
  connections: number | null;
  cpuShare: number | null;
  memoryBytes: number | null;
  storageUsed: number | null;
  storageMax: number | null;
  /** How many replicated streams and consumers this member leads. */
  leads: number;
  publishedRate: number | null;
  processedRate: number | null;
  reach?: MemberReach;
  seenByPeers?: boolean | null;
  down?: boolean;
}

export type MemberReach = 'fresh' | 'late' | 'failing' | 'unknown';

export interface ClusterHealth {
  size: number;
  up: number;
  quorum: number;
  hasQuorum: boolean;
  down?: number;
  unread?: number;
  leader: string | null;
  /** Peers the cluster reports that are not members in wizmoni, so they are not watched. */
  unmonitored: string[];
  versions: string[];
}

export interface ClusterLoad {
  /** What clients send in and get out per second, across members; internal chatter excluded. */
  inRate: number | null;
  outRate: number | null;
  internalInRate: number | null;
  internalOutRate: number | null;
  publishedRate: number | null;
  processedRate: number | null;
  entryRate?: number | null;
  unit: 'msgs' | 'ops' | 'queries';
  /** `measured` when every fresh member split its traffic, `partial` when some could not. */
  source: 'measured' | 'partial' | 'unknown';
}

export interface ReplicatedEntry {
  key: string;
  kind: 'stream' | 'consumer';
  leader: string | null;
  /** Whether the numbers came from the leader; false while it is unreachable or being elected. */
  fromLeader: boolean;
  source: string | null;
  replicas: number;
  peers: ReplicaPeer[];
}

export interface NatsClusterView {
  name: string;
  metaLeader: string | null;
  metaSize: number | null;
  peers: (ReplicaPeer & { monitored: boolean })[];
  streams: ReplicatedEntry[];
  consumers: ReplicatedEntry[];
  leaderCounts: Record<string, number>;
}

export interface RedisClusterView {
  primaries: string[];
  replicas: { member: string; linkUp: boolean; lagSec: number | null }[];
  opsRate: number | null;
  memoryUsed: number | null;
  keys: number | null;
}

export interface ClickHouseClusterView {
  queryRate: number | null;
  insertedRowsRate: number | null;
  maxReplicaDelaySec: number | null;
  readonlyReplicas: number;
  keeperDown: string[];
  bytes: number | null;
}

export interface ClusterDerived {
  kind: 'cluster';
  at: number;
  memberKind: ClusterableKind;
  members: ClusterMember[];
  health: ClusterHealth;
  load: ClusterLoad;
  /** For a NATS cluster: one NATS view, each stream and consumer once, from its leader. */
  nats: NatsDerived | null;
  natsCluster: NatsClusterView | null;
  redis: RedisClusterView | null;
  clickhouse: ClickHouseClusterView | null;
}

/** A member reading is fresh when it is newer than three of its intervals (at least 30 seconds). */
export function isFresh(reading: { collectedAt: number | null; intervalSec: number; status: MemberStatus; enabled: boolean }, now: number): boolean {
  if (!reading.enabled || !reading.collectedAt || reading.status === 'DOWN') return false;
  return now - reading.collectedAt <= Math.max(30, reading.intervalSec * 3) * 1000;
}

export const PEER_ACTIVE_SEC = 60;

export function memberReach(reading: { collectedAt: number | null; status: MemberStatus; enabled: boolean; error: string | null }, fresh: boolean): MemberReach {
  if (fresh) return 'fresh';
  if (!reading.enabled || (reading.collectedAt === null && !reading.error)) return 'unknown';
  return reading.status === 'DOWN' || reading.error ? 'failing' : 'late';
}

export function peerSeen(entries: { offline: boolean; activeAgoSec: number | null }[], leaderSeen: boolean): boolean | null {
  if (leaderSeen) return true;
  if (!entries.length) return null;
  return entries.some((entry) => !entry.offline && (entry.activeAgoSec === null || entry.activeAgoSec <= PEER_ACTIVE_SEC));
}

export function confirmedDown(reach: MemberReach, seen: boolean | null, error: string | null): boolean {
  if (reach === 'fresh') return false;
  if (seen !== null) return !seen;
  return reach === 'failing' && (error === null || targetSide(classifyFailure(error)));
}

function withReach<D>(row: ClusterMember, reading: MemberReading<D>, seen: boolean | null): ClusterMember {
  const reach = memberReach(reading, row.fresh);
  return { ...row, reach, seenByPeers: reach === 'fresh' ? true : seen, down: confirmedDown(reach, seen, reading.error) };
}

export function membersUp(members: ClusterMember[]): number {
  return members.filter((member) => member.fresh || (member.down === false && member.seenByPeers === true)).length;
}

export function clustersAwaitingMembers(resources: { id: string; kind: string; clusterId: string | null; stackId?: string | null }[], collected: (id: string) => boolean): Set<string> {
  const clusters = new Set(resources.filter((resource) => resource.kind === 'cluster' || resource.kind === 'stack').map((resource) => resource.id));
  const waiting = new Set<string>();
  for (const resource of resources) {
    if (resource.clusterId && clusters.has(resource.clusterId) && !collected(resource.id)) waiting.add(resource.clusterId);
    if (resource.stackId && clusters.has(resource.stackId) && !collected(resource.id)) waiting.add(resource.stackId);
  }
  return waiting;
}

function countDown(members: ClusterMember[]): { down: number; unread: number } {
  return { down: members.filter((member) => member.down).length, unread: members.filter((member) => !member.fresh && !member.down).length };
}

function sum(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? known.reduce((total, value) => total + value, 0) : null;
}

function maxOf(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? Math.max(...known) : null;
}

function minOf(values: (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return known.length ? Math.min(...known) : null;
}

/** The default quorum: a majority for NATS (its Raft groups need one), one member for the others. */
export function defaultQuorum(memberKind: ClusterableKind, size: number): number {
  if (size <= 0) return 1;
  return memberKind === 'nats' ? Math.floor(size / 2) + 1 : 1;
}

function lowestVersion(versions: string[]): string {
  return [...versions].sort(compareVersions)[0] ?? '';
}

/**
 * The reading to trust for one replicated stream or consumer: the leader's when a fresh member
 * leads it, otherwise the most advanced (`rank`) and then the newest follower reading, marked
 * as not from the leader so rules can leave it alone until a leader is back.
 */
export function pickEntry<T>(
  candidates: { member: string; entry: T; isLeader: boolean; leader: string | null; at: number }[],
  rank: (entry: T) => number = () => 0,
): { member: string; entry: T; fromLeader: boolean; leader: string | null } | null {
  if (!candidates.length) return null;
  const leading = candidates.find((candidate) => candidate.isLeader);
  if (leading) return { member: leading.member, entry: leading.entry, fromLeader: true, leader: leading.leader };
  const named = candidates.map((candidate) => candidate.leader).find((leader) => Boolean(leader)) ?? null;
  const freshest = [...candidates].sort((a, b) => rank(b.entry) - rank(a.entry) || b.at - a.at)[0];
  return { member: freshest.member, entry: freshest.entry, fromLeader: false, leader: named };
}

function natsMember(reading: MemberReading<NatsDerived>, fresh: boolean, now: number, leads: number, work: { published: number | null; processed: number | null }): ClusterMember {
  const derived = reading.derived;
  const server = derived?.server;
  const traffic = server?.traffic;
  return {
    id: reading.id,
    name: reading.name,
    status: reading.status,
    fresh,
    ageSec: reading.collectedAt ? Math.max(0, (now - reading.collectedAt) / 1000) : null,
    error: reading.error,
    serverName: server?.name || null,
    role: server?.meta ? (server.meta.isLeader ? 'leader' : 'follower') : 'member',
    version: server?.version ?? null,
    clientInRate: traffic?.clientInMsgsRate ?? null,
    clientOutRate: traffic?.clientOutMsgsRate ?? null,
    internalInRate: traffic ? sum([traffic.routeInMsgsRate, traffic.linkInMsgsRate]) : null,
    internalOutRate: traffic ? sum([traffic.routeOutMsgsRate, traffic.linkOutMsgsRate]) : null,
    connections: server?.connections ?? null,
    cpuShare: server && server.cores > 0 ? server.cpu / (100 * server.cores) : null,
    memoryBytes: server?.memBytes ?? null,
    storageUsed: derived?.jetstream.enabled ? derived.jetstream.storageUsed : null,
    storageMax: derived?.jetstream.enabled ? derived.jetstream.storageMax : null,
    leads,
    publishedRate: work.published,
    processedRate: work.processed,
  };
}

/** One NATS view of the cluster, each stream and consumer read once from the member that leads it. */
export function entryRate(streams: readonly { name: string; pubRate: number | null }[], entry: readonly string[]): number | null {
  const wanted = new Set(entry);
  const known = streams.filter((stream) => wanted.has(stream.name) && stream.pubRate !== null);
  return known.length ? known.reduce((total, stream) => total + (stream.pubRate ?? 0), 0) : null;
}

export function mergeNats(input: { name: string; members: MemberReading<NatsDerived>[]; now: number; quorum: number | null; entryStreams?: readonly string[] }): ClusterDerived {
  const { now } = input;
  const fresh = input.members.filter((member) => member.derived && isFresh(member, now));
  const views = fresh.map((member) => ({ member, derived: member.derived as NatsDerived }));

  const streamCandidates = new Map<string, { member: string; entry: StreamDerived; isLeader: boolean; leader: string | null; at: number }[]>();
  const consumerCandidates = new Map<string, { member: string; entry: ConsumerDerived; isLeader: boolean; leader: string | null; at: number }[]>();
  for (const { derived } of views) {
    for (const stream of derived.streams) {
      const list = streamCandidates.get(stream.name) ?? [];
      list.push({ member: derived.server.name, entry: stream, isLeader: stream.isLeader, leader: stream.leader, at: derived.at });
      streamCandidates.set(stream.name, list);
    }
    for (const consumer of derived.consumers) {
      const list = consumerCandidates.get(consumer.key) ?? [];
      list.push({ member: derived.server.name, entry: consumer, isLeader: consumer.isLeader, leader: consumer.leader, at: derived.at });
      consumerCandidates.set(consumer.key, list);
    }
  }

  const leaderCounts: Record<string, number> = {};
  const count = (leader: string | null) => {
    if (leader) leaderCounts[leader] = (leaderCounts[leader] ?? 0) + 1;
  };

  const published = new Map<string, number>();
  const processed = new Map<string, number>();
  const addWork = (into: Map<string, number>, leader: string | null, rate: number | null) => {
    if (leader && rate !== null) into.set(leader, (into.get(leader) ?? 0) + rate);
  };

  const streamEntries: ReplicatedEntry[] = [];
  const streams: StreamDerived[] = [];
  for (const [name, candidates] of [...streamCandidates.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const picked = pickEntry(candidates, (entry) => entry.lastSeq);
    if (!picked) continue;
    streams.push({ ...picked.entry, isLeader: picked.fromLeader });
    if (picked.entry.replicas > 1) count(picked.leader);
    addWork(published, picked.leader ?? (picked.entry.replicas <= 1 ? picked.member : null), picked.entry.pubRate);
    streamEntries.push({ key: name, kind: 'stream', leader: picked.leader, fromLeader: picked.fromLeader, source: picked.member, replicas: picked.entry.replicas, peers: picked.entry.peers });
  }

  const subscribersKnown = fresh.every((member) => member.subscribers !== null && member.subscribers !== undefined);
  const refsBySubject = new Map<string, string[]>();
  for (const member of fresh) {
    const serverName = member.derived?.server.name ?? member.name;
    for (const [subject, cids] of Object.entries(member.subscribers ?? {})) {
      const list = refsBySubject.get(subject) ?? [];
      for (const cid of cids) list.push(`${serverName}#${cid}`);
      refsBySubject.set(subject, list);
    }
  }

  const consumersOfRef = new Map<string, string[]>();
  const consumerEntries: ReplicatedEntry[] = [];
  const consumers: ConsumerDerived[] = [];
  for (const [key, candidates] of [...consumerCandidates.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const picked = pickEntry(candidates);
    if (!picked) continue;
    const entry = picked.entry;
    const refs = entry.deliverSubject ? refsBySubject.get(entry.deliverSubject) ?? [] : [];
    for (const ref of refs) consumersOfRef.set(ref, [...(consumersOfRef.get(ref) ?? []), key]);
    const stream = streams.find((item) => item.name === entry.stream);
    consumers.push({
      ...entry,
      isLeader: picked.fromLeader,
      instances: entry.deliverSubject ? (subscribersKnown ? refs.length : null) : entry.instances,
      instanceRefs: entry.deliverSubject ? refs : entry.instanceRefs,
      instanceCids: [],
    });
    if ((stream?.replicas ?? 1) > 1) count(picked.leader);
    addWork(processed, picked.leader ?? ((stream?.replicas ?? 1) <= 1 ? picked.member : null), entry.ackRate);
    consumerEntries.push({ key, kind: 'consumer', leader: picked.leader, fromLeader: picked.fromLeader, source: picked.member, replicas: stream?.replicas ?? 1, peers: entry.peers });
  }

  const connections: ConnectionDerived[] = views
    .flatMap(({ derived }) => derived.connections.map((connection) => ({ ...connection, consumers: consumersOfRef.get(connection.ref) ?? connection.consumers })))
    .sort((a, b) => b.outMsgs - a.outMsgs);

  const servers = views.map(({ derived }) => derived.server);
  const traffics = servers.map((server) => server.traffic);
  const allSplit = traffics.length > 0 && traffics.every((traffic) => traffic.source !== 'unknown');
  const someSplit = traffics.some((traffic) => traffic.source !== 'unknown');
  const traffic: TrafficSplit = {
    source: allSplit ? (traffics.some((item) => item.source === 'measured') ? 'measured' : 'none') : 'unknown',
    clientInMsgsRate: allSplit ? sum(traffics.map((item) => item.clientInMsgsRate)) : null,
    clientOutMsgsRate: allSplit ? sum(traffics.map((item) => item.clientOutMsgsRate)) : null,
    clientInBytesRate: allSplit ? sum(traffics.map((item) => item.clientInBytesRate)) : null,
    clientOutBytesRate: allSplit ? sum(traffics.map((item) => item.clientOutBytesRate)) : null,
    routeInMsgsRate: allSplit ? sum(traffics.map((item) => item.routeInMsgsRate)) : null,
    routeOutMsgsRate: allSplit ? sum(traffics.map((item) => item.routeOutMsgsRate)) : null,
    linkInMsgsRate: allSplit ? sum(traffics.map((item) => item.linkInMsgsRate)) : null,
    linkOutMsgsRate: allSplit ? sum(traffics.map((item) => item.linkOutMsgsRate)) : null,
  };

  const metas = servers.map((server) => server.meta).filter((meta): meta is NonNullable<ServerDerived['meta']> => meta !== null);
  const metaLeader = metas.find((meta) => meta.isLeader)?.leader ?? metas.find((meta) => meta.leader)?.leader ?? null;
  const metaSize = maxOf(metas.map((meta) => meta.clusterSize));
  const monitoredNames = new Set(input.members.map((member) => member.derived?.server.name).filter((name): name is string => Boolean(name)));
  const leaderMeta = metas.find((meta) => meta.isLeader) ?? metas[0];
  const peerNames = new Set<string>();
  const peers: (ReplicaPeer & { monitored: boolean })[] = [];
  if (leaderMeta) {
    const self = servers.find((server) => server.meta === leaderMeta);
    if (self) {
      peers.push({ name: self.name, current: true, offline: false, lag: 0, activeAgoSec: 0, monitored: true });
      peerNames.add(self.name);
    }
    for (const peer of leaderMeta.peers) {
      if (peerNames.has(peer.name)) continue;
      peerNames.add(peer.name);
      peers.push({ ...peer, monitored: monitoredNames.has(peer.name) });
    }
  }

  const clusterName = servers.find((server) => server.clusterName)?.clusterName || metas[0]?.name || input.name;
  const versions = [...new Set(servers.map((server) => server.version).filter(Boolean))];
  const size = Math.max(input.members.length, metaSize ?? 0);
  const quorum = input.quorum ?? defaultQuorum('nats', size);
  const peerEntries = (name: string) => {
    if (!name) return [];
    const fromMeta = peers.filter((peer) => peer.name === name && !(peer.current && peer.lag === 0 && peer.activeAgoSec === 0 && servers.some((server) => server.name === name)));
    const fromEntries = [...streamEntries, ...consumerEntries].filter((entry) => entry.fromLeader).flatMap((entry) => entry.peers.filter((peer) => peer.name === name));
    return [...fromMeta, ...fromEntries];
  };
  const leaderNames = new Set(metas.map((meta) => meta.leader).filter(Boolean));
  const memberRows = input.members.map((member) => {
    const serverName = member.derived?.server.name ?? '';
    const live = fresh.includes(member) && Boolean(serverName) && Boolean(member.derived?.jetstream.enabled);
    const work = {
      published: live && streams.some((stream) => stream.pubRate !== null) ? published.get(serverName) ?? 0 : null,
      processed: live && consumers.some((consumer) => consumer.ackRate !== null) ? processed.get(serverName) ?? 0 : null,
    };
    const row = natsMember(member, fresh.includes(member), now, serverName ? leaderCounts[serverName] ?? 0 : 0, work);
    return withReach(row, member, peerSeen(peerEntries(serverName), Boolean(serverName) && leaderNames.has(serverName)));
  });
  const offlineUnmonitored = peers.filter((peer) => !peer.monitored && peer.offline).length;
  const counted = countDown(memberRows);
  const jetstreamOn = views.some(({ derived }) => derived.jetstream.enabled);
  const natsQuorum = size - counted.down - offlineUnmonitored >= quorum && !(jetstreamOn && metas.length > 0 && !metaLeader);

  const jetstreams = views.map(({ derived }) => derived.jetstream).filter((jetstream) => jetstream.enabled);
  const storageUsed = sum(jetstreams.map((jetstream) => jetstream.storageUsed)) ?? 0;
  const storageMax = sum(jetstreams.map((jetstream) => jetstream.storageMax)) ?? 0;
  const knownPub = streams.filter((stream) => stream.pubRate !== null);
  const knownBytes = streams.filter((stream) => stream.bytesRate !== null);
  const projectable = streams.filter((stream) => stream.maxAgeSec > 0 || stream.maxBytes > 0);
  const projectedStorage =
    streams.length > 0 && projectable.every((stream) => stream.projectedBytes !== null || stream.maxAgeSec === 0)
      ? streams.reduce((total, stream) => total + (stream.projectedBytes ?? stream.bytes) * Math.max(1, stream.replicas), 0)
      : null;

  const server: ServerDerived = {
    name: clusterName,
    id: '',
    version: lowestVersion(versions),
    go: '',
    startedAt: '',
    uptimeSec: minOf(servers.map((item) => item.uptimeSec)),
    restarted: servers.some((item) => item.restarted),
    cores: servers.reduce((total, item) => total + item.cores, 0),
    gomaxprocs: servers.reduce((total, item) => total + item.gomaxprocs, 0),
    cpu: maxOf(servers.map((item) => item.cpu)) ?? 0,
    memBytes: servers.reduce((total, item) => total + item.memBytes, 0),
    connections: servers.reduce((total, item) => total + item.connections, 0),
    totalConnections: servers.reduce((total, item) => total + item.totalConnections, 0),
    subscriptions: connections.reduce((total, connection) => total + connection.subscriptions, 0),
    slowConsumers: servers.reduce((total, item) => total + item.slowConsumers, 0),
    slowConsumersDelta: servers.reduce((total, item) => total + item.slowConsumersDelta, 0),
    inMsgsRate: sum(servers.map((item) => item.inMsgsRate)),
    outMsgsRate: sum(servers.map((item) => item.outMsgsRate)),
    inBytesRate: sum(servers.map((item) => item.inBytesRate)),
    outBytesRate: sum(servers.map((item) => item.outBytesRate)),
    maxPayload: minOf(servers.map((item) => item.maxPayload)) ?? 0,
    writeDeadlineSec: maxOf(servers.map((item) => item.writeDeadlineSec)) ?? 0,
    authRequired: servers.length > 0 && servers.every((item) => item.authRequired),
    tlsRequired: servers.length > 0 && servers.every((item) => item.tlsRequired),
    healthy: servers.length > 0 && servers.every((item) => item.healthy) && natsQuorum,
    latencyMs: maxOf(servers.map((item) => item.latencyMs)) ?? 0,
    monitorPublic: servers.some((item) => item.monitorPublic === true) ? true : servers.every((item) => item.monitorPublic === false) ? false : null,
    clusterName,
    routes: servers.reduce((total, item) => total + item.routes, 0),
    gateways: maxOf(servers.map((item) => item.gateways)) ?? 0,
    leafnodes: servers.reduce((total, item) => total + item.leafnodes, 0),
    traffic,
    meta: leaderMeta ? { ...leaderMeta, isLeader: false } : null,
  };

  const nats: NatsDerived = {
    kind: 'nats',
    at: maxOf(views.map(({ derived }) => derived.at)) ?? now,
    intervalSec: minOf(views.map(({ derived }) => derived.intervalSec)),
    server,
    jetstream: {
      enabled: jetstreams.length > 0,
      storeDir: '',
      syncIntervalSec: null,
      storageUsed,
      storageMax,
      storagePct: storageMax > 0 ? storageUsed / storageMax : null,
      memoryUsed: sum(jetstreams.map((jetstream) => jetstream.memoryUsed)) ?? 0,
      memoryMax: sum(jetstreams.map((jetstream) => jetstream.memoryMax)) ?? 0,
      apiTotal: sum(jetstreams.map((jetstream) => jetstream.apiTotal)) ?? 0,
      apiErrors: sum(jetstreams.map((jetstream) => jetstream.apiErrors)) ?? 0,
      apiErrorsRate: sum(jetstreams.map((jetstream) => jetstream.apiErrorsRate)),
      projectedStorage,
    },
    streams,
    consumers,
    connections,
    totals: {
      pubRate: knownPub.length ? knownPub.reduce((total, stream) => total + (stream.pubRate ?? 0), 0) : null,
      processedRate: processedRate(consumers),
      bytesRate: knownBytes.length ? knownBytes.reduce((total, stream) => total + (stream.bytesRate ?? 0), 0) : null,
      backlog: consumers.reduce((total, consumer) => total + consumer.backlog, 0),
      messages: streams.reduce((total, stream) => total + stream.messages, 0),
      bytes: streams.reduce((total, stream) => total + stream.bytes, 0),
    },
  };

  return {
    kind: 'cluster',
    at: nats.at,
    memberKind: 'nats',
    members: memberRows,
    health: {
      size,
      up: membersUp(memberRows),
      quorum,
      hasQuorum: natsQuorum,
      down: counted.down + offlineUnmonitored,
      unread: counted.unread,
      leader: metaLeader,
      unmonitored: peers.filter((peer) => !peer.monitored).map((peer) => peer.name),
      versions,
    },
    load: {
      inRate: traffic.clientInMsgsRate,
      outRate: traffic.clientOutMsgsRate,
      internalInRate: allSplit ? sum([traffic.routeInMsgsRate, traffic.linkInMsgsRate]) : null,
      internalOutRate: allSplit ? sum([traffic.routeOutMsgsRate, traffic.linkOutMsgsRate]) : null,
      publishedRate: nats.totals.pubRate,
      processedRate: nats.totals.processedRate,
      entryRate: entryRate(streams, input.entryStreams ?? []),
      unit: 'msgs',
      source: allSplit ? 'measured' : someSplit ? 'partial' : 'unknown',
    },
    nats,
    natsCluster: { name: clusterName, metaLeader, metaSize, peers, streams: streamEntries, consumers: consumerEntries, leaderCounts },
    redis: null,
    clickhouse: null,
  };
}

/** A Redis primary and its replicas: who is primary, whether the replicas follow, and the load clients put on all of them. */
export function mergeRedis(input: { members: MemberReading<RedisDerived>[]; now: number; quorum: number | null }): ClusterDerived {
  const { now } = input;
  const fresh = input.members.filter((member) => member.derived && isFresh(member, now));
  const derived = fresh.map((member) => member.derived as RedisDerived);
  const primaries = fresh.filter((member) => member.derived?.replication.role === 'master').map((member) => member.name);
  const replicas = fresh
    .filter((member) => member.derived?.replication.role === 'slave')
    .map((member) => ({ member: member.name, linkUp: member.derived?.replication.linkStatus === 'up', lagSec: member.derived?.replication.lastIoSec ?? null }));
  const size = input.members.length;
  const quorum = input.quorum ?? defaultQuorum('redis', size);
  const ops = sum(derived.map((item) => item.rates.ops));
  const freshPrimary = fresh.find((member) => member.derived?.replication.role === 'master')?.derived ?? null;
  const freshReplicas = fresh.filter((member) => member.derived?.replication.role === 'slave').map((member) => member.derived as RedisDerived);
  const redisSeen = (member: MemberReading<RedisDerived>): boolean | null => {
    const last = member.derived;
    if (!last) return null;
    if (last.replication.role === 'master' && freshReplicas.length) return freshReplicas.some((replica) => replica.replication.linkStatus === 'up' && (replica.replication.lastIoSec ?? 0) <= PEER_ACTIVE_SEC);
    if (freshPrimary && freshPrimary !== last) {
      const listed = freshPrimary.replication.replicas.find((replica) => replica.address === last.address);
      if (listed) return listed.state === 'online';
    }
    return null;
  };
  const redisRows = input.members.map((member) => withReach(redisMemberRow(member, fresh.includes(member), now), member, fresh.includes(member) ? true : redisSeen(member)));
  const redisCounted = countDown(redisRows);
  return {
    kind: 'cluster',
    at: maxOf(derived.map((item) => item.at)) ?? now,
    memberKind: 'redis',
    members: redisRows,
    health: {
      size,
      up: membersUp(redisRows),
      quorum,
      hasQuorum: size - redisCounted.down >= quorum && (primaries.length > 0 || replicas.some((replica) => replica.linkUp)),
      down: redisCounted.down,
      unread: redisCounted.unread,
      leader: primaries.length === 1 ? primaries[0] : null,
      unmonitored: [],
      versions: [...new Set(derived.map((item) => item.version).filter((version): version is string => Boolean(version)))],
    },
    load: { inRate: ops, outRate: null, internalInRate: null, internalOutRate: null, publishedRate: null, processedRate: null, unit: 'ops', source: fresh.length === input.members.length ? 'measured' : fresh.length ? 'partial' : 'unknown' },
    nats: null,
    natsCluster: null,
    redis: {
      primaries,
      replicas,
      opsRate: ops,
      memoryUsed: maxOf(derived.map((item) => item.memory.used)),
      keys: maxOf(derived.map((item) => item.keyspace.keys)),
    },
    clickhouse: null,
  };
}

function redisMemberRow(member: MemberReading<RedisDerived>, fresh: boolean, now: number): ClusterMember {
  const item = member.derived;
  return {
    id: member.id,
    name: member.name,
    status: member.status,
    fresh,
    ageSec: member.collectedAt ? Math.max(0, (now - member.collectedAt) / 1000) : null,
    error: member.error,
    serverName: item?.address ?? null,
    role: item?.replication.role === 'master' ? 'primary' : item?.replication.role === 'slave' ? 'replica' : item ? 'member' : null,
    version: item?.version ?? null,
    clientInRate: item?.rates.ops ?? null,
    clientOutRate: null,
    internalInRate: null,
    internalOutRate: null,
    connections: item?.clients.connected ?? null,
    cpuShare: item?.rates.cpuPct === null || item?.rates.cpuPct === undefined ? null : item.rates.cpuPct / 100,
    memoryBytes: item?.memory.used ?? null,
    storageUsed: null,
    storageMax: null,
    leads: item?.replication.role === 'master' ? 1 : 0,
    publishedRate: null,
    processedRate: null,
  };
}

/** ClickHouse replicas and shards: the queries and inserts they take together, and how far replication lags. */
export function mergeClickHouse(input: { members: MemberReading<ClickHouseDerived>[]; now: number; quorum: number | null }): ClusterDerived {
  const { now } = input;
  const fresh = input.members.filter((member) => member.derived && isFresh(member, now));
  const derived = fresh.map((member) => member.derived as ClickHouseDerived);
  const size = input.members.length;
  const quorum = input.quorum ?? defaultQuorum('clickhouse', size);
  const queries = sum(derived.map((item) => item.load.queryRate));
  const clickhouseRows = input.members.map((member) => withReach(clickhouseMemberRow(member, fresh.includes(member), now), member, fresh.includes(member) ? true : null));
  const clickhouseCounted = countDown(clickhouseRows);
  return {
    kind: 'cluster',
    at: maxOf(derived.map((item) => item.at)) ?? now,
    memberKind: 'clickhouse',
    members: clickhouseRows,
    health: {
      size,
      up: membersUp(clickhouseRows),
      quorum,
      hasQuorum: size - clickhouseCounted.down >= quorum,
      down: clickhouseCounted.down,
      unread: clickhouseCounted.unread,
      leader: null,
      unmonitored: [],
      versions: [...new Set(derived.map((item) => item.server.version).filter(Boolean))],
    },
    load: { inRate: queries, outRate: sum(derived.map((item) => item.load.insertedRowsRate)), internalInRate: null, internalOutRate: null, publishedRate: null, processedRate: null, unit: 'queries', source: fresh.length === input.members.length ? 'measured' : fresh.length ? 'partial' : 'unknown' },
    nats: null,
    natsCluster: null,
    redis: null,
    clickhouse: {
      queryRate: queries,
      insertedRowsRate: sum(derived.map((item) => item.load.insertedRowsRate)),
      maxReplicaDelaySec: maxOf(derived.map((item) => item.replication.maxDelaySec)),
      readonlyReplicas: derived.reduce((total, item) => total + item.replication.readonly, 0),
      keeperDown: fresh.filter((member) => member.derived?.replication.keeperSession === false).map((member) => member.name),
      bytes: maxOf(derived.map((item) => item.storage.bytes)),
    },
  };
}

function clickhouseMemberRow(member: MemberReading<ClickHouseDerived>, fresh: boolean, now: number): ClusterMember {
  const item = member.derived;
  const disk = item?.disks.find((entry) => entry.name === 'default') ?? item?.disks[0];
  return {
    id: member.id,
    name: member.name,
    status: member.status,
    fresh,
    ageSec: member.collectedAt ? Math.max(0, (now - member.collectedAt) / 1000) : null,
    error: member.error,
    serverName: item?.server.hostName ?? null,
    role: item ? 'member' : null,
    version: item?.server.version ?? null,
    clientInRate: item?.load.queryRate ?? null,
    clientOutRate: item?.load.insertedRowsRate ?? null,
    internalInRate: null,
    internalOutRate: null,
    connections: item?.connections.total ?? null,
    cpuShare: item?.cpu.share ?? null,
    memoryBytes: item?.memory.tracked ?? null,
    storageUsed: disk ? disk.total - disk.free : null,
    storageMax: disk?.total ?? null,
    leads: 0,
    publishedRate: null,
    processedRate: null,
  };
}

/** The cluster's status from its members: down without quorum, degraded while a member is out or a NATS view comes from followers. */
export function clusterStatus(cluster: ClusterDerived): MemberStatus {
  if (cluster.health.up === 0 || !cluster.health.hasQuorum) return 'DOWN';
  const degraded =
    cluster.health.up < cluster.health.size ||
    cluster.members.some((member) => member.status === 'DEGRADED') ||
    (cluster.natsCluster?.streams.some((entry) => !entry.fromLeader && entry.replicas > 1) ?? false) ||
    (cluster.memberKind === 'redis' && (cluster.redis?.primaries.length ?? 0) !== 1);
  return degraded ? 'DEGRADED' : 'UP';
}
