import type { Drawing, Shape, Step } from './shapes';
import { PAPER, ellipse, polygon, roundedBox } from './shapes';

interface Node {
  tag: string;
  attributes: Record<string, string>;
  children: (Node | string)[];
}

type Matrix = readonly [number, number, number, number, number, number];
type Style = Record<string, string>;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const NODES_MAX = 20_000;
const SHAPES_MAX = 8_000;
const INHERITED = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'font-size', 'font-weight', 'text-anchor', 'fill-opacity', 'stroke-opacity', 'color', 'dominant-baseline', 'visibility', 'marker-end', 'marker-start'];

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', red: '#ff0000', maroon: '#800000', yellow: '#ffff00', olive: '#808000', lime: '#00ff00', green: '#008000', aqua: '#00ffff', cyan: '#00ffff', teal: '#008080',
  blue: '#0000ff', navy: '#000080', fuchsia: '#ff00ff', magenta: '#ff00ff', purple: '#800080', orange: '#ffa500', gold: '#ffd700', pink: '#ffc0cb', brown: '#a52a2a', tomato: '#ff6347', coral: '#ff7f50', salmon: '#fa8072', crimson: '#dc143c',
  indigo: '#4b0082', violet: '#ee82ee', orchid: '#da70d6', plum: '#dda0dd', khaki: '#f0e68c', beige: '#f5f5dc', ivory: '#fffff0', lavender: '#e6e6fa', turquoise: '#40e0d0', skyblue: '#87ceeb', steelblue: '#4682b4', royalblue: '#4169e1',
  dodgerblue: '#1e90ff', deepskyblue: '#00bfff', cornflowerblue: '#6495ed', midnightblue: '#191970', slateblue: '#6a5acd', slategray: '#708090', slategrey: '#708090', darkslategray: '#2f4f4f', dimgray: '#696969', dimgrey: '#696969', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', gainsboro: '#dcdcdc', whitesmoke: '#f5f5f5', aliceblue: '#f0f8ff', lightblue: '#add8e6', lightgreen: '#90ee90', lightyellow: '#ffffe0', darkgreen: '#006400', darkred: '#8b0000',
  darkblue: '#00008b', darkorange: '#ff8c00', forestgreen: '#228b22', seagreen: '#2e8b57', mediumseagreen: '#3cb371', limegreen: '#32cd32', firebrick: '#b22222', chocolate: '#d2691e', sienna: '#a0522d', tan: '#d2b48c', wheat: '#f5deb3',
};

const entity = (text: string) =>
  text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi, (_, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[name.toLowerCase()] ?? '';
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

function readXml(source: string): Node | null {
  const root: Node = { tag: '', attributes: {}, children: [] };
  const open: Node[] = [root];
  let count = 0;
  const text = source.replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi, '');
  for (const match of text.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
    const parent = open[open.length - 1];
    if (match[1] !== undefined) parent.children.push(match[1]);
    else if (match[6] !== undefined) parent.children.push(entity(match[6]));
    else if (match[2]) {
      const tag = match[3].replace(/^svg:/, '');
      const at = open.map((node) => node.tag).lastIndexOf(tag);
      if (at > 0) open.length = at;
    } else {
      if ((count += 1) > NODES_MAX) return null;
      const attributes: Record<string, string> = {};
      for (const pair of match[4].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attributes[pair[1]] = entity(pair[2] ?? pair[3] ?? '');
      const node: Node = { tag: match[3].replace(/^svg:/, ''), attributes, children: [] };
      parent.children.push(node);
      if (!match[5]) open.push(node);
    }
  }
  return root;
}

const nodesOf = (node: Node): Node[] => node.children.filter((child): child is Node => typeof child !== 'string');
const textOf = (node: Node): string => node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

function multiply(a: Matrix, b: Matrix): Matrix {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

const numbers = (text: string) => (text.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? []).map(Number);

function transformOf(text: string | undefined): Matrix {
  let matrix = IDENTITY;
  for (const match of (text ?? '').matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)) {
    const [a = 0, b, c, d, e, f] = numbers(match[2]);
    const turn = (a * Math.PI) / 180;
    if (match[1] === 'matrix' && f !== undefined) matrix = multiply(matrix, [a, b, c, d, e, f]);
    else if (match[1] === 'translate') matrix = multiply(matrix, [1, 0, 0, 1, a, b ?? 0]);
    else if (match[1] === 'scale') matrix = multiply(matrix, [a, 0, 0, b ?? a, 0, 0]);
    else if (match[1] === 'rotate') matrix = multiply(multiply(multiply(matrix, [1, 0, 0, 1, b ?? 0, c ?? 0]), [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0]), [1, 0, 0, 1, -(b ?? 0), -(c ?? 0)]);
    else if (match[1] === 'skewX') matrix = multiply(matrix, [1, 0, Math.tan(turn), 1, 0, 0]);
    else if (match[1] === 'skewY') matrix = multiply(matrix, [1, Math.tan(turn), 0, 1, 0, 0]);
  }
  return matrix;
}

const at = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;

function moved(steps: readonly Step[], m: Matrix): Step[] {
  return steps.map((step): Step => {
    if (step[0] === 'Z') return step;
    if (step[0] === 'C') return ['C', ...at(m, step[1], step[2]), ...at(m, step[3], step[4]), ...at(m, step[5], step[6])] as unknown as Step;
    return [step[0], ...at(m, step[1], step[2])] as unknown as Step;
  });
}

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map((part) => Math.max(0, Math.min(255, Math.round(part))).toString(16).padStart(2, '0')).join('')}`;
}

function colourOf(text: string): { color: string; alpha: number } | null {
  const value = text.trim().toLowerCase();
  if (!value || value === 'none' || value === 'transparent') return null;
  if (NAMED[value]) return { color: NAMED[value], alpha: 1 };
  if (/^#[0-9a-f]{3,8}$/.test(value)) {
    const full = value.length <= 5 ? [...value.slice(1)].map((char) => char + char).join('') : value.slice(1);
    return { color: `#${full.slice(0, 6).padEnd(6, '0')}`, alpha: full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1 };
  }
  const parts = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(value);
  if (!parts) return value === 'currentcolor' ? { color: PAPER.ink, alpha: 1 } : { color: PAPER.body, alpha: 1 };
  const list = parts[2].split(/[\s,/]+/).filter(Boolean);
  const share = (item: string | undefined, whole: number) => (item?.endsWith('%') ? (parseFloat(item) / 100) * whole : parseFloat(item ?? '0'));
  const alpha = list[3] === undefined ? 1 : share(list[3], 1);
  if (parts[1] === 'rgb') return { color: hex(share(list[0], 255), share(list[1], 255), share(list[2], 255)), alpha };
  const hue = ((parseFloat(list[0]) % 360) + 360) % 360;
  const saturation = parseFloat(list[1]) / 100;
  const light = parseFloat(list[2]) / 100;
  const spread = saturation * Math.min(light, 1 - light);
  const channel = (offset: number) => {
    const k = (offset + hue / 30) % 12;
    return 255 * (light - spread * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return { color: hex(channel(0), channel(8), channel(4)), alpha };
}

const overPaper = (color: string, alpha: number) => (alpha >= 0.995 ? color : hex(...([1, 3, 5].map((from) => 255 - (255 - parseInt(color.slice(from, from + 2), 16)) * alpha) as [number, number, number])));

function arc(from: readonly [number, number], rx: number, ry: number, turn: number, large: boolean, sweep: boolean, to: readonly [number, number]): Step[] {
  if (!rx || !ry) return [['L', to[0], to[1]]];
  const phi = (turn * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  let [a, b] = [Math.abs(rx), Math.abs(ry)];
  const grow = (x1 * x1) / (a * a) + (y1 * y1) / (b * b);
  if (grow > 1) [a, b] = [a * Math.sqrt(grow), b * Math.sqrt(grow)];
  const square = (a * a * b * b - a * a * y1 * y1 - b * b * x1 * x1) / (a * a * y1 * y1 + b * b * x1 * x1 || 1);
  const factor = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, square));
  const cx1 = (factor * a * y1) / b;
  const cy1 = (-factor * b * x1) / a;
  const cx = cos * cx1 - sin * cy1 + (from[0] + to[0]) / 2;
  const cy = sin * cx1 + cos * cy1 + (from[1] + to[1]) / 2;
  const start = Math.atan2((y1 - cy1) / b, (x1 - cx1) / a);
  let span = Math.atan2((-y1 - cy1) / b, (-x1 - cx1) / a) - start;
  if (sweep && span < 0) span += 2 * Math.PI;
  if (!sweep && span > 0) span -= 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(span) / (Math.PI / 2)));
  const step = span / count;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (angle: number, x: number, y: number): [number, number] => {
    const px = a * (Math.cos(angle) * x - Math.sin(angle) * y);
    const py = b * (Math.sin(angle) * x + Math.cos(angle) * y);
    return [cos * px - sin * py + cx, sin * px + cos * py + cy];
  };
  return Array.from({ length: count }, (_, index): Step => {
    const angle = start + step * index;
    return ['C', ...point(angle, 1, k), ...point(angle + step, 1, -k), ...point(angle + step, 1, 0)] as unknown as Step;
  });
}

export function pathSteps(d: string): Step[] {
  const steps: Step[] = [];
  let [x, y, startX, startY, lastX, lastY] = [0, 0, 0, 0, 0, 0];
  let before = '';
  for (const match of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
    const command = match[1].toUpperCase();
    const relative = match[1] !== command;
    const flagged = command === 'A' ? match[2].replace(/([-+]?[\d.]+(?:e[-+]?\d+)?[\s,]+[-+]?[\d.]+(?:e[-+]?\d+)?[\s,]+[-+]?[\d.]+(?:e[-+]?\d+)?)[\s,]+([01])[\s,]*([01])[\s,]*/gi, '$1 $2 $3 ') : match[2];
    const values = numbers(flagged);
    if (command === 'Z') {
      steps.push(['Z']);
      [x, y] = [startX, startY];
      before = 'Z';
      continue;
    }
    const size = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }[command] ?? 2;
    for (let index = 0; index + size <= values.length; index += size) {
      const v = values.slice(index, index + size);
      const ox = relative ? x : 0;
      const oy = relative ? y : 0;
      if (command === 'M' || command === 'L') {
        [x, y] = [v[0] + ox, v[1] + oy];
        const first = command === 'M' && index === 0;
        steps.push([first ? 'M' : 'L', x, y]);
        if (first) [startX, startY] = [x, y];
      } else if (command === 'H') steps.push(['L', (x = v[0] + ox), y]);
      else if (command === 'V') steps.push(['L', x, (y = v[0] + oy)]);
      else if (command === 'A') {
        const to: [number, number] = [v[5] + ox, v[6] + oy];
        steps.push(...arc([x, y], v[0], v[1], v[2], v[3] === 1, v[4] === 1, to));
        [x, y] = to;
      } else {
        const smooth = command === 'S' ? 'CS' : 'QT';
        const mirrored: [number, number] = smooth.includes(before) && before ? [2 * x - lastX, 2 * y - lastY] : [x, y];
        if (command === 'C' || command === 'S') {
          const c = command === 'C' ? v.map((value, part) => value + (part % 2 ? oy : ox)) : [...mirrored, ...v.map((value, part) => value + (part % 2 ? oy : ox))];
          steps.push(['C', c[0], c[1], c[2], c[3], c[4], c[5]]);
          [lastX, lastY, x, y] = [c[2], c[3], c[4], c[5]];
        } else {
          const q = command === 'Q' ? v.map((value, part) => value + (part % 2 ? oy : ox)) : [...mirrored, v[0] + ox, v[1] + oy];
          steps.push(['C', x + (2 / 3) * (q[0] - x), y + (2 / 3) * (q[1] - y), q[2] + (2 / 3) * (q[0] - q[2]), q[3] + (2 / 3) * (q[1] - q[3]), q[2], q[3]]);
          [lastX, lastY, x, y] = [q[0], q[1], q[2], q[3]];
        }
      }
      before = command;
    }
  }
  return steps;
}

function declarations(text: string): Style {
  const out: Style = {};
  for (const part of text.split(';')) {
    const colon = part.indexOf(':');
    if (colon > 0) out[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).replace(/!important/g, '').trim();
  }
  return out;
}

function length(value: string | undefined, whole: number, fallback = 0): number {
  if (!value) return fallback;
  const amount = parseFloat(value);
  if (!Number.isFinite(amount)) return fallback;
  return value.trim().endsWith('%') ? (amount / 100) * whole : amount;
}

class Reader {
  readonly shapes: Shape[] = [];
  private readonly ids = new Map<string, Node>();
  private readonly rules: { selector: string; style: Style }[] = [];
  private broken = false;

  constructor(
    private readonly root: Node,
    private readonly width: number,
    private readonly height: number,
  ) {
    this.index(root);
  }

  private index(node: Node): void {
    if (node.attributes.id) this.ids.set(node.attributes.id, node);
    if (node.tag === 'style')
      for (const rule of textOf(node).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
        for (const selector of rule[1].split(',')) this.rules.push({ selector: selector.trim(), style: declarations(rule[2]) });
    for (const child of nodesOf(node)) this.index(child);
  }

  private styleOf(node: Node, parent: Style): Style {
    const style: Style = {};
    for (const key of INHERITED) if (parent[key] !== undefined) style[key] = parent[key];
    for (const [key, value] of Object.entries(node.attributes)) style[key.toLowerCase()] = value;
    const names = (node.attributes.class ?? '').split(/\s+/).filter(Boolean);
    for (const rule of this.rules) {
      const last = rule.selector.split(/\s+/).pop() ?? '';
      if (last === node.tag || (last.startsWith('#') && last.slice(1) === node.attributes.id) || names.some((name) => last === `.${name}` || last === `${node.tag}.${name}`)) Object.assign(style, rule.style);
    }
    Object.assign(style, declarations(node.attributes.style ?? ''));
    style.opacity = String(length(style.opacity, 1, 1) * length(parent.opacity, 1, 1));
    return style;
  }

  private colour(value: string | undefined, style: Style, side: 'fill' | 'stroke'): string | undefined {
    const link = /url\(\s*['"]?#([^'")]+)/.exec(value ?? '');
    let found = null as { color: string; alpha: number } | null;
    if (link) {
      const stops = (this.ids.get(link[1]) ? nodesOf(this.ids.get(link[1])!) : []).filter((node) => node.tag === 'stop');
      const stop = stops[Math.floor((stops.length - 1) / 2)];
      const look = stop ? { ...stop.attributes, ...declarations(stop.attributes.style ?? '') } : null;
      found = look ? colourOf(look['stop-color'] ?? '#000') : null;
      if (found && look) found = { color: found.color, alpha: found.alpha * length(look['stop-opacity'], 1, 1) };
    } else found = colourOf(value === 'currentColor' ? (style.color ?? PAPER.ink) : (value ?? (side === 'fill' ? '#000' : 'none')));
    if (!found) return undefined;
    const alpha = found.alpha * length(style.opacity, 1, 1) * length(style[`${side}-opacity`], 1, 1);
    return alpha < 0.02 ? undefined : overPaper(found.color, alpha);
  }

  private path(steps: readonly Step[], matrix: Matrix, style: Style, open = false): void {
    if (!steps.length) return;
    const scale = scaleOf(matrix);
    const fill = open ? undefined : this.colour(style.fill, style, 'fill');
    const stroke = this.colour(style.stroke, style, 'stroke');
    const placed = moved(steps, matrix);
    const dash = style['stroke-dasharray'] && style['stroke-dasharray'] !== 'none' ? numbers(style['stroke-dasharray']).map((part) => part * scale) : [];
    const weight = length(style['stroke-width'], 1, 1) * scale;
    if (fill || (stroke && weight > 0)) this.shapes.push({ kind: 'path', steps: placed, ...(fill ? { fill } : {}), ...(stroke && weight > 0 ? { stroke, weight } : {}), ...(dash.some((part) => part > 0) ? { dash } : {}) });
    if (stroke) {
      const points = placed.flatMap((step): [number, number][] => (step[0] === 'Z' ? [] : step[0] === 'C' ? [[step[3], step[4]], [step[5], step[6]]] : [[step[1], step[2]]]));
      if (points.length > 1 && /url\(/.test(style['marker-end'] ?? '')) this.arrow(points[points.length - 1], points[points.length - 2], weight, this.markerColour(style['marker-end'], stroke));
      if (points.length > 1 && /url\(/.test(style['marker-start'] ?? '')) this.arrow(points[0], points[1], weight, this.markerColour(style['marker-start'], stroke));
    }
  }

  private markerColour(value: string, stroke: string): string {
    const marker = this.ids.get(/#([^'")]+)/.exec(value)?.[1] ?? '');
    const shape = marker ? nodesOf(marker)[0] : undefined;
    return (shape && this.colour(this.styleOf(shape, {}).fill, {}, 'fill')) || stroke;
  }

  private arrow(tip: readonly [number, number], from: readonly [number, number], weight: number, color: string): void {
    const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
    const size = 5 + weight * 2;
    const point = (along: number, across: number): [number, number] => [tip[0] - Math.cos(angle) * along - Math.sin(angle) * across, tip[1] - Math.sin(angle) * along + Math.cos(angle) * across];
    this.shapes.push({ kind: 'path', steps: polygon([point(size, -size * 0.5), [tip[0], tip[1]], point(size, size * 0.5)]), fill: color });
  }

  private words(node: Node, matrix: Matrix, style: Style): void {
    const size = length(style['font-size'], 16, 16) || 16;
    const scale = scaleOf(matrix);
    let x = length(node.attributes.x, this.width);
    let y = length(node.attributes.y, this.height);
    x += length(node.attributes.dx, this.width);
    y += length(node.attributes.dy?.endsWith('em') ? String(parseFloat(node.attributes.dy) * size) : node.attributes.dy, this.height);
    const put = (text: string, look: Style, px: number, py: number) => {
      const own = length(look['font-size'], 16, size) || size;
      const clean = text.replace(/\s+/g, ' ');
      if (!clean.trim()) return;
      const color = this.colour(look.fill, look, 'fill');
      if (!color) return;
      const baseline = /middle|central/.test(look['dominant-baseline'] ?? '') ? own * 0.35 : /hanging|text-before-edge/.test(look['dominant-baseline'] ?? '') ? own * 0.8 : 0;
      const [tx, ty] = at(matrix, px, py + baseline);
      const turn = Math.round((Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI);
      const anchor = look['text-anchor'] === 'middle' ? 'middle' : look['text-anchor'] === 'end' ? 'end' : 'start';
      const weight = look['font-weight'] ?? '';
      this.shapes.push({ kind: 'text', x: tx, y: ty, text: clean.trim(), size: own * scale, color, anchor, ...(/bold/.test(weight) || Number(weight) >= 600 ? { bold: true } : {}), ...(turn ? { turn } : {}) });
    };
    const spans = nodesOf(node).filter((child) => child.tag === 'tspan');
    const placedSpans = spans.some((span) => span.attributes.x !== undefined || span.attributes.y !== undefined || span.attributes.dy !== undefined);
    if (!spans.length || !placedSpans) {
      put(textOf(node), style, x, y);
      return;
    }
    let line = '';
    let look = style;
    let [lineX, lineY] = [x, y];
    const flush = () => {
      put(line, look, lineX, lineY);
      line = '';
    };
    for (const child of node.children) {
      if (typeof child === 'string') {
        line += child;
        continue;
      }
      if (child.tag !== 'tspan') continue;
      const { x: ownX, y: ownY, dy } = child.attributes;
      if (ownX !== undefined || ownY !== undefined || dy !== undefined) {
        flush();
        look = this.styleOf(child, style);
        const own = length(look['font-size'], 16, size) || size;
        lineX = ownX !== undefined ? length(ownX, this.width) : lineX;
        lineY = (ownY !== undefined ? length(ownY, this.height) : lineY) + (dy ? (dy.trim().endsWith('em') ? parseFloat(dy) * own : length(dy, this.height)) : 0);
      }
      line += textOf(child);
    }
    flush();
  }

  draw(node: Node, matrix: Matrix, parent: Style, depth = 0): void {
    if (this.shapes.length > SHAPES_MAX || depth > 40) {
      this.broken = true;
      return;
    }
    if (['defs', 'style', 'title', 'desc', 'metadata', 'marker', 'linearGradient', 'radialGradient', 'clipPath', 'mask', 'pattern', 'symbol', 'filter', 'script'].includes(node.tag)) return;
    if (node.tag === 'foreignObject' || node.tag === 'image') {
      this.broken = true;
      return;
    }
    const style = this.styleOf(node, parent);
    if (style.display === 'none' || style.visibility === 'hidden') return;
    const own = multiply(matrix, transformOf(node.attributes.transform));
    const a = node.attributes;
    const x = (name: string, fallback = 0) => length(a[name], this.width, fallback);
    const y = (name: string, fallback = 0) => length(a[name], this.height, fallback);
    switch (node.tag) {
      case 'rect': {
        const r = Math.max(x('rx', 0), y('ry', 0));
        const [w, h] = [x('width'), y('height')];
        if (w > 0 && h > 0) this.path(r ? roundedBox(x('x'), y('y'), w, h, r) : polygon([[x('x'), y('y')], [x('x') + w, y('y')], [x('x') + w, y('y') + h], [x('x'), y('y') + h]]), own, style);
        break;
      }
      case 'circle':
        if (x('r') > 0) this.path(ellipse(x('cx'), y('cy'), x('r'), x('r')), own, style);
        break;
      case 'ellipse':
        if (x('rx') > 0 && y('ry') > 0) this.path(ellipse(x('cx'), y('cy'), x('rx'), y('ry')), own, style);
        break;
      case 'line':
        this.path([['M', x('x1'), y('y1')], ['L', x('x2'), y('y2')]], own, style, true);
        break;
      case 'polyline':
      case 'polygon': {
        const values = numbers(a.points ?? '');
        const points = Array.from({ length: Math.floor(values.length / 2) }, (_, index): [number, number] => [values[index * 2], values[index * 2 + 1]]);
        if (points.length > 1) this.path(polygon(points, node.tag === 'polygon'), own, style);
        break;
      }
      case 'path':
        this.path(pathSteps(a.d ?? ''), own, style);
        break;
      case 'text':
        this.words(node, own, style);
        break;
      case 'use': {
        const target = this.ids.get((a.href ?? a['xlink:href'] ?? '').replace(/^#/, ''));
        if (!target) break;
        const shifted = multiply(own, [1, 0, 0, 1, x('x'), y('y')]);
        if (target.tag === 'symbol') for (const child of nodesOf(target)) this.draw(child, shifted, style, depth + 1);
        else this.draw(target, shifted, style, depth + 1);
        break;
      }
      default:
        for (const child of nodesOf(node)) this.draw(child, own, style, depth + 1);
    }
  }

  result(): Shape[] | null {
    return this.broken || !this.shapes.length ? null : this.shapes;
  }

  title(): string {
    const found = nodesOf(this.root).find((node) => node.tag === 'title');
    return found ? textOf(found).replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  }
}

/** The common parts of an SVG as shapes a PDF or an Office file can hold; null when it uses something that cannot be drawn faithfully. */
export function svgDrawing(source: string): Drawing | null {
  const svg = nodesOf(readXml(source) ?? { tag: '', attributes: {}, children: [] }).find((node) => node.tag === 'svg');
  if (!svg) return null;
  const box = numbers(svg.attributes.viewBox ?? '');
  const width = box.length === 4 ? box[2] : length(svg.attributes.width, 0);
  const height = box.length === 4 ? box[3] : length(svg.attributes.height, 0);
  if (!(width > 0) || !(height > 0)) return null;
  const reader = new Reader(svg, width, height);
  reader.draw({ ...svg, tag: 'g', attributes: { ...svg.attributes, transform: '' } }, box.length === 4 ? [1, 0, 0, 1, -box[0], -box[1]] : IDENTITY, {});
  const shapes = reader.result();
  return shapes ? { title: reader.title(), width, height, shapes } : null;
}

/** An SVG as a file of its own: with the namespaces it needs, and without anything that could run or load a page. */
export function quietSvg(source: string): string {
  const clean = source
    .replace(/<(script|iframe|object|embed)\b[\s\S]*?(?:<\/\1\s*>|\/>|$)/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(\s(?:xlink:)?href\s*=\s*)(["'])\s*(?:javascript|vbscript|data:text)[^"']*\2/gi, '$1$2#$2');
  const open = /<svg\b[^>]*>/i.exec(clean)?.[0] ?? '';
  const missing = [/\sxmlns\s*=/i.test(open) ? '' : ' xmlns="http://www.w3.org/2000/svg"', /\sxlink:/i.test(clean) && !/\sxmlns:xlink\s*=/i.test(open) ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : ''].join('');
  return missing ? clean.replace(/<svg\b/i, (tag) => `${tag}${missing}`) : clean;
}

export const svgTitle = (source: string): string => /<title[^>]*>([^<]{1,200})<\/title>/i.exec(source)?.[1]?.trim() ?? '';
