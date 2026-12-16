import type { ClusterDerived } from '../clusters/derive';
import { compareVersions } from '../nats/monitor';
import { CONFIRM_GAP, CONFIRM_STATE } from '../insights/confirm';
import type { RuleDefinition, RuleHit } from './types';
import { sustainedMin } from './types';

function cluster(derived: unknown): ClusterDerived | null {
  return derived && (derived as { kind?: string }).kind === 'cluster' ? (derived as ClusterDerived) : null;
}

function age(seconds: number | null): string | number {
  return seconds === null ? '—' : Math.round(seconds);
}

/** A member is down or has not been read for three of its intervals. */
export const clusterMemberDown: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.member.down',
  appliesTo: 'cluster',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  confirmGroup: 'member',
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current) return [];
    return current.members
      .filter((member) => (member.down ?? !member.fresh) && !member.fresh)
      .map((member) => ({
        subject: `member:${member.name}`,
        severity: current.health.hasQuorum ? ('WARN' as const) : ('CRIT' as const),
        params: {
          member: member.name,
          up: current.health.up,
          size: current.health.size,
          error: member.error ?? '—',
          basis: `msg:rule.cluster.member.down.basis.${member.seenByPeers === false ? 'peers' : 'refused'}`,
        },
        evidence: { member: member.name, status: member.status, ageSec: member.ageSec, error: member.error, reach: member.reach ?? null, seenByPeers: member.seenByPeers ?? null },
      }));
  },
};

export const clusterMemberUnreadable: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.member.unreadable',
  appliesTo: 'cluster',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_GAP,
  confirmGroup: 'member',
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current) return [];
    return current.members
      .filter((member) => !member.fresh && member.down === false)
      .map((member) => {
        const why = member.seenByPeers === true ? 'peers' : member.reach === 'late' ? 'late' : 'unknown';
        return {
          subject: `member:${member.name}`,
          severity: member.seenByPeers === true ? ('INFO' as const) : ('WARN' as const),
          params: { member: member.name, ageSec: age(member.ageSec), error: member.error ?? '—', why: `msg:rule.cluster.member.unreadable.why.${why}` },
          evidence: { member: member.name, status: member.status, ageSec: member.ageSec, error: member.error, reach: member.reach ?? null, seenByPeers: member.seenByPeers ?? null },
        };
      });
  },
};

/** Fewer members up than the cluster needs to work: writes stop, elections cannot finish. */
export const clusterQuorumLost: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.quorum.lost',
  appliesTo: 'cluster',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current || current.health.hasQuorum || current.members.length === 0) return [];
    const down = current.health.down ?? current.health.size - current.health.up;
    return [{ subject: 'quorum', severity: 'CRIT', params: { up: Math.max(0, current.health.size - down), down, quorum: current.health.quorum, size: current.health.size }, evidence: { health: current.health } }];
  },
};

export const clusterUnreadable: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.unreadable',
  appliesTo: 'cluster',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_GAP,
  whenFailed: true,
  evaluate({ error, reach }) {
    if (!error) return [];
    return [{ subject: 'members', severity: reach?.outage ? 'INFO' : 'WARN', params: { error }, evidence: { error, outage: reach?.outage ?? null } }];
  },
};

/** No member leads: a NATS meta group without a leader, or a Redis group without a primary. */
export const clusterLeaderless: RuleDefinition<{ windowFrames: number }> = {
  key: 'cluster.leaderless',
  appliesTo: 'cluster',
  category: 'availability',
  defaults: { windowFrames: 2 },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived, history, params }) {
    const current = cluster(derived);
    if (!current || current.health.up === 0) return [];
    const leaderless =
      (current.memberKind === 'nats' && current.natsCluster !== null && current.nats?.jetstream.enabled === true && !current.natsCluster.metaLeader) ||
      (current.memberKind === 'redis' && (current.redis?.primaries.length ?? 0) === 0);
    if (!leaderless) return [];
    const recent = history.slice(-params.windowFrames);
    if (recent.length < params.windowFrames) return [];
    return [{ subject: 'leader', severity: 'CRIT', params: { up: current.health.up, size: current.health.size }, evidence: { health: current.health } }];
  },
};

/** More than one Redis member says it is the primary: writes go to two places and one set is lost on failover. */
export const clusterSplitBrain: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.split_brain',
  appliesTo: 'cluster',
  category: 'durability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current?.redis || current.redis.primaries.length < 2) return [];
    return [{ subject: 'primaries', severity: 'CRIT', params: { primaries: current.redis.primaries.join(', ') }, evidence: { primaries: current.redis.primaries } }];
  },
};

/** A replicated stream with no leader: it takes no messages and its consumers deliver nothing. */
export const clusterStreamLeaderless: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.stream.leaderless',
  appliesTo: 'cluster',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current?.natsCluster || !current.health.hasQuorum) return [];
    return current.natsCluster.streams
      .filter((entry) => entry.replicas > 1 && !entry.leader)
      .map((entry) => ({ subject: `stream:${entry.key}`, severity: 'CRIT' as const, params: { stream: entry.key, replicas: entry.replicas }, evidence: { entry } }));
  },
};

/** A stream replica that is not current or is offline for several readings: one more failure and the stream may lose its quorum. */
export const clusterReplicaBehind: RuleDefinition<{ windowFrames: number; delayWarnSec: number }> = {
  key: 'cluster.replica.behind',
  appliesTo: 'cluster',
  category: 'durability',
  defaults: { windowFrames: 6, delayWarnSec: 300 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = cluster(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const entry of current.natsCluster?.streams ?? []) {
      if (entry.replicas < 2 || !entry.fromLeader) continue;
      const behind = sustainedMin(history, `stream.${entry.key}.replicas_behind`, params.windowFrames);
      if (behind === null || behind < 1) continue;
      const peers = entry.peers.filter((peer) => !peer.current || peer.offline);
      hits.push({
        subject: `stream:${entry.key}`,
        severity: peers.some((peer) => peer.offline) && behind >= entry.replicas - 1 ? 'CRIT' : 'WARN',
        params: { stream: entry.key, replicas: peers.map((peer) => peer.name).join(', ') || '—', leader: entry.leader ?? '—' },
        evidence: { leader: entry.leader, peers: entry.peers },
      });
    }
    if (current.clickhouse && current.clickhouse.maxReplicaDelaySec !== null) {
      const delay = sustainedMin(history, 'cluster.replica_delay', params.windowFrames);
      if (delay !== null && delay >= params.delayWarnSec) {
        hits.push({ subject: 'replication', severity: 'WARN', params: { stream: '—', replicas: `${Math.round(delay)} s`, leader: '—' }, evidence: { delaySec: delay } });
      }
    }
    return hits;
  },
};

/** The cluster reports servers that are not members in wizmoni, so nobody watches their disk, CPU or restarts. */
export const clusterPeerUnmonitored: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.peer.unmonitored',
  appliesTo: 'cluster',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = cluster(derived);
    if (!current || current.health.unmonitored.length === 0) return [];
    return [{ subject: 'peers', severity: 'INFO', params: { peers: current.health.unmonitored.join(', ') }, evidence: { unmonitored: current.health.unmonitored } }];
  },
};

/** Members run different versions: fine during a rolling upgrade, a risk when it stays. */
export const clusterVersionMixed: RuleDefinition<{ windowFrames: number }> = {
  key: 'cluster.version.mixed',
  appliesTo: 'cluster',
  category: 'configuration',
  defaults: { windowFrames: 30 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = cluster(derived);
    if (!current || current.health.versions.length < 2 || history.length < params.windowFrames) return [];
    const sorted = [...current.health.versions].sort(compareVersions);
    const [lowest, highest] = [sorted[0], sorted[sorted.length - 1]];
    const minor = (version: string) => version.split('.').slice(0, 2).join('.');
    return [{ subject: 'versions', severity: minor(lowest) === minor(highest) ? 'INFO' : 'WARN', params: { versions: sorted.join(', ') }, evidence: { versions: sorted } }];
  },
};

/** One member leads most replicated streams and consumers, so it does most of the work and a restart moves all of it at once. */
export const clusterLeadersUnbalanced: RuleDefinition<{ share: number; minAssets: number }> = {
  key: 'cluster.leaders.unbalanced',
  appliesTo: 'cluster',
  category: 'performance',
  defaults: { share: 70, minAssets: 6 },
  fixes: 2,
  evaluate({ derived, params }) {
    const current = cluster(derived);
    if (!current?.natsCluster || current.health.up < 3) return [];
    const counts = Object.entries(current.natsCluster.leaderCounts);
    const total = counts.reduce((sum, [, value]) => sum + value, 0);
    if (total < params.minAssets) return [];
    const [leader, led] = counts.sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    const share = (led / total) * 100;
    if (share < params.share) return [];
    return [{ subject: 'leaders', severity: 'INFO', params: { member: leader, share: Math.round(share), total }, evidence: { leaderCounts: current.natsCluster.leaderCounts } }];
  },
};

/** One member takes most of the client traffic: clients are not spread over the cluster. */
export const clusterLoadSkewed: RuleDefinition<{ share: number; minRate: number; windowFrames: number }> = {
  key: 'cluster.load.skewed',
  appliesTo: 'cluster',
  category: 'performance',
  defaults: { share: 80, minRate: 50, windowFrames: 10 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = cluster(derived);
    if (!current || current.health.up < 3) return [];
    const total = sustainedMin(history, 'cluster.load_in', params.windowFrames);
    if (total === null || total < params.minRate) return [];
    const busiest = [...current.members].filter((member) => member.clientInRate !== null).sort((a, b) => (b.clientInRate ?? 0) - (a.clientInRate ?? 0))[0];
    if (!busiest) return [];
    const memberMin = sustainedMin(history, `member.${busiest.id}.in`, params.windowFrames);
    if (memberMin === null) return [];
    const share = (memberMin / total) * 100;
    if (share < params.share) return [];
    return [{ subject: 'load', severity: 'INFO', params: { member: busiest.name, share: Math.round(Math.min(100, share)) }, evidence: { members: current.members.map((member) => ({ name: member.name, in: member.clientInRate })) } }];
  },
};

/** Relations still end at single members, so each member counts a replicated stream again. */
export const clusterRelationsOnMembers: RuleDefinition<{ _: boolean }> = {
  key: 'cluster.relations.members',
  appliesTo: 'cluster',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ resource, relations }) {
    const onMembers = (relations ?? []).filter((relation) => relation.to.clusterId === resource.id);
    if (!onMembers.length) return [];
    const members = [...new Set(onMembers.map((relation) => relation.to.name))].sort();
    return [
      {
        subject: 'relations',
        severity: 'WARN',
        params: { count: onMembers.length, members: members.join(', ') },
        evidence: { relations: onMembers.slice(0, 20).map((relation) => ({ kind: relation.kind, from: relation.from.name, to: relation.to.name })) },
      },
    ];
  },
};

export const CLUSTER_RULES = [
  clusterMemberDown,
  clusterMemberUnreadable,
  clusterQuorumLost,
  clusterUnreadable,
  clusterLeaderless,
  clusterSplitBrain,
  clusterStreamLeaderless,
  clusterReplicaBehind,
  clusterPeerUnmonitored,
  clusterVersionMixed,
  clusterLeadersUnbalanced,
  clusterLoadSkewed,
  clusterRelationsOnMembers,
];
