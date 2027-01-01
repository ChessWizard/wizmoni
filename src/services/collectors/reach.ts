import type { LocalOutage, ReachContext, ReachOutcome } from '@/core/insights/reach';
import { classifyFailure, localOutage, OUTAGE_WINDOW_MS } from '@/core/insights/reach';
import type { ClusterDerived } from '@/core/clusters/derive';
import { hostCloud, hostOf } from '@/core/hosts/target';
import type { ResourceConfig, ResourceKind } from '@/core/resources/kinds';
import { peekLive } from '@/services/live/cache';

const store = globalThis as typeof globalThis & { __wizmoniReach?: Map<string, ReachOutcome> };
const outcomes: Map<string, ReachOutcome> = store.__wizmoniReach ?? new Map();
store.__wizmoniReach = outcomes;

export function noteReach(resourceId: string, at: number, error: string | null, statusCode: number | null = null): void {
  outcomes.set(resourceId, { resourceId, at, ok: error === null, failure: error === null ? null : classifyFailure(error, statusCode) });
  if (outcomes.size > 500) for (const [key, outcome] of outcomes) if (outcome.at < at - OUTAGE_WINDOW_MS * 5) outcomes.delete(key);
}

export function forgetReach(resourceId?: string): void {
  if (resourceId) outcomes.delete(resourceId);
  else outcomes.clear();
}

export function currentOutage(now: number): LocalOutage | null {
  return localOutage([...outcomes.values()], now);
}

export function peerSeenOf(resourceId: string, clusterId: string | null): boolean | null {
  if (!clusterId) return null;
  const derived = peekLive(clusterId)?.derived as ClusterDerived | null | undefined;
  if (!derived || derived.kind !== 'cluster') return null;
  return derived.members.find((member) => member.id === resourceId)?.seenByPeers ?? null;
}

export function reachContext(resource: { id: string; kind: ResourceKind; config: ResourceConfig; clusterId: string | null }, now: number): ReachContext {
  return { outage: currentOutage(now), peerSeen: peerSeenOf(resource.id, resource.clusterId), throughCloud: resource.kind === 'machine' && hostCloud(hostOf(resource.kind, resource.config)) !== null };
}
