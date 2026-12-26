export interface GraphResource {
  id: string;
  clusterId: string | null;
  stackId?: string | null;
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
    if (resource.stackId) edges.push({ from: resource.stackId, to: resource.id });
  }
  return edges;
}

function walk(start: string, next: Map<string, Set<string>>, hops: number, seen: Set<string>): void {
  let frontier = [start];
  const visited = new Set([start]);
  for (let depth = 0; depth < hops && frontier.length; depth += 1) {
    const step: string[] = [];
    for (const id of frontier) {
      for (const neighbour of next.get(id) ?? []) {
        if (visited.has(neighbour)) continue;
        visited.add(neighbour);
        seen.add(neighbour);
        step.push(neighbour);
      }
    }
    frontier = step;
  }
}

export function neighborhood(start: string, graph: ProjectGraph, hops: number): Set<string> {
  const down = new Map<string, Set<string>>();
  const up = new Map<string, Set<string>>();
  const link = (map: Map<string, Set<string>>, a: string, b: string) => {
    if (!map.has(a)) map.set(a, new Set());
    map.get(a)?.add(b);
  };
  for (const edge of dependencyEdges(graph)) {
    link(down, edge.from, edge.to);
    link(up, edge.to, edge.from);
  }
  const seen = new Set([start]);
  if (hops <= 0) return seen;
  walk(start, down, hops, seen);
  walk(start, up, hops, seen);
  const cluster = graph.resources.find((resource) => resource.id === start)?.clusterId;
  if (cluster) for (const resource of graph.resources) if (resource.clusterId === cluster) seen.add(resource.id);
  const stack = graph.resources.find((resource) => resource.id === start)?.stackId;
  if (stack) for (const resource of graph.resources) if (resource.stackId === stack) seen.add(resource.id);
  return seen;
}

export type FindingKind = 'live' | 'forecast';

export function findingKind(ruleKey: string): FindingKind {
  return ruleKey === 'forecast.limit' || ruleKey.endsWith('.forecast') ? 'forecast' : 'live';
}

export interface CandidateIncident {
  id: string;
  resourceIds: string[];
  groupKeys: string[];
  lastActivityAt: number;
  kinds?: FindingKind[];
}

export function pickIncident(input: { resourceId: string | null; groupKey: string | null; related: Set<string>; candidates: CandidateIncident[]; now: number; windowMs: number; kind?: FindingKind }): string | null {
  const fits = input.candidates.filter((candidate) => {
    if (input.groupKey && candidate.groupKeys.includes(input.groupKey)) return true;
    if (input.now - candidate.lastActivityAt > input.windowMs) return false;
    if (input.kind && candidate.kinds?.length && !candidate.kinds.includes(input.kind)) return false;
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

export const CAUSE_SLACK_MS = 5 * 60_000;

export function probableRoot(members: string[], graph: ProjectGraph, firstSeen: Record<string, number>): string | null {
  const unique = [...new Set(members)];
  if (!unique.length) return null;
  if (unique.length === 1) return unique[0];
  const inside = new Set(unique);
  const earlyEnough = (edge: GraphEdge) => {
    const cause = firstSeen[edge.to];
    const effect = firstSeen[edge.from];
    return cause === undefined || effect === undefined || cause <= effect + CAUSE_SLACK_MS;
  };
  const edges = dependencyEdges(graph).filter((edge) => inside.has(edge.from) && inside.has(edge.to) && earlyEnough(edge));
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
