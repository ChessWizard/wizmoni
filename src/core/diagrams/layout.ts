import type { FlowGroup, FlowLine, FlowNode, Flowchart, Head, LineStyle, Sequence, SequenceItem, Shape } from './mermaid';

const CHAR = 6.9;
const LINE = 16;
const WRAP = 28;
const LAYER_GAP = 46;
const NODE_GAP = 26;
const GROUP_PAD = 14;
const GROUP_TITLE = 20;

const wide = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;

export function textWidth(text: string): number {
  let width = 0;
  for (const char of text) width += wide.test(char) ? CHAR * 1.8 : CHAR;
  return width;
}

export function wrapLabel(text: string, limit = WRAP): string[] {
  return text.split('\n').flatMap((part) => {
    const lines: string[] = [];
    let line = '';
    for (const word of part.trim().split(/\s+/)) {
      if (line && line.length + word.length + 1 > limit) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
      while (line.length > limit * 1.6) {
        lines.push(line.slice(0, limit));
        line = line.slice(limit);
      }
    }
    return [...lines, line];
  });
}

export interface PlacedNode {
  id: string;
  shape: Shape;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedLine {
  d: string;
  label: string[];
  x: number;
  y: number;
  style: LineStyle;
  start: Head;
  end: Head;
}

export interface PlacedFlow {
  width: number;
  height: number;
  nodes: PlacedNode[];
  groups: PlacedGroup[];
  lines: PlacedLine[];
}

function nodeSize(node: FlowNode): { lines: string[]; w: number; h: number } {
  const lines = wrapLabel(node.label);
  const w = Math.max(...lines.map(textWidth));
  const h = lines.length * LINE;
  switch (node.shape) {
    case 'diamond':
      return { lines, w: Math.max(72, w * 1.3 + 44), h: Math.max(56, h * 1.5 + 36) };
    case 'circle': {
      const side = Math.max(48, Math.hypot(w, h) + 18);
      return { lines, w: side, h: side };
    }
    case 'database':
      return { lines, w: Math.max(64, w + 28), h: h + 32 };
    case 'hexagon':
    case 'slant':
    case 'flag':
      return { lines, w: Math.max(64, w + 48), h: h + 20 };
    default:
      return { lines, w: Math.max(56, w + 28), h: h + 20 };
  }
}

interface Cell {
  key: string;
  group: string | null;
  rank: number;
  size: number;
  pos: number;
}

function rankNodes(ids: readonly string[], edges: readonly { from: string; to: string }[]): Map<string, number> {
  const next = new Map(ids.map((id) => [id, [] as string[]]));
  const back = new Set<string>();
  for (const edge of edges) if (edge.from !== edge.to) next.get(edge.from)!.push(edge.to);
  const state = new Map<string, 1 | 2>();
  const order: string[] = [];
  const visit = (root: string) => {
    const stack: { id: string; at: number }[] = [{ id: root, at: 0 }];
    state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const target = next.get(top.id)![top.at++];
      if (target === undefined) {
        state.set(top.id, 2);
        order.push(top.id);
        stack.pop();
      } else if (state.get(target) === 1) back.add(`${top.id}\u0000${target}`);
      else if (!state.has(target)) {
        state.set(target, 1);
        stack.push({ id: target, at: 0 });
      }
    }
  };
  const targets = new Set(edges.filter((edge) => edge.from !== edge.to).map((edge) => edge.to));
  for (const id of ids) if (!targets.has(id) && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);
  const rank = new Map(ids.map((id) => [id, 0]));
  const forward = (from: string, to: string) => (back.has(`${from}\u0000${to}`) ? [to, from] : [from, to]);
  const incoming = new Map(ids.map((id) => [id, [] as string[]]));
  const outgoing = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    const [from, to] = forward(edge.from, edge.to);
    incoming.get(to)!.push(from);
    outgoing.get(from)!.push(to);
  }
  for (const id of order.reverse()) for (const to of outgoing.get(id)!) rank.set(to, Math.max(rank.get(to)!, rank.get(id)! + 1));
  for (let pass = 0; pass < ids.length; pass += 1) {
    let changed = false;
    for (const id of ids)
      for (const to of outgoing.get(id)!)
        if (rank.get(to)! <= rank.get(id)!) {
          rank.set(to, rank.get(id)! + 1);
          changed = true;
        }
    if (!changed) break;
  }
  for (const id of ids) {
    const after = outgoing.get(id)!;
    if (!incoming.get(id)!.length && after.length) rank.set(id, Math.max(0, Math.min(...after.map((to) => rank.get(to)!)) - 1));
  }
  return rank;
}

function settle(row: Cell[], wanted: (cell: Cell) => number, gap: (a: Cell, b: Cell) => number): void {
  if (!row.length) return;
  const goal = row.map(wanted);
  const apart = (index: number) => (row[index - 1].size + row[index].size) / 2 + gap(row[index - 1], row[index]);
  const left = [...goal];
  for (let index = 1; index < row.length; index += 1) left[index] = Math.max(left[index], left[index - 1] + apart(index));
  const right = [...goal];
  for (let index = row.length - 2; index >= 0; index -= 1) right[index] = Math.min(right[index], right[index + 1] - apart(index + 1));
  row.forEach((cell, index) => {
    cell.pos = (left[index] + right[index]) / 2;
  });
  for (let index = 1; index < row.length; index += 1) row[index].pos = Math.max(row[index].pos, row[index - 1].pos + apart(index));
}

export function layoutFlow(chart: Flowchart): PlacedFlow {
  const flat = chart.direction === 'LR' || chart.direction === 'RL';
  const sizes = new Map(chart.nodes.map((node) => [node.id, nodeSize(node)]));
  const across = (id: string) => (flat ? sizes.get(id)!.h : sizes.get(id)!.w);
  const along = (id: string) => (flat ? sizes.get(id)!.w : sizes.get(id)!.h);
  const rank = rankNodes(
    chart.nodes.map((node) => node.id),
    chart.lines,
  );
  const top = (id: string | null): string | null => {
    let current = id;
    for (let guard = 0; current && guard < 20; guard += 1) {
      const parent: string | null = chart.groups.find((group) => group.id === current)?.parent ?? null;
      if (!parent) return current;
      current = parent;
    }
    return current;
  };
  const cells = new Map<string, Cell>();
  const rows: Cell[][] = Array.from({ length: Math.max(...rank.values()) + 1 }, () => []);
  for (const node of chart.nodes) {
    const cell: Cell = { key: node.id, group: node.group, rank: rank.get(node.id)!, size: across(node.id), pos: 0 };
    cells.set(node.id, cell);
    rows[cell.rank].push(cell);
  }
  const above = new Map<string, string[]>();
  const below = new Map<string, string[]>();
  const link = (from: string, to: string) => {
    below.set(from, [...(below.get(from) ?? []), to]);
    above.set(to, [...(above.get(to) ?? []), from]);
  };
  const chains = chart.lines.map((line, index) => {
    const a = rank.get(line.from)!;
    const b = rank.get(line.to)!;
    if (line.from === line.to || a === b) return { line, keys: [line.from, line.to], flipped: false };
    const flipped = a > b;
    const [start, end] = flipped ? [line.to, line.from] : [line.from, line.to];
    const keys = [start];
    const shared = cells.get(start)!.group === cells.get(end)!.group ? cells.get(start)!.group : null;
    for (let step = Math.min(a, b) + 1; step < Math.max(a, b); step += 1) {
      const cell: Cell = { key: `~${index}-${step}`, group: shared, rank: step, size: 8, pos: 0 };
      cells.set(cell.key, cell);
      rows[step].push(cell);
      keys.push(cell.key);
    }
    keys.push(end);
    for (let step = 1; step < keys.length; step += 1) link(keys[step - 1], keys[step]);
    return { line, keys, flipped };
  });
  const gap = (a: Cell, b: Cell) => (a.group === b.group ? NODE_GAP : NODE_GAP + GROUP_PAD * 2);
  const indexOf = new Map<string, number>();
  const number = () => rows.forEach((row) => row.forEach((cell, index) => indexOf.set(cell.key, index)));
  number();
  for (let sweep = 0; sweep < 10; sweep += 1) {
    const down = sweep % 2 === 0;
    const near = down ? above : below;
    const order = down ? rows : [...rows].reverse();
    for (const row of order) {
      const weight = new Map(row.map((cell) => [cell.key, mean((near.get(cell.key) ?? []).map((key) => indexOf.get(key)!)) ?? indexOf.get(cell.key)!]));
      const blocks = new Map<string, number[]>();
      const blockOf = (cell: Cell) => top(cell.group) ?? `·${cell.key}`;
      for (const cell of row) blocks.set(blockOf(cell), [...(blocks.get(blockOf(cell)) ?? []), weight.get(cell.key)!]);
      row.sort((a, b) => (blockOf(a) === blockOf(b) ? (a.group === b.group ? weight.get(a.key)! - weight.get(b.key)! : String(a.group).localeCompare(String(b.group))) : mean(blocks.get(blockOf(a))!)! - mean(blocks.get(blockOf(b))!)! || blockOf(a).localeCompare(blockOf(b))) || indexOf.get(a.key)! - indexOf.get(b.key)!);
      row.forEach((cell, index) => indexOf.set(cell.key, index));
    }
  }
  for (const row of rows) {
    let at = 0;
    row.forEach((cell, index) => {
      if (index) at += (row[index - 1].size + cell.size) / 2 + gap(row[index - 1], cell);
      cell.pos = at;
    });
    const middle = at / 2;
    for (const cell of row) cell.pos -= middle;
  }
  for (let sweep = 0; sweep < 12; sweep += 1) {
    const down = sweep % 2 === 0;
    for (const row of down ? rows : [...rows].reverse()) {
      settle(
        row,
        (cell) => {
          const near = (down ? above : below).get(cell.key) ?? [];
          const other = (down ? below : above).get(cell.key) ?? [];
          const pull = near.length ? near : other;
          return mean(pull.map((key) => cells.get(key)!.pos)) ?? cell.pos;
        },
        gap,
      );
    }
  }
  packBlocks(chart.groups, [...cells.values()], flat);
  const labelled = new Set(chains.filter((chain) => chain.line.label && chain.keys.length > 1).map((chain) => Math.min(rank.get(chain.line.from)!, rank.get(chain.line.to)!) + Math.floor((chain.keys.length - 1) / 2)));
  const widest = new Map<number, number>();
  if (flat) for (const chain of chains) if (chain.line.label) widest.set(Math.min(rank.get(chain.line.from)!, rank.get(chain.line.to)!), Math.max(widest.get(Math.min(rank.get(chain.line.from)!, rank.get(chain.line.to)!)) ?? 0, Math.max(...wrapLabel(chain.line.label, 20).map(textWidth))));
  const starts: number[] = [];
  const depths = rows.map((row) => Math.max(20, ...row.filter((cell) => sizes.has(cell.key)).map((cell) => along(cell.key))));
  let edge = 0;
  rows.forEach((_, index) => {
    starts.push(edge);
    const grouped = rows[index].some((cell) => cell.group) || rows[index + 1]?.some((cell) => cell.group);
    edge += depths[index] + LAYER_GAP + (grouped ? GROUP_TITLE : 0) + (flat ? (widest.get(index) ?? 0) : labelled.has(index) ? LINE : 0);
  });
  const total = starts[starts.length - 1] + depths[depths.length - 1];
  const reversed = chart.direction === 'BT' || chart.direction === 'RL';
  const main = (cell: Cell) => {
    const middle = starts[cell.rank] + depths[cell.rank] / 2;
    return reversed ? total - middle : middle;
  };
  const center = (key: string) => {
    const cell = cells.get(key)!;
    return flat ? { x: main(cell), y: cell.pos } : { x: cell.pos, y: main(cell) };
  };
  const nodes: PlacedNode[] = chart.nodes.map((node) => {
    const size = sizes.get(node.id)!;
    const at = center(node.id);
    return { id: node.id, shape: node.shape, lines: size.lines, x: at.x - size.w / 2, y: at.y - size.h / 2, w: size.w, h: size.h };
  });
  const placed = new Map(nodes.map((node) => [node.id, node]));
  const groups = placeGroups(chart.groups, chart.nodes, placed);
  const ports = portOffsets(chains, cells);
  const lines = chains.map((chain, index) => drawLine(chain, index, { flat, reversed, center, placed, ports }));
  const boxes = [...nodes, ...groups, ...lines.filter((line) => line.label.length).map((line) => ({ x: line.x - labelWidth(line.label) / 2, y: line.y - (line.label.length * LINE) / 2, w: labelWidth(line.label), h: line.label.length * LINE }))];
  const margin = 12;
  const minX = Math.min(...boxes.map((box) => box.x)) - margin;
  const minY = Math.min(...boxes.map((box) => box.y)) - margin;
  const width = Math.max(...boxes.map((box) => box.x + box.w)) + margin - minX;
  const height = Math.max(...boxes.map((box) => box.y + box.h)) + margin - minY;
  const shift = (box: { x: number; y: number }) => ({ x: box.x - minX, y: box.y - minY });
  return {
    width: Math.ceil(width),
    height: Math.ceil(height),
    nodes: nodes.map((node) => ({ ...node, ...shift(node) })),
    groups: groups.map((group) => ({ ...group, ...shift(group) })),
    lines: lines.map((line) => ({ ...line, ...shift(line), d: line.path.map((part) => `${part.op}${part.points.map((point) => `${round(point.x - minX)} ${round(point.y - minY)}`).join(' ')}`).join('') })),
  };
}

interface PackItem {
  cells: Cell[];
  from: number;
  to: number;
  low: number;
  high: number;
}

function packBlocks(groups: readonly FlowGroup[], cells: readonly Cell[], flat: boolean): void {
  const pack = (id: string | null, depth: number): PackItem | null => {
    const own: PackItem[] = cells.filter((cell) => cell.group === id).map((cell) => ({ cells: [cell], from: cell.rank, to: cell.rank, low: cell.pos - cell.size / 2, high: cell.pos + cell.size / 2 }));
    const inner = depth > 20 ? [] : groups.filter((group) => group.parent === id && group.id !== id).map((group) => pack(group.id, depth + 1));
    const items = [...own, ...inner.filter((item): item is PackItem => item !== null)].sort((a, b) => a.low + a.high - b.low - b.high);
    if (!items.length) return null;
    if (inner.length) {
      let moved = 0;
      items.forEach((item, index) => {
        const floor = Math.max(-Infinity, ...items.slice(0, index).flatMap((before) => (before.from <= item.to && item.from <= before.to ? [before.high + NODE_GAP] : [])));
        const shift = Math.max(0, floor - item.low);
        for (const cell of item.cells) cell.pos += shift;
        item.low += shift;
        item.high += shift;
        moved += shift;
      });
      const back = moved / items.length;
      for (const item of items) {
        for (const cell of item.cells) cell.pos -= back;
        item.low -= back;
        item.high -= back;
      }
    }
    const title = groups.find((group) => group.id === id)?.title ?? '';
    const low = Math.min(...items.map((item) => item.low)) - GROUP_PAD - (flat && title ? GROUP_TITLE : 0);
    const high = Math.max(...items.map((item) => item.high)) + GROUP_PAD;
    return { cells: items.flatMap((item) => item.cells), from: Math.min(...items.map((item) => item.from)), to: Math.max(...items.map((item) => item.to)), low, high: flat ? high : Math.max(high, low + textWidth(title) + 24) };
  };
  pack(null, 0);
}

export const labelWidth = (lines: readonly string[]) => Math.max(...lines.map(textWidth)) + 10;
const round = (value: number) => Math.round(value * 10) / 10;
const mean = (values: readonly number[]): number | null => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

function placeGroups(groups: readonly FlowGroup[], nodes: readonly FlowNode[], placed: ReadonlyMap<string, PlacedNode>): PlacedGroup[] {
  const out = new Map<string, PlacedGroup>();
  const boxOf = (id: string, depth = 0): PlacedGroup | null => {
    const known = out.get(id);
    if (known || depth > 20) return known ?? null;
    const inside = [...nodes.filter((node) => node.group === id).map((node) => placed.get(node.id)!), ...groups.filter((group) => group.parent === id).map((group) => boxOf(group.id, depth + 1))].filter((box): box is PlacedNode & PlacedGroup => Boolean(box));
    if (!inside.length) return null;
    const title = groups.find((group) => group.id === id)!.title;
    const x = Math.min(...inside.map((box) => box.x)) - GROUP_PAD;
    const y = Math.min(...inside.map((box) => box.y)) - GROUP_PAD - (title ? GROUP_TITLE : 0);
    const w = Math.max(Math.max(...inside.map((box) => box.x + box.w)) + GROUP_PAD - x, textWidth(title) + 24);
    const box = { id, title, x, y, w, h: Math.max(...inside.map((item) => item.y + item.h)) + GROUP_PAD - y };
    out.set(id, box);
    return box;
  };
  return groups.map((group) => boxOf(group.id)).filter((group): group is PlacedGroup => group !== null);
}

interface Chain {
  line: FlowLine;
  keys: string[];
  flipped: boolean;
}

function portOffsets(chains: readonly Chain[], cells: ReadonlyMap<string, Cell>): Map<string, number> {
  const sides = new Map<string, { chain: number; toward: number }[]>();
  chains.forEach((chain, index) => {
    if (chain.line.from === chain.line.to) return;
    const add = (key: string, side: string, toward: string) => sides.set(`${key}|${side}`, [...(sides.get(`${key}|${side}`) ?? []), { chain: index, toward: cells.get(toward)!.pos }]);
    add(chain.keys[0], 'out', chain.keys[1]);
    add(chain.keys[chain.keys.length - 1], 'in', chain.keys[chain.keys.length - 2]);
  });
  const out = new Map<string, number>();
  for (const [key, list] of sides) {
    const size = cells.get(key.split('|')[0])!.size;
    const step = Math.min(18, (size * 0.7) / Math.max(1, list.length));
    list.sort((a, b) => a.toward - b.toward).forEach((item, index) => out.set(`${item.chain}|${key.split('|')[1]}`, (index - (list.length - 1) / 2) * step));
  }
  return out;
}

type Part = { op: 'M' | 'L' | 'C'; points: { x: number; y: number }[] };

function drawLine(chain: Chain, index: number, at: { flat: boolean; reversed: boolean; center: (key: string) => { x: number; y: number }; placed: ReadonlyMap<string, PlacedNode>; ports: ReadonlyMap<string, number> }): PlacedLine & { path: Part[] } {
  const { line, keys, flipped } = chain;
  const label = line.label ? wrapLabel(line.label, 20) : [];
  const heads = flipped ? { start: line.end, end: line.start } : { start: line.start, end: line.end };
  const base = { d: '', label, style: line.style, ...heads };
  const first = at.placed.get(keys[0])!;
  const last = at.placed.get(keys[keys.length - 1])!;
  if (line.from === line.to) {
    const x = first.x + first.w;
    const y = first.y + first.h / 2;
    return { ...base, x: x + 34, y, path: [{ op: 'M', points: [{ x, y: y - 8 }] }, { op: 'C', points: [{ x: x + 34, y: y - 24 }, { x: x + 34, y: y + 24 }, { x, y: y + 8 }] }] };
  }
  const port = (node: PlacedNode, side: 'out' | 'in', forward: boolean) => {
    const pointed = node.shape === 'diamond' || node.shape === 'circle';
    const offset = pointed ? 0 : (at.ports.get(`${index}|${side}`) ?? 0);
    const far = forward !== at.reversed;
    const middle = { x: node.x + node.w / 2, y: node.y + node.h / 2 };
    return at.flat ? { x: far ? node.x + node.w : node.x, y: middle.y + offset } : { x: middle.x + offset, y: far ? node.y + node.h : node.y };
  };
  const from = at.center(keys[0]);
  const to = at.center(keys[keys.length - 1]);
  if (at.flat ? from.x === to.x : from.y === to.y) {
    const near = at.flat ? to.y > from.y : to.x > from.x;
    const start = at.flat ? { x: from.x, y: near ? first.y + first.h : first.y } : { x: near ? first.x + first.w : first.x, y: from.y };
    const end = at.flat ? { x: to.x, y: near ? last.y : last.y + last.h } : { x: near ? last.x : last.x + last.w, y: to.y };
    return { ...base, x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, path: [{ op: 'M', points: [start] }, { op: 'L', points: [end] }] };
  }
  const points = [port(first, 'out', true), ...keys.slice(1, -1).map(at.center), port(last, 'in', false)];
  const path: Part[] = [{ op: 'M', points: [points[0]] }];
  for (let step = 1; step < points.length; step += 1) {
    const a = points[step - 1];
    const b = points[step];
    const half = at.flat ? (a.x + b.x) / 2 : (a.y + b.y) / 2;
    path.push({ op: 'C', points: at.flat ? [{ x: half, y: a.y }, { x: half, y: b.y }, b] : [{ x: a.x, y: half }, { x: b.x, y: half }, b] });
  }
  const middle = Math.floor((points.length - 1) / 2);
  const a = points[middle];
  const b = points[middle + 1] ?? points[middle];
  return { ...base, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, path };
}

export interface SequenceColumn {
  id: string;
  lines: string[];
  actor: boolean;
  x: number;
  w: number;
}

export type SequenceMark =
  | { kind: 'message'; from: number; to: number; y: number; label: string[]; dashed: boolean; head: 'arrow' | 'open' | 'cross' | 'none'; self: boolean; number: number | null }
  | { kind: 'note'; x: number; y: number; w: number; h: number; lines: string[] }
  | { kind: 'frame'; name: string; text: string; x: number; y: number; w: number; h: number }
  | { kind: 'branch'; text: string; x: number; y: number; w: number };

export interface PlacedSequence {
  width: number;
  height: number;
  head: number;
  bottom: number;
  columns: SequenceColumn[];
  marks: SequenceMark[];
}

export function layoutSequence(sequence: Sequence): PlacedSequence {
  const names = sequence.participants.map((participant) => wrapLabel(participant.name, 20));
  const widths = names.map((lines) => Math.max(84, Math.max(...lines.map(textWidth)) + 24));
  const position = new Map(sequence.participants.map((participant, index) => [participant.id, index]));
  const gaps = widths.slice(1).map((width, index) => (widths[index] + width) / 2 + 24);
  const messages = sequence.items.filter((item): item is Extract<SequenceItem, { kind: 'message' }> => item.kind === 'message');
  for (const item of messages) {
    const [a, b] = [position.get(item.from)!, position.get(item.to)!].sort((x, y) => x - y);
    const need = Math.max(...wrapLabel(item.text, 34).map(textWidth), 0) + 36;
    if (a === b) {
      if (a < gaps.length) gaps[a] = Math.max(gaps[a], need + 24);
      continue;
    }
    const have = gaps.slice(a, b).reduce((sum, gap) => sum + gap, 0);
    if (have < need) for (let index = a; index < b; index += 1) gaps[index] += (need - have) / (b - a);
  }
  const margin = 16;
  const xs = [margin + widths[0] / 2];
  gaps.forEach((gap) => xs.push(xs[xs.length - 1] + gap));
  let right = xs[xs.length - 1] + widths[widths.length - 1] / 2;
  for (const item of messages) if (item.from === item.to) right = Math.max(right, xs[position.get(item.from)!] + 46 + Math.max(...wrapLabel(item.text, 34).map(textWidth), 0));
  const head = Math.max(...names.map((lines) => lines.length)) * LINE + 18;
  let y = head + 18;
  let left = margin;
  const marks: SequenceMark[] = [];
  const frames: { mark: Extract<SequenceMark, { kind: 'frame' }>; depth: number }[] = [];
  let count = 0;
  for (const item of sequence.items) {
    if (item.kind === 'message') {
      const label = item.text ? wrapLabel(item.text, 34) : [];
      const from = xs[position.get(item.from)!];
      const to = xs[position.get(item.to)!];
      y += Math.max(1, label.length) * LINE + 6;
      count += 1;
      marks.push({ kind: 'message', from, to, y, label, dashed: item.dashed, head: item.head, self: item.from === item.to, number: sequence.numbered ? count : null });
      y += item.from === item.to ? 30 : 12;
    } else if (item.kind === 'note') {
      const lines = wrapLabel(item.text, 32);
      const w = Math.max(...lines.map(textWidth)) + 20;
      const ends = item.over.map((id) => xs[position.get(id)!]);
      const span = Math.max(...ends) - Math.min(...ends);
      const full = Math.max(w, span ? span + 40 : 0);
      const middle = (Math.max(...ends) + Math.min(...ends)) / 2;
      const x = item.side === 'over' ? middle - full / 2 : item.side === 'left' ? ends[0] - w - 12 : ends[0] + 12;
      const h = lines.length * LINE + 14;
      marks.push({ kind: 'note', x, y: y + 6, w: item.side === 'over' ? full : w, h, lines });
      left = Math.min(left, x - 8);
      right = Math.max(right, x + (item.side === 'over' ? full : w) + 8);
      y += h + 16;
    } else if (item.kind === 'open') {
      const mark: Extract<SequenceMark, { kind: 'frame' }> = { kind: 'frame', name: item.name, text: item.text, x: 0, y: y + 6, w: 0, h: 0 };
      frames.push({ mark, depth: frames.length });
      marks.push(mark);
      y += 32;
    } else if (item.kind === 'branch') {
      marks.push({ kind: 'branch', text: item.text, x: frames.length, y: y + 8, w: 0 });
      y += 26;
    } else {
      const frame = frames.pop();
      if (frame) {
        y += 8;
        frame.mark.h = y - frame.mark.y;
        frame.mark.x = frame.depth;
        y += 8;
      }
    }
  }
  const inset = 6;
  const deepest = Math.max(0, ...marks.flatMap((mark) => (mark.kind === 'frame' ? [mark.x + 1] : [])));
  const side = deepest * inset;
  const offset = Math.max(0, margin - left) + side;
  const total = right + offset + side + 8;
  for (const mark of marks) {
    if (mark.kind === 'message') {
      mark.from += offset;
      mark.to += offset;
    } else if (mark.kind === 'note') mark.x += offset;
    else {
      const depth = mark.kind === 'frame' ? mark.x : mark.x - 1;
      mark.x = 4 + depth * inset;
      mark.w = total - 8 - depth * inset * 2;
    }
  }
  return {
    width: Math.ceil(total),
    height: Math.ceil(y + 14),
    head,
    bottom: Math.ceil(y),
    columns: sequence.participants.map((participant, index) => ({ id: participant.id, lines: names[index], actor: participant.actor, x: xs[index] + offset, w: widths[index] })),
    marks,
  };
}
