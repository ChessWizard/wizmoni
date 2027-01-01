import type { Font } from './font';
import type { Drawing, Shape, Step } from './shapes';
import { roundedBox, textSpan } from './shapes';

export interface Picture {
  width: number;
  height: number;
  rgb: Uint8Array;
}

export interface PictureFonts {
  regular: Font;
  bold: Font;
}

type Point = readonly [number, number];
type Ring = Point[];

function flat(steps: readonly Step[], scale: number): { ring: Ring; closed: boolean }[] {
  const lines: { ring: Ring; closed: boolean }[] = [];
  let ring: Ring = [];
  const end = (closed: boolean) => {
    if (ring.length) lines.push({ ring, closed });
    ring = [];
  };
  let from: Point = [0, 0];
  let start: Point = [0, 0];
  for (const step of steps) {
    if (step[0] === 'Z') {
      end(true);
      from = start;
      continue;
    }
    if (step[0] === 'M') {
      end(false);
      start = [step[1] * scale, step[2] * scale];
      ring = [start];
      from = start;
      continue;
    }
    if (!ring.length) ring = [from];
    if (step[0] === 'L') {
      from = [step[1] * scale, step[2] * scale];
      ring.push(from);
      continue;
    }
    const [a, b, c, d] = [from, [step[1] * scale, step[2] * scale], [step[3] * scale, step[4] * scale], [step[5] * scale, step[6] * scale]] as const;
    const reach = Math.hypot(b[0] - a[0], b[1] - a[1]) + Math.hypot(c[0] - b[0], c[1] - b[1]) + Math.hypot(d[0] - c[0], d[1] - c[1]);
    const count = Math.min(64, Math.max(2, Math.ceil(Math.sqrt(reach) * 1.4)));
    for (let index = 1; index <= count; index += 1) {
      const t = index / count;
      const u = 1 - t;
      const [p, q, r, s] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      ring.push([p * a[0] + q * b[0] + r * c[0] + s * d[0], p * a[1] + q * b[1] + r * c[1] + s * d[1]]);
    }
    from = d;
  }
  end(false);
  return lines;
}

const area = (ring: Ring) => ring.reduce((sum, point, index) => sum + point[0] * ring[(index + 1) % ring.length][1] - ring[(index + 1) % ring.length][0] * point[1], 0);
const turned = (ring: Ring): Ring => (area(ring) < 0 ? [...ring].reverse() : ring);

function dashed(ring: Ring, dash: readonly number[]): Ring[] {
  if (!dash.length || dash.some((length) => length <= 0)) return [ring];
  const parts: Ring[] = [];
  let index = 0;
  let left = dash[0];
  let part: Ring = [ring[0]];
  for (let at = 1; at < ring.length; at += 1) {
    let [x, y] = ring[at - 1];
    const [tx, ty] = ring[at];
    let rest = Math.hypot(tx - x, ty - y);
    while (rest > left) {
      const share = left / rest;
      x += (tx - x) * share;
      y += (ty - y) * share;
      rest -= left;
      if (index % 2 === 0) parts.push([...part, [x, y]]);
      part = [[x, y]];
      index += 1;
      left = dash[index % dash.length];
      if (parts.length > 4_000) return parts;
    }
    left -= rest;
    part.push([tx, ty]);
  }
  if (index % 2 === 0 && part.length > 1) parts.push(part);
  return parts;
}

function outlined(line: { ring: Ring; closed: boolean }, weight: number, dash: readonly number[] | undefined): Ring[] {
  const half = weight / 2;
  const whole = line.closed && line.ring.length > 1 ? [...line.ring, line.ring[0]] : line.ring;
  const sides = Math.min(28, Math.max(6, Math.ceil(half * 5)));
  const dot = ([x, y]: Point): Ring => Array.from({ length: sides }, (_, index) => [x + Math.cos((index / sides) * Math.PI * 2) * half, y + Math.sin((index / sides) * Math.PI * 2) * half] as const);
  return (dash ? dashed(whole, dash) : [whole]).flatMap((ring) => {
    const rings: Ring[] = [dot(ring[0])];
    for (let index = 1; index < ring.length; index += 1) {
      const [x0, y0] = ring[index - 1];
      const [x1, y1] = ring[index];
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length < 1e-6) continue;
      const [nx, ny] = [((y1 - y0) / length) * half, ((x0 - x1) / length) * half];
      rings.push(turned([[x0 + nx, y0 + ny], [x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x0 - nx, y0 - ny]]));
      const next = ring[index + 1];
      const turn = next ? Math.abs((x1 - x0) * (next[1] - y1) - (y1 - y0) * (next[0] - x1)) / Math.max(1e-9, length * Math.hypot(next[0] - x1, next[1] - y1)) : 1;
      if (turn > 0.3) rings.push(dot(ring[index]));
    }
    return rings;
  });
}

class Sheet {
  readonly rgb: Uint8Array;
  private readonly cover: Float32Array;

  constructor(readonly width: number, readonly height: number, back: readonly number[]) {
    this.rgb = new Uint8Array(width * height * 3);
    for (let at = 0; at < this.rgb.length; at += 3) this.rgb.set(back, at);
    this.cover = new Float32Array((width + 2) * height);
  }

  paint(rings: readonly Ring[], color: readonly number[]): void {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const ring of rings)
      for (const [x, y] of ring) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    const [x0, x1] = [Math.max(0, Math.floor(left)), Math.min(this.width - 1, Math.ceil(right))];
    const [y0, y1] = [Math.max(0, Math.floor(top)), Math.min(this.height - 1, Math.ceil(bottom))];
    if (!(x1 >= x0 && y1 >= y0)) return;
    const row = this.width + 2;
    for (const ring of rings) for (let index = 0; index < ring.length; index += 1) this.edge(ring[index], ring[(index + 1) % ring.length]);
    for (let y = y0; y <= y1; y += 1) {
      let sum = 0;
      for (let x = x0; x <= x1; x += 1) {
        const at = y * row + x;
        sum += this.cover[at];
        const share = Math.min(1, Math.abs(sum));
        if (share < 0.004) continue;
        const pixel = (y * this.width + x) * 3;
        for (let part = 0; part < 3; part += 1) this.rgb[pixel + part] = Math.round(this.rgb[pixel + part] + (color[part] - this.rgb[pixel + part]) * share);
      }
      this.cover.fill(0, y * row + x0, y * row + Math.min(row, x1 + 3));
    }
  }

  private edge(a: Point, b: Point): void {
    if (a[1] === b[1]) return;
    const way = a[1] < b[1] ? 1 : -1;
    const [p, q] = way > 0 ? [a, b] : [b, a];
    const slope = (q[0] - p[0]) / (q[1] - p[1]);
    const row = this.width + 2;
    const last = Math.min(this.height, Math.ceil(q[1]));
    for (let y = Math.max(0, Math.floor(p[1])); y < last; y += 1) {
      const from = Math.max(y, p[1]);
      const to = Math.min(y + 1, q[1]);
      if (to <= from) continue;
      const depth = (to - from) * way;
      const xa = Math.min(this.width, Math.max(0, p[0] + (from - p[1]) * slope));
      const xb = Math.min(this.width, Math.max(0, p[0] + (to - p[1]) * slope));
      const [low, high] = xa < xb ? [xa, xb] : [xb, xa];
      const first = Math.floor(low);
      const line = y * row;
      if (Math.ceil(high) <= first + 1) {
        const middle = (low + high) / 2 - first;
        this.cover[line + first] += depth * (1 - middle);
        this.cover[line + first + 1] += depth * middle;
        continue;
      }
      const width = high - low;
      let before = 0;
      for (let x = first; before < 1; x += 1) {
        const [start, end] = [Math.max(x, low), Math.min(x + 1, high)];
        const now = x >= high ? 1 : (Math.max(0, x - low) + (end - start) * (x + 1 - (start + end) / 2)) / width;
        this.cover[line + x] += depth * (now - before);
        before = now;
      }
    }
  }
}

const channels = (color: string): number[] => {
  const digits = color.replace('#', '');
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join('') : digits;
  return [0, 2, 4].map((at) => Number.parseInt(full.slice(at, at + 2), 16) || 0);
};

const LETTER = 0.94;
const MOST_PIXELS = 16_000_000;

function letters(shape: Extract<Shape, { kind: 'text' }>, font: Font, scale: number): Ring[] {
  const chars = [...shape.text].map((char) => (font.has(char) || !char.trim() ? char : '□'));
  const wide = chars.reduce((sum, char) => sum + font.advance(char), 0) / font.size;
  const size = shape.size * LETTER * Math.min(1, (textSpan(shape.text, shape.size) * 1.25) / Math.max(0.001, wide * shape.size * LETTER));
  const unit = size / font.size;
  const start = shape.anchor === 'middle' ? (-wide * size) / 2 : shape.anchor === 'end' ? -wide * size : 0;
  const angle = ((shape.turn ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const rings: Ring[] = [];
  let pen = start;
  for (const char of chars) {
    const at = pen;
    const put = (x: number, y: number): Point => {
      const [px, py] = [at + x * unit, -y * unit];
      return [shape.x + px * cos - py * sin, shape.y + px * sin + py * cos];
    };
    const steps = font.outline(char).map((step): Step => {
      if (step[0] === 'Z') return step;
      if (step[0] === 'C') return ['C', ...put(step[1], step[2]), ...put(step[3], step[4]), ...put(step[5], step[6])];
      return [step[0], ...put(step[1], step[2])];
    });
    rings.push(...flat(steps, scale).map((line) => line.ring));
    pen += font.advance(char) * unit;
  }
  return rings;
}

/** Paints a drawing into pixels, with soft edges and real letters; a very large one is painted smaller. */
export function drawingPicture(drawing: Drawing, fonts: PictureFonts, options: { scale?: number; back?: string } = {}): Picture {
  const [wide, high] = [Math.max(1, drawing.width), Math.max(1, drawing.height)];
  const scale = Math.min(options.scale ?? 2, Math.sqrt(MOST_PIXELS / (wide * high)), 12_000 / Math.max(wide, high));
  const sheet = new Sheet(Math.max(1, Math.round(wide * scale)), Math.max(1, Math.round(high * scale)), channels(options.back ?? '#ffffff'));
  for (const shape of drawing.shapes) {
    if (shape.kind === 'text') {
      sheet.paint(letters(shape, shape.bold ? fonts.bold : fonts.regular, scale), channels(shape.color));
      continue;
    }
    const lines = flat(shape.kind === 'rect' ? roundedBox(shape.x, shape.y, Math.max(0, shape.w), Math.max(0, shape.h), shape.r ?? 0) : shape.steps, scale);
    if (shape.fill) sheet.paint(lines.map((line) => line.ring), channels(shape.fill));
    if (shape.stroke) {
      const dash = shape.dash?.map((length) => length * scale);
      for (const line of lines) sheet.paint(outlined(line, Math.max(0.7, (shape.weight ?? 1) * scale), dash), channels(shape.stroke));
    }
  }
  return { width: sheet.width, height: sheet.height, rgb: sheet.rgb };
}
