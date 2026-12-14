export interface GraphResource {
  id: string;
  clusterId: string | null;
}

export interface GraphEdge {
  from: string;
  to: string;
}

export interface ProjectGraph {
  resources: GraphResource[];
  edges: GraphEdge[];
}

export function dependencyEdges(graph: ProjectGraph): GraphEdge[] {
  const edges = graph.edges.filter((edge) => edge.from !== edge.to);
  for (const resource of graph.resources) {
    if (resource.clusterId) edges.push({ from: resource.clusterId, to: resource.id });
  }
  return edges;
}

export function neighborhood(start: string, graph: ProjectGraph, hops: number): Set<string> {
  const adjacent = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adjacent.has(a)) adjacent.set(a, new Set());
    adjacent.get(a)?.add(b);
  };
  for (const edge of dependencyEdges(graph)) {
    link(edge.from, edge.to);
    link(edge.to, edge.from);
  }
  const seen = new Set([start]);
  let frontier = [start];
  for (let depth = 0; depth < hops && frontier.length; depth += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighbour of adjacent.get(id) ?? []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return seen;
}

export interface CandidateIncident {
  id: string;
  resourceIds: string[];
  groupKeys: string[];
  lastActivityAt: number;
}

export function pickIncident(input: { resourceId: string | null; groupKey: string | null; related: Set<string>; candidates: CandidateIncident[]; now: number; windowMs: number }): string | null {
  const fits = input.candidates.filter((candidate) => {
    if (input.groupKey && candidate.groupKeys.includes(input.groupKey)) return true;
    if (input.now - candidate.lastActivityAt > input.windowMs) return false;
    if (!input.resourceId) return false;
    return candidate.resourceIds.some((id) => input.related.has(id));
  });
  if (!fits.length) return null;
  const sameKey = input.groupKey ? fits.find((candidate) => candidate.groupKeys.includes(input.groupKey as string)) : undefined;
  if (sameKey) return sameKey.id;
  const direct = input.resourceId ? fits.filter((candidate) => candidate.resourceIds.includes(input.resourceId as string)) : [];
  const pool = direct.length ? direct : fits;
  return [...pool].sort((a, b) => b.lastActivityAt - a.lastActivityAt)[0].id;
}

export function probableRoot(members: string[], graph: ProjectGraph, firstSeen: Record<string, number>): string | null {
  const unique = [...new Set(members)];
  if (!unique.length) return null;
  if (unique.length === 1) return unique[0];
  const inside = new Set(unique);
  const edges = dependencyEdges(graph).filter((edge) => inside.has(edge.from) && inside.has(edge.to));
  const dependsOnMember = new Set(edges.map((edge) => edge.from));
  const dependents = new Map<string, number>();
  const reach = (id: string, seen: Set<string>): number => {
    let count = 0;
    for (const edge of edges) {
      if (edge.to !== id || seen.has(edge.from)) continue;
      seen.add(edge.from);
      count += 1 + reach(edge.from, seen);
    }
    return count;
  };
  for (const id of unique) dependents.set(id, reach(id, new Set([id])));
  const roots = unique.filter((id) => !dependsOnMember.has(id));
  const pool = roots.length ? roots : unique;
  return [...pool].sort((a, b) => {
    const byDependents = (dependents.get(b) ?? 0) - (dependents.get(a) ?? 0);
    if (byDependents) return byDependents;
    return (firstSeen[a] ?? Infinity) - (firstSeen[b] ?? Infinity);
  })[0];
}

export function affectedBy(root: string, graph: ProjectGraph): string[] {
  const edges = dependencyEdges(graph);
  const out: string[] = [];
  const seen = new Set([root]);
  let frontier = [root];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of edges) {
        if (edge.to !== id || seen.has(edge.from)) continue;
        seen.add(edge.from);
        out.push(edge.from);
        next.push(edge.from);
      }
    }
    frontier = next;
  }
  return out;
}
