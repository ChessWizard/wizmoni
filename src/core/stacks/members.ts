export interface MemberLink {
  id: string;
  clusterId?: string | null;
  stackId?: string | null;
}

export function withMembers(ids: Iterable<string>, resources: readonly MemberLink[]): Set<string> {
  const out = new Set(ids);
  for (const resource of resources) if (resource.stackId && out.has(resource.stackId)) out.add(resource.id);
  for (const resource of resources) if (resource.clusterId && out.has(resource.clusterId)) out.add(resource.id);
  return out;
}

export function ownersOf(id: string, resources: readonly MemberLink[]): string[] {
  const byId = new Map(resources.map((resource) => [resource.id, resource]));
  const own = byId.get(id);
  if (!own) return [];
  const cluster = own.clusterId ? byId.get(own.clusterId) : undefined;
  return [own.clusterId, own.stackId, cluster?.stackId].filter((item): item is string => Boolean(item));
}
