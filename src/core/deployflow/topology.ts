import type { FlowStep } from './model';
import { reachable } from './preflight';
import type { StepStatus } from './run';

export const CARD_W = 220;
export const CARD_H = 96;
export const PAD = 40;
const COL_GAP = 110;
const ROW_GAP = 34;

export interface TopologyCatalog {
  links: { id: string; resourceId: string }[];
  scenarios: { id: string; resourceId: string | null }[];
  resources: { id: string; name: string; kind: string }[];
  uses: { from: string; to: string }[];
  layout?: Record<string, { x: number; y: number }>;
}

const PRIORITY: StepStatus[] = ['failure', 'running', 'waiting', 'pending', 'success', 'cancelled', 'skipped'];

export interface TopologyNode {
  id: string;
  name: string;
  kind: string;
  steps: { id: string; name: string; kind: FlowStep['kind']; status: StepStatus | null }[];
  status: StepStatus | null;
  x: number;
  y: number;
}

function resourceOf(step: FlowStep, catalog: TopologyCatalog): string | null {
  if (step.kind === 'deploy') return catalog.links.find((link) => link.id === step.linkId)?.resourceId ?? null;
  if (step.kind === 'gate') return step.resourceId;
  if (step.kind === 'test') return catalog.scenarios.find((scenario) => scenario.id === step.scenarioId)?.resourceId ?? null;
  return null;
}

export function releaseTopology(steps: readonly FlowStep[], catalog: TopologyCatalog, status: (step: FlowStep) => StepStatus | null): { nodes: TopologyNode[]; edges: { from: string; to: string }[]; loose: FlowStep[] } {
  const groups = new Map<string, FlowStep[]>();
  const loose: FlowStep[] = [];
  for (const step of steps) {
    const resource = resourceOf(step, catalog);
    if (!resource) {
      loose.push(step);
      continue;
    }
    groups.set(resource, [...(groups.get(resource) ?? []), step]);
  }
  const ids = [...groups.keys()];
  const uses = catalog.uses;
  const layout = catalog.layout ?? {};
  const custom = ids.length > 0 && ids.every((id) => layout[id]);
  const column = new Map<string, number>();
  const columnOf = (id: string, seen: Set<string>): number => {
    if (column.has(id)) return column.get(id) as number;
    if (seen.has(id)) return 0;
    seen.add(id);
    const deps = ids.filter((other) => other !== id && reachable(uses, id, other) && !reachable(uses, other, id));
    const value = deps.length ? 1 + Math.max(...deps.map((dep) => columnOf(dep, seen))) : 0;
    column.set(id, value);
    return value;
  };
  for (const id of ids) columnOf(id, new Set());
  const nameOf = (id: string) => catalog.resources.find((resource) => resource.id === id)?.name ?? id;
  const rows = new Map<number, string[]>();
  for (const id of [...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) rows.set(column.get(id) ?? 0, [...(rows.get(column.get(id) ?? 0) ?? []), id]);
  let minX = Infinity;
  let minY = Infinity;
  if (custom) {
    for (const id of ids) {
      minX = Math.min(minX, layout[id].x);
      minY = Math.min(minY, layout[id].y);
    }
  }
  const nodes = ids.map((id) => {
    const members = groups.get(id) as FlowStep[];
    const states = members.map((step) => status(step));
    const known = states.filter((value): value is StepStatus => value !== null);
    const aggregate = known.length ? PRIORITY.find((candidate) => known.includes(candidate)) ?? null : null;
    const col = column.get(id) ?? 0;
    const row = (rows.get(col) ?? []).indexOf(id);
    const position = custom ? { x: PAD + (layout[id].x - minX) * 1.1, y: PAD + (layout[id].y - minY) * 0.9 } : { x: PAD + col * (CARD_W + COL_GAP), y: PAD + row * (CARD_H + ROW_GAP) };
    return { id, name: nameOf(id), kind: catalog.resources.find((resource) => resource.id === id)?.kind ?? '', steps: members.map((step, index) => ({ id: step.id, name: step.name, kind: step.kind, status: states[index] })), status: aggregate, ...position };
  });
  const present = new Set(ids);
  const edges = uses.filter((edge) => present.has(edge.from) && present.has(edge.to) && edge.from !== edge.to);
  return { nodes, edges, loose };
}
