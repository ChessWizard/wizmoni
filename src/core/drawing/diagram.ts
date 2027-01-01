import type { PlacedNode, PlacedSequence, SequenceMark } from '../diagrams/layout';
import { labelWidth, layoutFlow, layoutSequence } from '../diagrams/layout';
import type { Diagram, Flowchart, Head, Sequence } from '../diagrams/mermaid';
import { chartDrawing } from './chart';
import type { ChartLook } from './chart';
import type { Drawing, Shape, Step } from './shapes';
import { PAPER, ellipse, polygon, roundedBox, stepsOf } from './shapes';

const LINE = 16;

type Point = { x: number; y: number };

function lines(text: readonly string[], x: number, y: number, look: { size?: number; color?: string; bold?: boolean; anchor?: 'start' | 'middle' } = {}): Shape[] {
  return text.map((line, index) => ({ kind: 'text', x, y: y + (index - (text.length - 1) / 2) * LINE + 4.5, text: line, size: look.size ?? 12.5, color: look.color ?? PAPER.ink, anchor: look.anchor ?? 'middle', bold: look.bold }));
}

function nodeShapes(node: PlacedNode): Shape[] {
  const { x, y, w, h, shape } = node;
  const cut = Math.min(16, w / 5);
  const plain = { fill: PAPER.soft, stroke: PAPER.strong, weight: 1.2 };
  const marked = { fill: PAPER.accentSoft, stroke: PAPER.accent, weight: 1.2 };
  const ended = { fill: PAPER.okSoft, stroke: PAPER.ok, weight: 1.2 };
  const stored = { fill: PAPER.infoSoft, stroke: PAPER.info, weight: 1.2 };
  switch (shape) {
    case 'diamond':
      return [{ kind: 'path', steps: polygon([[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]]), ...marked }];
    case 'hexagon':
      return [{ kind: 'path', steps: polygon([[x + cut, y], [x + w - cut, y], [x + w, y + h / 2], [x + w - cut, y + h], [x + cut, y + h], [x, y + h / 2]]), ...marked }];
    case 'slant':
      return [{ kind: 'path', steps: polygon([[x + cut, y], [x + w, y], [x + w - cut, y + h], [x, y + h]]), ...plain }];
    case 'flag':
      return [{ kind: 'path', steps: polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x + cut, y + h / 2]]), ...plain }];
    case 'database': {
      const half = w / 2;
      const bend = 7 * 1.3333;
      const body: Step[] = [
        ['M', x, y + 7],
        ['C', x, y + 7 - bend, x + w, y + 7 - bend, x + w, y + 7],
        ['L', x + w, y + h - 7],
        ['C', x + w, y + h - 7 + bend, x, y + h - 7 + bend, x, y + h - 7],
        ['Z'],
      ];
      return [
        { kind: 'path', steps: body, ...stored },
        { kind: 'path', steps: [['M', x, y + 7], ['C', x, y + 7 + bend, x + half * 2, y + 7 + bend, x + w, y + 7]], stroke: PAPER.info, weight: 1.2 },
      ];
    }
    case 'circle':
      return [{ kind: 'path', steps: ellipse(x + w / 2, y + h / 2, w / 2, w / 2), ...ended }];
    case 'stadium':
      return [{ kind: 'path', steps: roundedBox(x, y, w, h, h / 2), ...ended }];
    case 'subroutine':
      return [
        { kind: 'path', steps: roundedBox(x, y, w, h, 6), ...plain },
        { kind: 'path', steps: [['M', x + 8, y], ['L', x + 8, y + h], ['M', x + w - 8, y], ['L', x + w - 8, y + h]], stroke: PAPER.strong, weight: 1.2 },
      ];
    default:
      return [{ kind: 'path', steps: roundedBox(x, y, w, h, shape === 'round' ? 14 : 6), ...plain }];
  }
}

function pointed(head: Head | 'open', tip: Point, from: Point): Shape[] {
  if (head === 'none') return [];
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  const at = (along: number, across: number): readonly [number, number] => [tip.x - Math.cos(angle) * along - Math.sin(angle) * across, tip.y - Math.sin(angle) * along + Math.cos(angle) * across];
  if (head === 'circle') return [{ kind: 'path', steps: ellipse(...at(4, 0), 4, 4), fill: PAPER.faint }];
  if (head === 'cross') return [{ kind: 'path', steps: [...polygon([at(10, -4.5), at(1, 4.5)], false), ...polygon([at(10, 4.5), at(1, -4.5)], false)], stroke: PAPER.faint, weight: 1.6 }];
  if (head === 'open') return [{ kind: 'path', steps: polygon([at(8, -4.2), at(0, 0), at(8, 4.2)], false), stroke: PAPER.faint, weight: 1.5 }];
  return [{ kind: 'path', steps: polygon([at(8.5, -4.2), at(0, 0), at(8.5, 4.2)]), fill: PAPER.faint }];
}

const pointsOf = (steps: readonly Step[]): Point[] => steps.flatMap((step) => (step[0] === 'Z' ? [] : step[0] === 'C' ? [{ x: step[1], y: step[2] }, { x: step[3], y: step[4] }, { x: step[5], y: step[6] }] : [{ x: step[1], y: step[2] }]));

function neighbour(points: readonly Point[], fromEnd: boolean): Point {
  const list = fromEnd ? [...points].reverse() : points;
  return list.find((point) => Math.hypot(point.x - list[0].x, point.y - list[0].y) > 1) ?? { x: list[0].x - 1, y: list[0].y };
}

function flowDrawing(chart: Flowchart): Drawing {
  const placed = layoutFlow(chart);
  const shapes: Shape[] = [];
  for (const group of placed.groups) {
    shapes.push({ kind: 'path', steps: roundedBox(group.x, group.y, group.w, group.h, 10), fill: '#f7fafc', stroke: PAPER.line, weight: 1, dash: [5, 4] });
    if (group.title) shapes.push({ kind: 'text', x: group.x + 12, y: group.y + 19, text: group.title, size: 11.5, color: PAPER.body, bold: true });
  }
  for (const line of placed.lines) {
    if (line.style === 'none') continue;
    const steps = stepsOf(line.d);
    const points = pointsOf(steps);
    if (points.length < 2) continue;
    shapes.push({ kind: 'path', steps, stroke: PAPER.faint, weight: line.style === 'thick' ? 2.8 : 1.4, ...(line.style === 'dotted' ? { dash: [4, 4] } : {}) });
    shapes.push(...pointed(line.end, points[points.length - 1], neighbour(points, true)), ...pointed(line.start, points[0], neighbour(points, false)));
  }
  for (const node of placed.nodes) shapes.push(...nodeShapes(node), ...lines(node.lines, node.x + node.w / 2, node.y + node.h / 2 + (node.shape === 'database' ? 4 : 0)));
  for (const line of placed.lines) {
    if (!line.label.length) continue;
    const w = labelWidth(line.label);
    shapes.push({ kind: 'rect', x: line.x - w / 2, y: line.y - (line.label.length * LINE) / 2 - 1, w, h: line.label.length * LINE + 2, r: 4, fill: PAPER.back }, ...lines(line.label, line.x, line.y, { size: 11.5, color: PAPER.body }));
  }
  return { title: '', width: placed.width, height: placed.height, shapes };
}

function markShapes(mark: SequenceMark, placed: PlacedSequence, otherwise: string): Shape[] {
  if (mark.kind === 'frame')
    return [
      { kind: 'path', steps: roundedBox(mark.x, mark.y, mark.w, mark.h, 8), stroke: PAPER.strong, weight: 1 },
      { kind: 'text', x: mark.x + 10, y: mark.y + 17, text: [mark.name === 'rect' ? '' : mark.name, mark.text].filter(Boolean).join('  '), size: 11, color: PAPER.accent, bold: true },
    ];
  if (mark.kind === 'branch')
    return [
      { kind: 'path', steps: [['M', mark.x, mark.y], ['L', mark.x + mark.w, mark.y]], stroke: PAPER.strong, weight: 1, dash: [4, 4] },
      { kind: 'text', x: mark.x + 10, y: mark.y + 15, text: mark.text || otherwise, size: 11, color: PAPER.body },
    ];
  if (mark.kind === 'note') return [{ kind: 'path', steps: roundedBox(mark.x, mark.y, mark.w, mark.h, 4), fill: PAPER.warnSoft, stroke: PAPER.warn, weight: 1 }, ...lines(mark.lines, mark.x + mark.w / 2, mark.y + mark.h / 2)];
  const dash = mark.dashed ? { dash: [4, 4] } : {};
  const shapes: Shape[] = [];
  const top = mark.y - 6 - (mark.label.length * LINE) / 2;
  if (mark.self) {
    shapes.push({ kind: 'path', steps: [['M', mark.from, mark.y], ['L', mark.from + 34, mark.y], ['L', mark.from + 34, mark.y + 18], ['L', mark.from + 3, mark.y + 18]], stroke: PAPER.faint, weight: 1.4, ...dash });
    shapes.push(...pointed(mark.head, { x: mark.from + 2, y: mark.y + 18 }, { x: mark.from + 34, y: mark.y + 18 }));
    shapes.push(...lines(mark.label, mark.from + 42, mark.y + 9, { size: 11.5, color: PAPER.body, anchor: 'start' }));
  } else {
    const tip = mark.to + (mark.to > mark.from ? -2 : 2);
    if (mark.label.length) {
      const w = Math.min(placed.width, labelWidth(mark.label));
      const middle = (mark.from + mark.to) / 2;
      shapes.push({ kind: 'rect', x: middle - w / 2, y: top - (mark.label.length * LINE) / 2, w, h: mark.label.length * LINE, r: 4, fill: PAPER.back }, ...lines(mark.label, middle, top, { size: 11.5, color: PAPER.body }));
    }
    shapes.push({ kind: 'path', steps: [['M', mark.from, mark.y], ['L', tip, mark.y]], stroke: PAPER.faint, weight: 1.4, ...dash }, ...pointed(mark.head, { x: tip, y: mark.y }, { x: mark.from, y: mark.y }));
  }
  if (mark.number !== null) shapes.push({ kind: 'path', steps: ellipse(mark.from, mark.y, 8, 8), fill: PAPER.body }, { kind: 'text', x: mark.from, y: mark.y + 3.5, text: String(mark.number), size: 9.5, color: PAPER.back, anchor: 'middle', bold: true });
  return shapes;
}

function sequenceDrawing(sequence: Sequence, otherwise: string): Drawing {
  const placed = layoutSequence(sequence);
  const shapes: Shape[] = placed.marks.filter((mark) => mark.kind === 'frame').flatMap((mark) => markShapes(mark, placed, otherwise));
  for (const column of placed.columns) shapes.push({ kind: 'path', steps: [['M', column.x, placed.head], ['L', column.x, placed.bottom]], stroke: PAPER.line, weight: 1, dash: [4, 4] });
  for (const column of placed.columns) {
    const look = column.actor ? { fill: PAPER.okSoft, stroke: PAPER.ok } : { fill: PAPER.soft, stroke: PAPER.strong };
    shapes.push({ kind: 'path', steps: roundedBox(column.x - column.w / 2, 1, column.w, placed.head - 2, column.actor ? (placed.head - 2) / 2 : 6), ...look, weight: 1.2 }, ...lines(column.lines, column.x, placed.head / 2));
  }
  shapes.push(...placed.marks.filter((mark) => mark.kind !== 'frame').flatMap((mark) => markShapes(mark, placed, otherwise)));
  return { title: sequence.title, width: placed.width, height: placed.height, shapes };
}

export function diagramDrawing(diagram: Diagram, look: ChartLook & { otherwise?: string } = {}): Drawing {
  if (diagram.kind === 'flowchart') return flowDrawing(diagram);
  if (diagram.kind === 'sequence') return sequenceDrawing(diagram, look.otherwise ?? 'else');
  return chartDrawing({ type: 'pie', title: diagram.title, unit: '', stacked: false, labels: diagram.parts.map((part) => part.label), series: [{ name: diagram.title || '1', values: diagram.parts.map((part) => part.value) }] }, look);
}
