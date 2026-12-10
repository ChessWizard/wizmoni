import { CLUSTERABLE_KINDS } from '@/core/resources/kinds';
import type { ResourceRecord } from '@/services/resources/repo';
import type { MemberCandidate } from './components/resource-form';

/** The servers of a project that a cluster can group, with the cluster each is already in. */
export function memberCandidates(resources: ResourceRecord[]): MemberCandidate[] {
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return resources
    .filter((resource) => (CLUSTERABLE_KINDS as readonly string[]).includes(resource.kind))
    .map((resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, clusterId: resource.clusterId, clusterName: resource.clusterId ? (names.get(resource.clusterId) ?? null) : null }));
}
