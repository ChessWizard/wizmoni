export type QrLevel = 'L' | 'M' | 'Q' | 'H';

const LEVELS: Record<QrLevel, { bits: number; ecc: readonly number[]; blocks: readonly number[] }> = {
  L: {
    bits: 1,
    ecc: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  },
  M: {
    bits: 0,
    ecc: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    blocks: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  },
  Q: {
    bits: 3,
    ecc: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  },
  H: {
    bits: 2,
    ecc: [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    blocks: [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  },
};

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let index = 0, value = 1; index < 255; index += 1) {
  EXP[index] = value;
  LOG[value] = index;
  value <<= 1;
  if (value & 0x100) value ^= 0x11d;
}
for (let index = 255; index < 512; index += 1) EXP[index] = EXP[index - 255];

const times = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rawModules(version: number): number {
  let count = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    count -= (25 * align - 10) * align - 55;
    if (version >= 7) count -= 36;
  }
  return count;
}

function dataBytes(version: number, level: QrLevel): number {
  const { ecc, blocks } = LEVELS[level];
  return Math.floor(rawModules(version) / 8) - ecc[version - 1] * blocks[version - 1];
}

function generator(degree: number): number[] {
  let poly = [1];
  for (let index = 0; index < degree; index += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    poly.forEach((value, at) => {
      next[at] ^= value;
      next[at + 1] ^= times(value, EXP[index]);
    });
    poly = next;
  }
  return poly;
}

function remainder(data: readonly number[], degree: number): number[] {
  const poly = generator(degree);
  const work = [...data, ...new Array<number>(degree).fill(0)];
  for (let index = 0; index < data.length; index += 1) {
    const factor = work[index];
    if (factor) poly.forEach((value, at) => (work[index + at] ^= times(value, factor)));
  }
  return work.slice(data.length);
}

function codewords(bytes: Uint8Array, version: number, level: QrLevel): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let at = length - 1; at >= 0; at -= 1) bits.push((value >>> at) & 1);
  };
  const capacity = dataBytes(version, level) * 8;
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const data: number[] = [];
  for (let at = 0; at < bits.length; at += 8) data.push(Number.parseInt(bits.slice(at, at + 8).join(''), 2));
  for (let pad = 0xec; data.length < capacity / 8; pad ^= 0xec ^ 0x11) data.push(pad);

  const count = LEVELS[level].blocks[version - 1];
  const degree = LEVELS[level].ecc[version - 1];
  const total = Math.floor(rawModules(version) / 8);
  const short = count - (total % count);
  const size = Math.floor(total / count) - degree;
  const blocks: { data: number[]; ecc: number[] }[] = [];
  for (let index = 0, at = 0; index < count; index += 1) {
    const length = size + (index < short ? 0 : 1);
    const part = data.slice(at, at + length);
    at += length;
    blocks.push({ data: part, ecc: remainder(part, degree) });
  }
  const out: number[] = [];
  for (let at = 0; at <= size; at += 1) for (const block of blocks) if (at < block.data.length) out.push(block.data[at]);
  for (let at = 0; at < degree; at += 1) for (const block of blocks) out.push(block.ecc[at]);
  return out;
}

function alignment(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const out = [6];
  for (let at = version * 4 + 10; out.length < count; at -= step) out.splice(1, 0, at);
  return out;
}

const MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

class Grid {
  readonly size: number;
  readonly dark: boolean[][];
  readonly fixed: boolean[][];

  constructor(readonly version: number, readonly level: QrLevel) {
    this.size = version * 4 + 17;
    this.dark = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.fixed = Array.from({ length: this.size }, () => new Array<boolean>(this.size).fill(false));
    this.patterns();
  }

  put(x: number, y: number, dark: boolean): void {
    if (x < 0 || y < 0 || x >= this.size || y >= this.size) return;
    this.dark[y][x] = dark;
    this.fixed[y][x] = true;
  }

  private patterns(): void {
    const { size, version } = this;
    for (let at = 0; at < size; at += 1) {
      this.put(6, at, at % 2 === 0);
      this.put(at, 6, at % 2 === 0);
    }
    for (const [cx, cy] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ])
      for (let dy = -4; dy <= 4; dy += 1)
        for (let dx = -4; dx <= 4; dx += 1) {
          const far = Math.max(Math.abs(dx), Math.abs(dy));
          this.put(cx + dx, cy + dy, far !== 2 && far !== 4);
        }
    const spots = alignment(version);
    spots.forEach((cx, i) =>
      spots.forEach((cy, j) => {
        const last = spots.length - 1;
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) this.put(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }),
    );
    this.format(0);
    if (version < 7) return;
    let rest = version;
    for (let at = 0; at < 12; at += 1) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let at = 0; at < 18; at += 1) {
      const dark = ((bits >>> at) & 1) === 1;
      const a = size - 11 + (at % 3);
      const b = Math.floor(at / 3);
      this.put(a, b, dark);
      this.put(b, a, dark);
    }
  }

  format(mask: number): void {
    const { size } = this;
    const data = (LEVELS[this.level].bits << 3) | mask;
    let rest = data;
    for (let at = 0; at < 10; at += 1) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((data << 10) | rest) ^ 0x5412;
    const bit = (at: number) => ((bits >>> at) & 1) === 1;
    for (let at = 0; at <= 5; at += 1) this.put(8, at, bit(at));
    this.put(8, 7, bit(6));
    this.put(8, 8, bit(7));
    this.put(7, 8, bit(8));
    for (let at = 9; at < 15; at += 1) this.put(14 - at, 8, bit(at));
    for (let at = 0; at < 8; at += 1) this.put(size - 1 - at, 8, bit(at));
    for (let at = 8; at < 15; at += 1) this.put(8, size - 15 + at, bit(at));
    this.put(8, size - 8, true);
  }

  fill(words: readonly number[]): void {
    let at = 0;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < this.size; step += 1)
        for (let side = 0; side < 2; side += 1) {
          const x = right - side;
          const y = ((right + 1) & 2) === 0 ? this.size - 1 - step : step;
          if (this.fixed[y][x] || at >= words.length * 8) continue;
          this.dark[y][x] = ((words[at >>> 3] >>> (7 - (at & 7))) & 1) === 1;
          at += 1;
        }
    }
  }

  mask(index: number): void {
    const flips = MASKS[index];
    for (let y = 0; y < this.size; y += 1) for (let x = 0; x < this.size; x += 1) if (!this.fixed[y][x] && flips(x, y)) this.dark[y][x] = !this.dark[y][x];
  }

  penalty(): number {
    const { size, dark } = this;
    const lines = [...dark, ...Array.from({ length: size }, (_, x) => dark.map((row) => row[x]))];
    let score = 0;
    for (const line of lines) {
      let run = 1;
      for (let at = 1; at <= size; at += 1) {
        if (at < size && line[at] === line[at - 1]) run += 1;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      const text = `0000${line.map((value) => (value ? '1' : '0')).join('')}0000`;
      for (let at = 0; at + 11 <= text.length; at += 1) {
        const part = text.slice(at, at + 11);
        if (part === '10111010000' || part === '00001011101') score += 40;
      }
    }
    let count = 0;
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) {
        if (dark[y][x]) count += 1;
        if (x && y && dark[y][x] === dark[y - 1][x] && dark[y][x] === dark[y][x - 1] && dark[y][x] === dark[y - 1][x - 1]) score += 3;
      }
    return score + Math.floor(Math.abs(count * 20 - size * size * 10) / (size * size)) * 10;
  }
}

export function qrMatrix(text: string, level: QrLevel = 'M'): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let version = 0;
  for (let candidate = 1; candidate <= 40 && !version; candidate += 1) if (4 + (candidate < 10 ? 8 : 16) + bytes.length * 8 <= dataBytes(candidate, level) * 8) version = candidate;
  if (!version) return null;
  const words = codewords(bytes, version, level);
  let best: { score: number; dark: boolean[][] } | null = null;
  for (let mask = 0; mask < 8; mask += 1) {
    const grid = new Grid(version, level);
    grid.fill(words);
    grid.mask(mask);
    grid.format(mask);
    const score = grid.penalty();
    if (!best || score < best.score) best = { score, dark: grid.dark };
  }
  return best?.dark ?? null;
}

export function qrPath(matrix: readonly (readonly boolean[])[], margin = 4): { size: number; path: string } {
  const parts: string[] = [];
  matrix.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (!row[x]) continue;
      let end = x;
      while (end < row.length && row[end]) end += 1;
      parts.push(`M${x + margin} ${y + margin}h${end - x}v1H${x + margin}z`);
      x = end;
    }
  });
  return { size: matrix.length + margin * 2, path: parts.join('') };
}

export function qrSvg(text: string, level: QrLevel = 'M'): string | null {
  const matrix = qrMatrix(text, level);
  if (!matrix) return null;
  const { size, path } = qrPath(matrix);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size * 8}" height="${size * 8}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path fill="#000" d="${path}"/></svg>`;
}
