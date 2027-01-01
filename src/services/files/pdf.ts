import { inflateSync } from 'node:zlib';

const STREAM_MAX = 64_000_000;
const DICTIONARY_MAX = 4_000_000;
const SECTIONS_MAX = 2_000;
const PAGES_MAX = 10_000_000;

type Place = { offset: number } | { stream: number; index: number };
type Values = Map<string, string>;

const SPACE = /[\0\t\n\f\r ]/;
const DELIMITER = /[\0\t\n\f\r ()<>[\]{}/%]/;

function readString(text: string, start: number): number {
  let depth = 0;
  for (let at = start; at < text.length; at += 1) {
    if (text[at] === '\\') at += 1;
    else if (text[at] === '(') depth += 1;
    else if (text[at] === ')' && (depth -= 1) === 0) return at + 1;
  }
  return text.length;
}

function valuesOf(text: string, start = 0): { values: Values; end: number } | null {
  const open = text.indexOf('<<', start);
  if (open < 0) return null;
  const values: Values = new Map();
  let depth = 1;
  let at = open + 2;
  let key: string | null = null;
  let from = at;
  const close = (end: number) => {
    if (key !== null) values.set(key, text.slice(from, end).trim());
    key = null;
  };
  while (at < text.length) {
    const sign = text[at];
    if (sign === '(') at = readString(text, at);
    else if (sign === '%') while (at < text.length && text[at] !== '\n' && text[at] !== '\r') at += 1;
    else if (text.startsWith('<<', at) || sign === '[') {
      depth += 1;
      at += sign === '[' ? 1 : 2;
    } else if (text.startsWith('>>', at) || sign === ']') {
      depth -= 1;
      if (depth === 0) {
        close(at);
        return { values, end: at + 2 };
      }
      at += sign === ']' ? 1 : 2;
    } else if (sign === '/' && depth === 1) {
      let end = at + 1;
      while (end < text.length && !DELIMITER.test(text[end])) end += 1;
      if (key === null || text.slice(from, at).trim()) {
        close(at);
        key = text.slice(at + 1, end);
        from = end;
      }
      at = end;
    } else at += 1;
  }
  return null;
}

const whole = (value: string | undefined): number | null => (value && /^\d+$/.test(value) ? Number(value) : null);
const target = (value: string | undefined): number | null => {
  const found = /^(\d+)\s+\d+\s+R$/.exec(value ?? '');
  return found ? Number(found[1]) : null;
};
const numbers = (value: string | undefined): number[] => (value?.match(/\d+/g) ?? []).map(Number);

function unfiltered(data: Buffer, columns: number): Buffer {
  const width = columns + 1;
  const rows = Math.floor(data.length / width);
  const out = Buffer.alloc(rows * columns);
  for (let row = 0; row < rows; row += 1) {
    const kind = data[row * width];
    for (let column = 0; column < columns; column += 1) {
      const left = column ? out[row * columns + column - 1] : 0;
      const up = row ? out[(row - 1) * columns + column] : 0;
      const corner = row && column ? out[(row - 1) * columns + column - 1] : 0;
      const guess = left + up - corner;
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)];
      const added = kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : kind === 4 ? (a <= b && a <= c ? left : b <= c ? up : corner) : 0;
      out[row * columns + column] = (data[row * width + 1 + column] + added) & 255;
    }
  }
  return out;
}

class Reader {
  private readonly places = new Map<number, Place>();
  private readonly packed = new Map<number, string[]>();
  private readonly shift: number;
  private root: number | null = null;

  constructor(private readonly data: Buffer) {
    this.shift = Math.max(0, data.subarray(0, 1_024).indexOf('%PDF-'));
    const tail = data.toString('latin1', Math.max(0, data.length - 2_048));
    const last = [...tail.matchAll(/startxref\s+(\d+)/g)].at(-1);
    if (last) this.sections(Number(last[1]));
  }

  private text(offset: number, length: number): string {
    return this.data.toString('latin1', offset, Math.min(this.data.length, offset + length));
  }

  private sections(first: number): void {
    const waiting = [first];
    const seen = new Set<number>();
    while (waiting.length && seen.size < SECTIONS_MAX) {
      const offset = waiting.shift()!;
      if (seen.has(offset)) continue;
      seen.add(offset);
      const values = this.section(offset + this.shift) ?? (this.shift ? this.section(offset) : null);
      if (!values) continue;
      this.root ??= target(values.get('Root'));
      for (const name of ['XRefStm', 'Prev']) {
        const next = whole(values.get(name));
        if (next !== null) waiting.push(next);
      }
    }
  }

  private section(offset: number): Values | null {
    let at = offset;
    while (at < this.data.length && SPACE.test(String.fromCharCode(this.data[at]))) at += 1;
    return this.text(at, 4) === 'xref' ? this.table(at + 4) : this.crossStream(at);
  }

  private table(start: number): Values | null {
    const end = this.data.indexOf('trailer', start);
    if (end < 0) return null;
    const words = this.data.toString('latin1', start, end).trim().split(/\s+/);
    for (let at = 0; at + 1 < words.length; ) {
      const first = Number(words[at]);
      const count = Number(words[at + 1]);
      if (!Number.isInteger(first) || !Number.isInteger(count)) return null;
      at += 2;
      for (let index = 0; index < count && at + 2 < words.length; index += 1, at += 3) if (words[at + 2] === 'n') this.keep(first + index, { offset: Number(words[at]) });
    }
    return valuesOf(this.text(end + 7, DICTIONARY_MAX))?.values ?? null;
  }

  private keep(object: number, place: Place): void {
    if (!this.places.has(object)) this.places.set(object, place);
  }

  private content(offset: number): { values: Values; data: Buffer } | null {
    const text = this.text(offset, DICTIONARY_MAX);
    if (!/^\s*\d+\s+\d+\s+obj/.test(text)) return null;
    const read = valuesOf(text);
    if (!read) return null;
    const mark = /^\s*stream\r?\n?/.exec(text.slice(read.end, read.end + 64));
    if (!mark) return null;
    const start = offset + read.end + mark[0].length;
    const length = whole(read.values.get('Length'));
    const stop = length === null ? this.data.indexOf('endstream', start) : start + length;
    if (stop < start) return null;
    const body = this.data.subarray(start, stop);
    const filter = read.values.get('Filter') ?? '';
    if (filter && !/^\[?\s*\/FlateDecode\s*\]?$/.test(filter)) return null;
    const plain = filter ? inflateSync(body, { maxOutputLength: STREAM_MAX }) : body;
    const settings = valuesOf(read.values.get('DecodeParms') ?? '')?.values;
    return { values: read.values, data: (whole(settings?.get('Predictor')) ?? 1) >= 10 ? unfiltered(plain, whole(settings?.get('Columns')) ?? 1) : plain };
  }

  private crossStream(offset: number): Values | null {
    const read = this.content(offset);
    if (!read || read.values.get('Type') !== '/XRef') return null;
    const widths = numbers(read.values.get('W'));
    if (widths.length !== 3) return null;
    const size = widths[0] + widths[1] + widths[2];
    const ranges = numbers(read.values.get('Index') ?? `[0 ${read.values.get('Size') ?? 0}]`);
    let at = 0;
    const field = (width: number, missing: number) => {
      let value = width ? 0 : missing;
      for (let index = 0; index < width; index += 1) value = value * 256 + read.data[at + index];
      at += width;
      return value;
    };
    for (let range = 0; range + 1 < ranges.length; range += 2) {
      for (let index = 0; index < ranges[range + 1] && at + size <= read.data.length; index += 1) {
        const kind = field(widths[0], 1);
        const second = field(widths[1], 0);
        const third = field(widths[2], 0);
        if (kind === 1) this.keep(ranges[range] + index, { offset: second });
        else if (kind === 2) this.keep(ranges[range] + index, { stream: second, index: third });
      }
    }
    return read.values;
  }

  private objects(stream: number): string[] {
    const held = this.packed.get(stream);
    if (held) return held;
    const place = this.places.get(stream);
    const read = place && 'offset' in place ? (this.content(place.offset + this.shift) ?? this.content(place.offset)) : null;
    const first = whole(read?.values.get('First'));
    if (!read || first === null) return [];
    const text = read.data.toString('latin1');
    const starts = numbers(text.slice(0, first)).filter((_, index) => index % 2 === 1);
    const found = starts.map((start, index) => text.slice(first + start, index + 1 < starts.length ? first + starts[index + 1] : undefined));
    this.packed.set(stream, found);
    return found;
  }

  private object(number: number | null): string {
    const place = number === null ? undefined : this.places.get(number);
    if (!place) return '';
    if ('stream' in place) return this.objects(place.stream)[place.index] ?? '';
    const read = [place.offset + this.shift, place.offset].map((offset) => this.text(offset, DICTIONARY_MAX)).find((text) => new RegExp(`^\\s*${number}\\s+\\d+\\s+obj`).test(text));
    return read ? read.replace(/^\s*\d+\s+\d+\s+obj/, '') : '';
  }

  pages(): number | null {
    const catalog = valuesOf(this.object(this.root))?.values;
    const pages = valuesOf(this.object(target(catalog?.get('Pages'))))?.values;
    const count = pages?.get('Count');
    const found = whole(count) ?? whole(/^\s*(\d+)/.exec(this.object(target(count)))?.[1]);
    return found && found <= PAGES_MAX ? found : null;
  }
}

export function pdfPages(data: Buffer): number | null {
  try {
    return new Reader(data).pages();
  } catch {
    return null;
  }
}
