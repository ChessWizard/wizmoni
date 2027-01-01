import type { ChartSpec } from '../charts/spec';
import { chartRange, lineSegments, niceScale, pieParts } from '../charts/spec';
import type { Drawing, Shape, Step } from './shapes';
import { PAPER, SERIES, ellipse, polygon, textSpan } from './shapes';

export interface ChartLook {
  width?: number;
  height?: number;
  locale?: string;
  rest?: string;
  titled?: boolean;
}

const TICK = 10.5;

function digits(values: readonly number[]): number {
  return Math.min(4, Math.max(0, ...values.map((value) => /\.(\d+)$/.exec(String(Number(value.toPrecision(12))))?.[1].length ?? 0)));
}

export function numberText(value: number, locale: string, places: number, unit = ''): string {
  const text = value.toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: places });
  if (unit === '%') return locale.startsWith('tr') ? `%${text}` : `${text}%`;
  return unit ? `${text} ${unit}` : text;
}

function clip(text: string, room: number, size: number): string {
  if (textSpan(text, size) <= room) return text;
  const count = Math.max(1, Math.floor(room / (size * 0.54)) - 1);
  return `${[...text].slice(0, count).join('')}…`;
}

function column(x: number, w: number, from: number, to: number): Step[] {
  const r = Math.min(4, w / 2, Math.abs(to - from));
  const side = to < from ? 1 : -1;
  const k = r * 0.4477;
  return [
    ['M', x, from],
    ['L', x, to + side * r],
    ['C', x, to + side * k, x + k, to, x + r, to],
    ['L', x + w - r, to],
    ['C', x + w - k, to, x + w, to + side * k, x + w, to + side * r],
    ['L', x + w, from],
    ['Z'],
  ];
}

function legend(names: readonly string[], left: number, top: number, width: number): { shapes: Shape[]; height: number } {
  const shapes: Shape[] = [];
  let x = left;
  let y = top;
  names.forEach((name, index) => {
    const label = clip(name, 220, 11);
    const span = 14 + textSpan(label, 11) + 16;
    if (x + span > left + width && x > left) {
      x = left;
      y += 18;
    }
    shapes.push({ kind: 'rect', x, y: y - 8, w: 9, h: 9, r: 2, fill: SERIES[index % SERIES.length] });
    shapes.push({ kind: 'text', x: x + 14, y, text: label, size: 11, color: PAPER.body });
    x += span;
  });
  return { shapes, height: y - top + 18 };
}

function plot(spec: ChartSpec, look: Required<ChartLook>, top: number): Drawing {
  const range = chartRange(spec);
  const scale = niceScale(range.low, range.high);
  const places = digits(scale.ticks);
  const large = Math.max(Math.abs(scale.max), Math.abs(scale.min)) >= 10_000;
  const tick = (value: number) => (large ? value.toLocaleString(look.locale, { notation: 'compact', maximumFractionDigits: 1 }) : numberText(value, look.locale, places));
  const labels = scale.ticks.map(tick);
  const left = Math.max(30, Math.max(...labels.map((label) => textSpan(label, TICK))) + 14);
  const right = look.width - 14;
  const inner = right - left;
  const bottom = look.height - 26 - (spec.series.length > 1 ? 20 : 0);
  const span = scale.max - scale.min || 1;
  const y = (value: number) => bottom - ((value - scale.min) / span) * (bottom - top);
  const count = spec.labels.length;
  const slot = inner / count;
  const x = (index: number) => left + slot * (index + 0.5);
  const shapes: Shape[] = [];
  scale.ticks.forEach((value, index) => {
    shapes.push({ kind: 'path', steps: [['M', left, y(value)], ['L', right, y(value)]], stroke: value === 0 ? PAPER.strong : PAPER.line, weight: value === 0 ? 1 : 0.7 });
    shapes.push({ kind: 'text', x: left - 7, y: y(value) + 3.5, text: labels[index], size: TICK, color: PAPER.faint, anchor: 'end' });
  });
  const every = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(inner / 76))));
  spec.labels.forEach((label, index) => {
    if (index % every === 0) shapes.push({ kind: 'text', x: x(index), y: bottom + 17, text: clip(label, slot * every - 6, TICK), size: TICK, color: PAPER.faint, anchor: 'middle' });
  });
  if (spec.type === 'bar') {
    const groups = spec.stacked ? 1 : spec.series.length;
    const w = Math.max(1, Math.min(34, (slot * 0.74 - (groups - 1) * 2) / groups));
    const exact = digits(spec.series.flatMap((item) => item.values.filter((value): value is number => value !== null)));
    const caps = groups === 1 && !spec.stacked && count <= 14 && slot > 34;
    spec.labels.forEach((_, index) => {
      let up = 0;
      let down = 0;
      spec.series.forEach((item, series) => {
        const value = item.values[index];
        if (value === null || value === 0) return;
        const base = spec.stacked ? (value > 0 ? up : down) : 0;
        if (value > 0) up += value;
        else down += value;
        const start = x(index) - (groups * w + (groups - 1) * 2) / 2 + (spec.stacked ? 0 : series * (w + 2));
        const from = y(base);
        const to = y(base + value);
        const lift = spec.stacked && base !== 0 ? (to < from ? -1.5 : 1.5) : 0;
        if (Math.abs(to - from) > Math.abs(lift)) shapes.push({ kind: 'path', steps: column(start, w, from + lift, to), fill: SERIES[series % SERIES.length] });
        if (caps) shapes.push({ kind: 'text', x: x(index), y: to + (value < 0 ? 13 : -5), text: numberText(value, look.locale, exact), size: 10, color: PAPER.body, anchor: 'middle' });
      });
    });
  } else {
    spec.series.forEach((item, series) => {
      const color = SERIES[series % SERIES.length];
      for (const points of lineSegments(item.values, (index, value) => [x(index), y(value)])) {
        const steps = polygon(points, false);
        const last = points[points.length - 1];
        if (spec.type === 'area' && points.length > 1) shapes.push({ kind: 'path', steps: [...steps, ['L', last[0], y(Math.max(scale.min, 0))], ['L', points[0][0], y(Math.max(scale.min, 0))], ['Z']], fill: tint(color) });
        if (points.length > 1) shapes.push({ kind: 'path', steps, stroke: color, weight: 2 });
        if (points.length === 1 || count <= 12) for (const [px, py] of points) shapes.push({ kind: 'path', steps: ellipse(px, py, 3.2, 3.2), fill: color, stroke: PAPER.back, weight: 1.2 });
      }
    });
  }
  if (spec.series.length > 1) shapes.push(...legend(spec.series.map((item) => item.name), left, look.height - 10, inner).shapes);
  return { title: spec.title, width: look.width, height: look.height, shapes };
}

export function tint(color: string, share = 0.16): string {
  const parts = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  return `#${parts.map((part) => Math.round(255 - (255 - part) * share).toString(16).padStart(2, '0')).join('')}`;
}

function parts(spec: ChartSpec, look: Required<ChartLook>, top: number): Drawing {
  const list = pieParts(spec);
  const shapes: Shape[] = [];
  const left = 14;
  const width = look.width - 28;
  const places = digits(list.map((part) => part.value));
  const color = (index: number, rest: boolean) => (rest ? PAPER.strong : SERIES[index % SERIES.length]);
  let x = left;
  list.forEach((part, index) => {
    const w = width * part.share;
    shapes.push({ kind: 'rect', x, y: top, w: Math.max(0.5, w - 2), h: 24, r: 3, fill: color(index, part.rest) });
    x += w;
  });
  let y = top + 50;
  list.forEach((part, index) => {
    const share = numberText(part.share * 100, look.locale, 1, '%');
    shapes.push({ kind: 'rect', x: left, y: y - 9, w: 10, h: 10, r: 2, fill: color(index, part.rest) });
    shapes.push({ kind: 'text', x: left + 18, y, text: clip(part.rest ? look.rest : part.label, width - 220, 12), size: 12, color: PAPER.ink });
    shapes.push({ kind: 'text', x: left + width - 70, y, text: numberText(part.value, look.locale, places, spec.unit), size: 12, color: PAPER.ink, anchor: 'end', bold: true });
    shapes.push({ kind: 'text', x: left + width, y, text: share, size: 12, color: PAPER.faint, anchor: 'end' });
    y += 22;
  });
  return { title: spec.title, width: look.width, height: y, shapes };
}

export function chartDrawing(spec: ChartSpec, options: ChartLook = {}): Drawing {
  const look: Required<ChartLook> = { width: options.width ?? 640, height: options.height ?? 300, locale: options.locale ?? 'en-US', rest: options.rest ?? 'Other', titled: options.titled ?? true };
  const unit = spec.unit && spec.type !== 'pie' && !spec.title.toLowerCase().includes(spec.unit.toLowerCase()) ? ` (${spec.unit})` : '';
  const title = look.titled && (spec.title || unit) ? `${spec.title}${unit}`.trim() : '';
  const top = title ? 40 : 16;
  const drawing = spec.type === 'pie' ? parts(spec, look, top) : plot(spec, look, top);
  if (title) drawing.shapes.unshift({ kind: 'text', x: 14, y: 21, text: clip(title, look.width - 28, 14), size: 14, color: PAPER.ink, bold: true });
  return drawing;
}
