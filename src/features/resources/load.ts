import type { ResourceRecord } from '@/services/resources/repo';
import { variantOf } from '@/shared/ui/tech-logos';
import type { MemberCandidate } from './components/resource-form';

/** The resources of a project that a cluster or a product group can take, with the group each is already in. */
export function memberCandidates(resources: ResourceRecord[]): MemberCandidate[] {
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return resources.map((resource) => ({
    id: resource.id,
    name: resource.name,
    kind: resource.kind,
    variant: variantOf(resource.config as unknown as Record<string, unknown>),
    clusterId: resource.clusterId,
    clusterName: resource.clusterId ? (names.get(resource.clusterId) ?? null) : null,
    stackId: resource.stackId,
    stackName: resource.stackId ? (names.get(resource.stackId) ?? null) : null,
  }));
}
