import type { Exit, FlowDefinition, FlowStep } from './model';
import { exitsOf, isJump, stepById } from './model';

export const NODE_W = 236;
export const NODE_HEAD = 58;
export const EXIT_H = 24;
export const NODE_FOOT = 10;
export const COLUMN_GAP = 92;
export const ROW_GAP = 34;
export const GRID = 8;
const MAX_SHIFT = 2;

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FlowEdge {
  key: string;
  from: string;
  exit: Exit;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  back: boolean;
}

export function nodeHeight(step: FlowStep): number {
  return NODE_HEAD + exitsOf(step).length * EXIT_H + NODE_FOOT;
}

function links(definition: FlowDefinition, step: FlowStep): string[] {
  return exitsOf(step)
    .map((exit) => exit.to)
    .filter((to) => to && !isJump(to) && stepById(definition, to));
}

export function flowOrder(definition: FlowDefinition): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    const step = stepById(definition, id);
    if (!step) return;
    seen.add(id);
    out.push(id);
    for (const next of links(definition, step)) visit(next);
  };
  if (definition.start) visit(definition.start);
  if (definition.settings.menuTo) visit(definition.settings.menuTo);
  for (const step of definition.steps) visit(step.id);
  return out;
}

function distances(definition: FlowDefinition): Map<string, number> {
  const near = new Map<string, number>();
  const spread = (root: string, from: number) => {
    if (!root || near.has(root) || !stepById(definition, root)) return;
    near.set(root, from);
    const queue = [root];
    for (const id of queue)
      for (const to of links(definition, stepById(definition, id) as FlowStep)) {
        if (near.has(to)) continue;
        near.set(to, (near.get(id) ?? 0) + 1);
        queue.push(to);
      }
  };
  spread(definition.start, 0);
  spread(definition.settings.menuTo, 1);
  for (const step of definition.steps) spread(step.id, 0);
  return near;
}

export function columnsOf(definition: FlowDefinition): Map<string, number> {
  const near = distances(definition);
  const column = new Map(near);
  const state = new Map<string, 'open' | 'done'>();
  const forward = new Map<string, string[]>();
  const order: string[] = [];
  const visit = (id: string) => {
    state.set(id, 'open');
    const next: string[] = [];
    for (const to of links(definition, stepById(definition, id) as FlowStep)) {
      if (state.get(to) === 'open') continue;
      next.push(to);
      if (!state.has(to)) visit(to);
    }
    forward.set(id, next);
    state.set(id, 'done');
    order.unshift(id);
  };
  for (const id of flowOrder(definition)) if (!state.has(id)) visit(id);
  for (const id of order)
    for (const to of forward.get(id) ?? []) {
      const after = (column.get(id) ?? 0) + 1;
      if (after > (column.get(to) ?? 0) && after - (near.get(to) ?? 0) <= MAX_SHIFT) column.set(to, after);
    }
  return column;
}

export function autoLayout(definition: FlowDefinition): Map<string, { x: number; y: number }> {
  const columns = columnsOf(definition);
  const order = flowOrder(definition);
  const lanes = new Map<number, string[]>();
  for (const id of order) {
    const at = columns.get(id) ?? 0;
    lanes.set(at, [...(lanes.get(at) ?? []), id]);
  }
  const parents = new Map<string, { id: string; row: number }[]>();
  for (const step of definition.steps)
    exitsOf(step).forEach((exit, row) => {
      if (!exit.to || isJump(exit.to)) return;
      parents.set(exit.to, [...(parents.get(exit.to) ?? []), { id: step.id, row }]);
    });
  const placed = new Map<string, { x: number; y: number }>();
  const heights = new Map(definition.steps.map((step) => [step.id, nodeHeight(step)]));
  for (const at of [...lanes.keys()].sort((a, b) => a - b)) {
    const wanted = (lanes.get(at) as string[]).map((id, index) => {
      const sources = (parents.get(id) ?? []).flatMap((parent) => {
        const spot = placed.get(parent.id);
        return spot && (columns.get(parent.id) ?? 0) < at ? [spot.y + NODE_HEAD + parent.row * EXIT_H + EXIT_H / 2] : [];
      });
      const center = sources.length ? sources.reduce((sum, value) => sum + value, 0) / sources.length : null;
      return { id, index, center };
    });
    wanted.sort((a, b) => (a.center ?? Number.POSITIVE_INFINITY) - (b.center ?? Number.POSITIVE_INFINITY) || a.index - b.index);
    let floor = 0;
    for (const item of wanted) {
      const height = heights.get(item.id) ?? NODE_HEAD;
      const y = Math.max(floor, item.center === null ? floor : item.center - NODE_HEAD / 2);
      placed.set(item.id, { x: at * (NODE_W + COLUMN_GAP), y: Math.round(y / GRID) * GRID });
      floor = y + height + ROW_GAP;
    }
  }
  return placed;
}

export function boxesOf(definition: FlowDefinition): Map<string, NodeBox> {
  const auto = definition.steps.some((step) => step.x === null || step.y === null) ? autoLayout(definition) : null;
  return new Map(
    definition.steps.map((step) => {
      const spot = step.x !== null && step.y !== null ? { x: step.x, y: step.y } : (auto?.get(step.id) ?? { x: 0, y: 0 });
      return [step.id, { id: step.id, ...spot, w: NODE_W, h: nodeHeight(step) }];
    }),
  );
}

export function edgesOf(definition: FlowDefinition, boxes: ReadonlyMap<string, NodeBox>): FlowEdge[] {
  const out: FlowEdge[] = [];
  for (const step of definition.steps) {
    const from = boxes.get(step.id);
    if (!from) continue;
    exitsOf(step).forEach((exit, row) => {
      if (!exit.to || isJump(exit.to)) return;
      const to = boxes.get(exit.to);
      if (!to) return;
      out.push({ key: `${step.id}/${exit.key}`, from: step.id, exit, to: exit.to, x1: from.x + from.w, y1: from.y + NODE_HEAD + row * EXIT_H + EXIT_H / 2, x2: to.x, y2: to.y + NODE_HEAD / 2, back: to.x < from.x + from.w });
    });
  }
  return out;
}

export function edgePath(edge: Pick<FlowEdge, 'x1' | 'y1' | 'x2' | 'y2' | 'back'>): string {
  const { x1, y1, x2, y2 } = edge;
  if (!edge.back) {
    const bend = Math.max(36, (x2 - x1) / 2);
    return `M${x1} ${y1} C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
  }
  const reach = 56;
  const dip = y2 >= y1 ? Math.max(y1, y2) - 70 : Math.min(y1, y2) - 60;
  return `M${x1} ${y1} C${x1 + reach} ${y1} ${x1 + reach} ${dip} ${(x1 + x2) / 2} ${dip} S${x2 - reach} ${y2} ${x2} ${y2}`;
}

export function boundsOf(boxes: Iterable<NodeBox>): { x: number; y: number; w: number; h: number } {
  const list = [...boxes];
  if (!list.length) return { x: 0, y: 0, w: NODE_W, h: NODE_HEAD };
  const x = Math.min(...list.map((box) => box.x));
  const y = Math.min(...list.map((box) => box.y));
  return { x, y, w: Math.max(...list.map((box) => box.x + box.w)) - x, h: Math.max(...list.map((box) => box.y + box.h)) - y };
}

export function placeAll(definition: FlowDefinition): FlowDefinition {
  const spots = autoLayout(definition);
  return { ...definition, steps: definition.steps.map((step) => ({ ...step, ...(spots.get(step.id) ?? { x: 0, y: 0 }) })) };
}

export function nearSpot(definition: FlowDefinition, after: string | null): { x: number; y: number } {
  const boxes = boxesOf(definition);
  const from = after ? boxes.get(after) : undefined;
  if (!from) {
    const bounds = boundsOf(boxes.values());
    return boxes.size ? { x: bounds.x, y: bounds.y + bounds.h + ROW_GAP } : { x: 0, y: 0 };
  }
  const x = from.x + NODE_W + COLUMN_GAP;
  let y = from.y;
  for (let tries = 0; tries < 80; tries += 1) {
    const hit = [...boxes.values()].find((box) => x < box.x + box.w && x + NODE_W > box.x && y < box.y + box.h + ROW_GAP / 2 && y + 120 > box.y);
    if (!hit) break;
    y = hit.y + hit.h + ROW_GAP;
  }
  return { x: Math.round(x / GRID) * GRID, y: Math.round(y / GRID) * GRID };
}

export function pinned(definition: FlowDefinition): FlowDefinition {
  if (!definition.steps.some((step) => step.x === null || step.y === null)) return definition;
  const boxes = boxesOf(definition);
  return { ...definition, steps: definition.steps.map((step) => ({ ...step, x: boxes.get(step.id)?.x ?? 0, y: boxes.get(step.id)?.y ?? 0 })) };
}
