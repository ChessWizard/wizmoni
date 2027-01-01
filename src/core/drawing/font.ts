import type { Step } from './shapes';

export interface Font {
  size: number;
  has(char: string): boolean;
  advance(char: string): number;
  outline(char: string): Step[];
}

interface Point {
  x: number;
  y: number;
  on: boolean;
}

function contourSteps(points: readonly Point[]): Step[] {
  if (points.length < 2) return [];
  const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const first = points.findIndex((point) => point.on);
  const ring = first < 0 ? [middle(points[points.length - 1], points[0]), ...points] : [...points.slice(first), ...points.slice(0, first)];
  const steps: Step[] = [['M', ring[0].x, ring[0].y]];
  let from = ring[0];
  let bend: Point | null = null;
  const curve = (control: Point, to: Point) => {
    steps.push(['C', from.x + ((control.x - from.x) * 2) / 3, from.y + ((control.y - from.y) * 2) / 3, to.x + ((control.x - to.x) * 2) / 3, to.y + ((control.y - to.y) * 2) / 3, to.x, to.y]);
    from = to;
  };
  for (const point of [...ring.slice(1), ring[0]]) {
    if (point.on) {
      if (bend) curve(bend, point);
      else {
        steps.push(['L', point.x, point.y]);
        from = point;
      }
      bend = null;
    } else {
      if (bend) curve(bend, middle(bend, point));
      bend = point;
    }
  }
  if (bend) curve(bend, ring[0]);
  return [...steps, ['Z']];
}

/** Reads the letters of a TrueType font: which ones it has, how wide they are and their outlines. */
export function readFont(data: Uint8Array): Font {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tables = new Map<string, number>();
  for (let index = 0; index < view.getUint16(4); index += 1) {
    const at = 12 + index * 16;
    tables.set(String.fromCharCode(...data.subarray(at, at + 4)), view.getUint32(at + 8));
  }
  const table = (name: string) => {
    const at = tables.get(name);
    if (at === undefined) throw new Error(`The font has no ${name} table`);
    return at;
  };
  const [head, hhea, hmtx, loca, glyf, cmap] = ['head', 'hhea', 'hmtx', 'loca', 'glyf', 'cmap'].map(table);
  const size = view.getUint16(head + 18);
  const long = view.getInt16(head + 50) === 1;
  const metrics = view.getUint16(hhea + 34);
  const glyphs = new Map<number, number>();
  const maps = Array.from({ length: view.getUint16(cmap + 2) }, (_, index) => cmap + view.getUint32(cmap + 8 + index * 8));
  const letters = maps.find((at) => view.getUint16(at) === 4);
  if (letters !== undefined) {
    const count = view.getUint16(letters + 6) / 2;
    for (let part = 0; part < count; part += 1) {
      const end = view.getUint16(letters + 14 + part * 2);
      const start = view.getUint16(letters + 16 + count * 2 + part * 2);
      const delta = view.getUint16(letters + 16 + count * 4 + part * 2);
      const rangeAt = letters + 16 + count * 6 + part * 2;
      const range = view.getUint16(rangeAt);
      for (let code = start; code <= end && code < 0xffff; code += 1) {
        const found = range ? view.getUint16(rangeAt + range + (code - start) * 2) : code;
        const glyph = found ? (found + delta) & 0xffff : 0;
        if (glyph) glyphs.set(code, glyph);
      }
    }
  }
  const place = (glyph: number) => (long ? view.getUint32(loca + glyph * 4) : view.getUint16(loca + glyph * 2) * 2);

  const contours = (glyph: number, depth = 0): Point[][] => {
    const start = place(glyph);
    if (place(glyph + 1) <= start || depth > 5) return [];
    let at = glyf + start;
    const count = view.getInt16(at);
    at += 10;
    if (count < 0) {
      const parts: Point[][] = [];
      for (let more = true; more; ) {
        const flags = view.getUint16(at);
        const child = view.getUint16(at + 2);
        at += 4;
        const [dx, dy] = flags & 1 ? [view.getInt16(at), view.getInt16(at + 2)] : [view.getInt8(at), view.getInt8(at + 1)];
        at += flags & 1 ? 4 : 2;
        const [a, b, c, d] = [1, 0, 0, 1];
        const scale = { a, b, c, d };
        const next = () => {
          at += 2;
          return view.getInt16(at - 2) / 16384;
        };
        if (flags & 8) scale.a = scale.d = next();
        else if (flags & 0x40) {
          scale.a = next();
          scale.d = next();
        } else if (flags & 0x80) {
          scale.a = next();
          scale.b = next();
          scale.c = next();
          scale.d = next();
        }
        const [mx, my] = flags & 2 ? [dx, dy] : [0, 0];
        parts.push(...contours(child, depth + 1).map((ring) => ring.map((point) => ({ x: point.x * scale.a + point.y * scale.c + mx, y: point.x * scale.b + point.y * scale.d + my, on: point.on }))));
        more = Boolean(flags & 0x20);
      }
      return parts;
    }
    const ends = Array.from({ length: count }, (_, index) => view.getUint16(at + index * 2));
    at += count * 2;
    at += 2 + view.getUint16(at);
    const total = (ends.at(-1) ?? -1) + 1;
    const flags: number[] = [];
    while (flags.length < total) {
      const flag = data[at];
      at += 1;
      flags.push(flag);
      if (flag & 8) {
        for (let again = data[at]; again > 0; again -= 1) flags.push(flag);
        at += 1;
      }
    }
    const along = (short: number, same: number) => {
      let value = 0;
      return flags.map((flag) => {
        if (flag & short) {
          value += flag & same ? data[at] : -data[at];
          at += 1;
        } else if (!(flag & same)) {
          value += view.getInt16(at);
          at += 2;
        }
        return value;
      });
    };
    const xs = along(2, 16);
    const ys = along(4, 32);
    return ends.map((end, index) => {
      const from = index ? ends[index - 1] + 1 : 0;
      return Array.from({ length: end - from + 1 }, (_, step) => ({ x: xs[from + step], y: ys[from + step], on: Boolean(flags[from + step] & 1) }));
    });
  };

  const known = new Map<string, Step[]>();
  const glyphOf = (char: string) => glyphs.get(char.codePointAt(0) ?? 0) ?? 0;
  return {
    size,
    has: (char) => glyphOf(char) > 0,
    advance: (char) => view.getUint16(hmtx + Math.min(glyphOf(char), metrics - 1) * 4),
    outline: (char) => {
      const found = known.get(char);
      if (found) return found;
      const steps = contours(glyphOf(char)).flatMap(contourSteps);
      known.set(char, steps);
      return steps;
    },
  };
}
