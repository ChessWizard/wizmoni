import { deflateSync } from 'node:zlib';
import type { ReportBlock, ReportChart, ReportSnapshot, ReportTable, Tone } from '@/core/reports/model';
import { PDF_COLUMNS, PDF_ROWS, fillText } from '@/core/reports/model';

type Rgb = readonly [number, number, number];
type Face = 'regular' | 'bold';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const LEFT = 42;
const RIGHT = PAGE_W - 42;
const WIDTH = RIGHT - LEFT;
const TOP = 48;
const RUNNING_TOP = 60;
const BOTTOM = PAGE_H - 58;

const INK: Rgb = [0.11, 0.13, 0.17];
const MUTED: Rgb = [0.42, 0.45, 0.5];
const FAINT: Rgb = [0.62, 0.65, 0.7];
const RULE: Rgb = [0.87, 0.88, 0.9];
const HEAD: Rgb = [0.94, 0.95, 0.96];
const ZEBRA: Rgb = [0.975, 0.978, 0.983];
const CARD: Rgb = [0.97, 0.975, 0.98];
const ACCENT: Rgb = [0.15, 0.39, 0.92];
const ERROR_FILL: Rgb = [0.995, 0.95, 0.95];
const TONES: Record<Tone, Rgb> = { ok: [0.09, 0.6, 0.27], warn: [0.85, 0.47, 0.02], crit: [0.86, 0.15, 0.15] };
const PALETTE: Rgb[] = [
  [0.15, 0.39, 0.92],
  [0.09, 0.6, 0.27],
  [0.85, 0.47, 0.02],
  [0.58, 0.2, 0.92],
  [0.03, 0.57, 0.7],
  [0.86, 0.15, 0.15],
  [0.29, 0.33, 0.39],
  [0.86, 0.15, 0.47],
];

const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 0,
  556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 778, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 278, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 278, 500, 500,
];

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 0,
  556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333,
  400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 778, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 278, 667, 611,
  556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 278, 556, 556,
];

const SPECIAL: Record<string, number> = {
  '€': 128,
  '‚': 130,
  ƒ: 131,
  '„': 132,
  '…': 133,
  '†': 134,
  '‡': 135,
  ˆ: 136,
  '‰': 137,
  Š: 138,
  '‹': 139,
  Œ: 140,
  Ž: 142,
  '‘': 145,
  '’': 146,
  '“': 147,
  '”': 148,
  '•': 149,
  '–': 150,
  '—': 151,
  '˜': 152,
  '™': 153,
  š: 154,
  '›': 155,
  œ: 156,
  ž: 158,
  Ÿ: 159,
  Ğ: 208,
  İ: 221,
  Ş: 222,
  ğ: 240,
  ı: 253,
  ş: 254,
};
const TAKEN = new Set([208, 221, 222, 240, 253, 254]);
const FALLBACK: Record<string, string> = { Ð: 'D', Ý: 'Y', Þ: 'Th', ð: 'd', ý: 'y', þ: 'th', '−': '-', '‐': '-', '‑': '-', '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '≈': '~', '✓': 'v', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ' };
const ELLIPSIS = String.fromCharCode(133);

function encodeChar(char: string): string {
  const special = SPECIAL[char];
  if (special !== undefined) return String.fromCharCode(special);
  const code = char.codePointAt(0) ?? 63;
  if (code >= 32 && code <= 126) return char;
  if (code >= 161 && code <= 255 && !TAKEN.has(code)) return char;
  const fallback = FALLBACK[char];
  if (fallback !== undefined) return fallback;
  if (code < 32 || (code >= 127 && code < 160)) return code === 9 || code === 10 || code === 13 ? ' ' : '';
  const base = char.normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (base !== char) return [...base].map(encodeChar).join('');
  if (/\p{Extended_Pictographic}|\p{M}|[​-‏⁠︀-️]/u.test(char)) return '';
  return '?';
}

export function pdfText(text: string): string {
  let out = '';
  for (const char of text.normalize('NFC')) out += encodeChar(char);
  return out;
}

function charWidth(code: number, face: Face): number {
  const table = face === 'bold' ? BOLD : REGULAR;
  return (code >= 32 && code <= 255 ? table[code - 32] : 0) || 556;
}

function widthOf(line: string, face: Face, size: number): number {
  let total = 0;
  for (let index = 0; index < line.length; index += 1) total += charWidth(line.charCodeAt(index), face);
  return (total * size) / 1000;
}

function ellipsize(line: string, face: Face, size: number, width: number): string {
  const limit = width - widthOf(ELLIPSIS, face, size);
  let used = 0;
  let end = 0;
  for (; end < line.length; end += 1) {
    const next = (charWidth(line.charCodeAt(end), face) * size) / 1000;
    if (used + next > limit) break;
    used += next;
  }
  return `${line.slice(0, end).trimEnd()}${ELLIPSIS}`;
}

function clip(line: string, face: Face, size: number, width: number): string {
  return widthOf(line, face, size) <= width ? line : ellipsize(line, face, size, width);
}

function wrap(text: string, face: Face, size: number, width: number, maxLines = Number.POSITIVE_INFINITY): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let current = '';
    for (const word of pdfText(paragraph).split(' ')) {
      const candidate = current ? `${current} ${word}` : word;
      if (widthOf(candidate, face, size) <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = word;
      while (current.length > 1 && widthOf(current, face, size) > width) {
        let used = 0;
        let end = 0;
        for (; end < current.length; end += 1) {
          const next = (charWidth(current.charCodeAt(end), face) * size) / 1000;
          if (used + next > width) break;
          used += next;
        }
        end = Math.max(1, end);
        lines.push(current.slice(0, end));
        current = current.slice(end);
      }
    }
    lines.push(current);
  }
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = ellipsize(kept[maxLines - 1], face, size, width);
  return kept;
}

function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function rgb(color: Rgb): string {
  return `${num(color[0])} ${num(color[1])} ${num(color[2])}`;
}

function escape(line: string): string {
  return line.replace(/[\\()]/g, (char) => `\\${char}`);
}

class Canvas {
  readonly pages: string[][] = [];
  private ops: string[] = [];
  y = TOP;

  constructor(private readonly running: { title: string; brand: string }) {
    this.addPage();
  }

  addPage(): void {
    this.ops = [];
    this.pages.push(this.ops);
    if (this.pages.length === 1) {
      this.y = TOP;
      return;
    }
    const brand = clip(pdfText(this.running.brand), 'regular', 7.5, WIDTH * 0.3);
    this.text(LEFT, 30, clip(pdfText(this.running.title), 'bold', 7.5, WIDTH * 0.65), 'bold', 7.5, MUTED);
    this.text(RIGHT - widthOf(brand, 'regular', 7.5), 30, brand, 'regular', 7.5, FAINT);
    this.line(LEFT, 38, RIGHT, 38, RULE, 0.5);
    this.y = RUNNING_TOP;
  }

  get top(): number {
    return this.pages.length === 1 ? TOP : RUNNING_TOP;
  }

  room(height: number): void {
    if (this.y + height > BOTTOM && this.y > this.top) this.addPage();
  }

  text(x: number, baseline: number, line: string, face: Face, size: number, color: Rgb): void {
    if (!line) return;
    this.ops.push(`BT /${face === 'bold' ? 'F2' : 'F1'} ${num(size)} Tf ${rgb(color)} rg ${num(x)} ${num(PAGE_H - baseline)} Td (${escape(line)}) Tj ET`);
  }

  rect(x: number, y: number, width: number, height: number, color: Rgb): void {
    if (width <= 0 || height <= 0) return;
    this.ops.push(`${rgb(color)} rg ${num(x)} ${num(PAGE_H - y - height)} ${num(width)} ${num(height)} re f`);
  }

  frame(x: number, y: number, width: number, height: number, color: Rgb, weight = 0.6): void {
    this.ops.push(`${rgb(color)} RG ${num(weight)} w ${num(x)} ${num(PAGE_H - y - height)} ${num(width)} ${num(height)} re S`);
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Rgb, weight = 0.5): void {
    this.ops.push(`${rgb(color)} RG ${num(weight)} w ${num(x1)} ${num(PAGE_H - y1)} m ${num(x2)} ${num(PAGE_H - y2)} l S`);
  }

  path(points: [number, number][], color: Rgb, weight: number): void {
    if (points.length === 1) {
      this.rect(points[0][0] - 1, points[0][1] - 1, 2, 2, color);
      return;
    }
    if (points.length < 2) return;
    const [first, ...rest] = points;
    this.ops.push(`${rgb(color)} RG ${num(weight)} w 1 J 1 j ${num(first[0])} ${num(PAGE_H - first[1])} m ${rest.map(([x, y]) => `${num(x)} ${num(PAGE_H - y)} l`).join(' ')} S`);
  }
}

function header(canvas: Canvas, snapshot: ReportSnapshot): void {
  canvas.text(LEFT, canvas.y + 8, clip(pdfText(snapshot.brand), 'bold', 9, WIDTH), 'bold', 9, ACCENT);
  canvas.y += 18;
  for (const line of wrap(snapshot.title, 'bold', 20, WIDTH, 3)) {
    canvas.text(LEFT, canvas.y + 16, line, 'bold', 20, INK);
    canvas.y += 25;
  }
  if (snapshot.description) {
    for (const line of wrap(snapshot.description, 'regular', 9.5, WIDTH, 6)) {
      canvas.text(LEFT, canvas.y + 9, line, 'regular', 9.5, MUTED);
      canvas.y += 13;
    }
  }
  canvas.y += 8;
  const facts: [string, string, Rgb][] = [
    [snapshot.text.project, snapshot.project, INK],
    [snapshot.text.range, snapshot.rangeLabel, INK],
    [snapshot.text.period, snapshot.periodLabel, INK],
    [snapshot.text.generated, snapshot.generatedLabel, INK],
    [snapshot.text.timeZone, snapshot.timeZone, INK],
  ];
  if (snapshot.link) facts.push([snapshot.text.link, snapshot.link, ACCENT]);
  const labelWidth = Math.min(130, Math.max(...facts.map(([label]) => widthOf(pdfText(label), 'bold', 8))) + 12);
  for (const [label, value, color] of facts) {
    const lines = wrap(value, 'regular', 8.5, WIDTH - labelWidth, 2);
    canvas.text(LEFT, canvas.y + 8, clip(pdfText(label), 'bold', 8, labelWidth - 6), 'bold', 8, MUTED);
    lines.forEach((line, index) => canvas.text(LEFT + labelWidth, canvas.y + 8 + index * 11, line, 'regular', 8.5, color));
    canvas.y += Math.max(1, lines.length) * 11 + 2;
  }
  canvas.y += 8;
  canvas.line(LEFT, canvas.y, RIGHT, canvas.y, ACCENT, 1.2);
  canvas.y += 20;
}

function isCard(block: ReportBlock): boolean {
  return Boolean(block.value) && !block.chart && !block.table && !block.paragraphs?.length && !block.facts?.length && !block.error && !block.progress;
}

function cards(canvas: Canvas, group: ReportBlock[]): void {
  const gap = 10;
  const width = (WIDTH - gap * 2) / 3;
  const height = 66;
  canvas.room(height + 16);
  group.forEach((block, index) => {
    const x = LEFT + index * (width + gap);
    const y = canvas.y;
    const tone = block.value?.tone ?? null;
    canvas.rect(x, y, width, height, CARD);
    canvas.frame(x, y, width, height, RULE, 0.6);
    if (tone) canvas.rect(x, y, 3, height, TONES[tone]);
    canvas.text(x + 10, y + 16, clip(pdfText(block.title), 'bold', 8.5, width - 18), 'bold', 8.5, INK);
    canvas.text(x + 10, y + 41, clip(pdfText(block.value?.text ?? ''), 'bold', 18, width - 18), 'bold', 18, tone ? TONES[tone] : INK);
    canvas.text(x + 10, y + 56, clip(pdfText(block.value?.caption ?? ''), 'regular', 7, width - 18), 'regular', 7, MUTED);
  });
  canvas.y += height + 18;
}

function paragraphs(canvas: Canvas, items: string[], size = 9.5, color: Rgb = INK): void {
  for (const item of items) {
    for (const line of wrap(item, 'regular', size, WIDTH)) {
      canvas.room(size + 4);
      canvas.text(LEFT, canvas.y + size, line, 'regular', size, color);
      canvas.y += size * 1.4;
    }
    canvas.y += 3;
  }
}

function note(canvas: Canvas, text: string): void {
  for (const line of wrap(text, 'regular', 7.5, WIDTH)) {
    canvas.room(10);
    canvas.text(LEFT, canvas.y + 7.5, line, 'regular', 7.5, MUTED);
    canvas.y += 10;
  }
}

function errorBox(canvas: Canvas, message: string): void {
  const lines = wrap(message, 'regular', 8.5, WIDTH - 20, 8);
  const height = lines.length * 11 + 12;
  canvas.room(height + 6);
  canvas.rect(LEFT, canvas.y, WIDTH, height, ERROR_FILL);
  canvas.rect(LEFT, canvas.y, 3, height, TONES.crit);
  lines.forEach((line, index) => canvas.text(LEFT + 12, canvas.y + 14 + index * 11, line, 'regular', 8.5, TONES.crit));
  canvas.y += height + 6;
}

function valueRow(canvas: Canvas, value: NonNullable<ReportBlock['value']>): void {
  canvas.room(40);
  canvas.text(LEFT, canvas.y + 20, clip(pdfText(value.text), 'bold', 22, WIDTH), 'bold', 22, value.tone ? TONES[value.tone] : INK);
  canvas.y += 28;
  if (value.caption) {
    canvas.text(LEFT, canvas.y + 8, clip(pdfText(value.caption), 'regular', 8, WIDTH), 'regular', 8, MUTED);
    canvas.y += 12;
  }
  canvas.y += 4;
}

function progress(canvas: Canvas, bar: NonNullable<ReportBlock['progress']>): void {
  canvas.room(14);
  canvas.rect(LEFT, canvas.y, WIDTH, 6, HEAD);
  canvas.rect(LEFT, canvas.y, WIDTH * Math.min(1, Math.max(0, bar.ratio)), 6, bar.tone ? TONES[bar.tone] : ACCENT);
  canvas.y += 14;
}

function factsGrid(canvas: Canvas, facts: NonNullable<ReportBlock['facts']>): void {
  const gap = 12;
  const width = (WIDTH - gap * 2) / 3;
  for (let start = 0; start < facts.length; start += 3) {
    const row = facts.slice(start, start + 3).map((fact) => ({ fact, lines: wrap(fact.value || '—', 'bold', 9, width, 3) }));
    const height = 12 + Math.max(...row.map((item) => item.lines.length)) * 12 + 6;
    canvas.room(height);
    row.forEach(({ fact, lines }, index) => {
      const x = LEFT + index * (width + gap);
      canvas.text(x, canvas.y + 7, clip(pdfText(fact.label), 'regular', 7.5, width), 'regular', 7.5, MUTED);
      lines.forEach((line, lineIndex) => canvas.text(x, canvas.y + 19 + lineIndex * 12, line, 'bold', 9, fact.tone ? TONES[fact.tone] : INK));
    });
    canvas.y += height;
  }
  canvas.y += 2;
}

function legend(canvas: Canvas, labels: string[]): void {
  if (!labels.some(Boolean)) return;
  let x = LEFT;
  canvas.room(12);
  labels.forEach((label, index) => {
    const line = clip(pdfText(label), 'regular', 7.5, 200);
    const width = 12 + widthOf(line, 'regular', 7.5) + 14;
    if (x + width > RIGHT && x > LEFT) {
      x = LEFT;
      canvas.y += 12;
      canvas.room(12);
    }
    canvas.rect(x, canvas.y + 1.5, 8, 6, PALETTE[index % PALETTE.length]);
    canvas.text(x + 12, canvas.y + 7.5, line, 'regular', 7.5, INK);
    x += width;
  });
  canvas.y += 16;
}

function chart(canvas: Canvas, view: ReportChart): void {
  const height = 150;
  canvas.room(height + 30);
  const top = canvas.y + 4;
  const bottom = canvas.y + height - 16;
  const labels = view.y.map((tick) => pdfText(tick.label));
  const x0 = LEFT + Math.min(90, Math.max(18, ...labels.map((label) => widthOf(label, 'regular', 7))) + 8);
  const x1 = RIGHT;
  const yMin = view.y[0]?.at ?? 0;
  const yMax = view.y[view.y.length - 1]?.at ?? 1;
  const span = yMax - yMin || 1;
  const py = (value: number) => bottom - ((value - yMin) / span) * (bottom - top);
  view.y.forEach((tick, index) => {
    const y = py(tick.at);
    canvas.line(x0, y, x1, y, RULE, 0.4);
    canvas.text(x0 - 5 - widthOf(labels[index], 'regular', 7), y + 2.5, labels[index], 'regular', 7, MUTED);
  });
  if (view.type === 'line') {
    const range = view.to - view.from || 1;
    const px = (at: number) => x0 + ((at - view.from) / range) * (x1 - x0);
    for (const tick of view.x) {
      const label = pdfText(tick.label);
      const width = widthOf(label, 'regular', 7);
      canvas.text(Math.min(x1 - width, Math.max(x0, px(tick.at) - width / 2)), bottom + 11, label, 'regular', 7, MUTED);
    }
    view.series.forEach((series, index) => {
      let segment: [number, number][] = [];
      const flush = () => {
        canvas.path(segment, PALETTE[index % PALETTE.length], 1.1);
        segment = [];
      };
      for (const [at, value] of series.points) {
        if (value === null || !Number.isFinite(value)) flush();
        else segment.push([px(Math.min(view.to, Math.max(view.from, at))), py(value)]);
      }
      flush();
    });
  } else {
    const count = Math.max(1, view.categories.length);
    const group = (x1 - x0) / count;
    const bars = Math.max(1, view.series.length);
    const barWidth = Math.max(1, Math.min(22, (group * 0.72) / bars));
    const base = py(Math.min(yMax, Math.max(yMin, 0)));
    view.categories.forEach((category, categoryIndex) => {
      view.series.forEach((series, seriesIndex) => {
        const value = series.values[categoryIndex];
        if (value === null || value === undefined || !Number.isFinite(value)) return;
        const x = x0 + categoryIndex * group + (group - barWidth * bars) / 2 + seriesIndex * barWidth;
        const y = py(value);
        canvas.rect(x, Math.min(y, base), Math.max(0.6, barWidth - 0.8), Math.abs(base - y), PALETTE[seriesIndex % PALETTE.length]);
      });
    });
    const step = Math.max(1, Math.ceil(count / Math.max(1, Math.floor((x1 - x0) / 46))));
    view.categories.forEach((category, index) => {
      if (index % step !== 0) return;
      const label = clip(pdfText(category), 'regular', 7, group * step - 4);
      const width = widthOf(label, 'regular', 7);
      canvas.text(Math.min(x1 - width, Math.max(x0, x0 + index * group + group / 2 - width / 2)), bottom + 11, label, 'regular', 7, MUTED);
    });
  }
  canvas.line(x0, bottom, x1, bottom, FAINT, 0.6);
  canvas.y += height + 4;
  legend(canvas, view.series.map((series) => series.label));
}

function columnWidths(natural: number[], total: number): number[] {
  const sum = natural.reduce((acc, width) => acc + width, 0);
  if (sum <= total) return natural.map((width) => (width * total) / sum);
  const order = natural.map((width, index) => ({ width, index })).sort((a, b) => a.width - b.width);
  const out = new Array<number>(natural.length).fill(0);
  let remaining = total;
  order.forEach((item, position) => {
    const share = remaining / (order.length - position);
    out[item.index] = Math.min(item.width, share);
    remaining -= out[item.index];
  });
  return out;
}

function table(canvas: Canvas, view: ReportTable, snapshot: ReportSnapshot): void {
  const columns = view.columns.slice(0, PDF_COLUMNS);
  const rows = view.rows.slice(0, PDF_ROWS);
  const size = 7.5;
  const pad = 4;
  const rowHeight = 13;
  const headHeight = 16;
  const sample = rows.slice(0, 40);
  const natural = columns.map((column, index) =>
    Math.min(220, Math.max(28, widthOf(pdfText(column.label), 'bold', size), ...sample.map((row) => widthOf(pdfText((row[index]?.t ?? '').slice(0, 120)), 'regular', size))) + pad * 2),
  );
  const widths = columnWidths(natural, WIDTH);
  const drawHeader = () => {
    canvas.rect(LEFT, canvas.y, WIDTH, headHeight, HEAD);
    let x = LEFT;
    columns.forEach((column, index) => {
      const label = clip(pdfText(column.label), 'bold', size, widths[index] - pad * 2);
      canvas.text(column.type === 'number' ? x + widths[index] - pad - widthOf(label, 'bold', size) : x + pad, canvas.y + 10.5, label, 'bold', size, INK);
      x += widths[index];
    });
    canvas.y += headHeight;
  };
  canvas.room(headHeight + rowHeight * Math.min(3, Math.max(1, rows.length)));
  drawHeader();
  rows.forEach((row, rowIndex) => {
    if (canvas.y + rowHeight > BOTTOM) {
      canvas.addPage();
      drawHeader();
    }
    if (rowIndex % 2 === 1) canvas.rect(LEFT, canvas.y, WIDTH, rowHeight, ZEBRA);
    let x = LEFT;
    columns.forEach((column, index) => {
      const cell = row[index];
      const line = clip(pdfText(cell?.t ?? ''), 'regular', size, widths[index] - pad * 2);
      canvas.text(column.type === 'number' ? x + widths[index] - pad - widthOf(line, 'regular', size) : x + pad, canvas.y + 9, line, 'regular', size, cell?.v === null ? FAINT : INK);
      x += widths[index];
    });
    canvas.y += rowHeight;
  });
  canvas.line(LEFT, canvas.y, RIGHT, canvas.y, RULE, 0.6);
  canvas.y += 5;
  const count = (value: number) => value.toLocaleString(snapshot.numberLocale);
  if (view.total > rows.length) note(canvas, fillText(snapshot.text.rows, { shown: count(rows.length), total: count(view.total) }));
  if (view.columns.length > columns.length) note(canvas, fillText(snapshot.text.columns, { count: count(view.columns.length - columns.length) }));
}

function leadHeight(item: ReportBlock): number {
  if (item.error) return 40;
  if (item.value) return 70;
  if (item.chart) return 180;
  if (item.table) return 70;
  return 40;
}

function block(canvas: Canvas, item: ReportBlock, snapshot: ReportSnapshot): void {
  const titles = wrap(item.title, 'bold', 12, WIDTH, 2);
  canvas.room(titles.length * 15 + (item.subtitle ? 12 : 0) + 6 + leadHeight(item));
  for (const line of titles) {
    canvas.text(LEFT, canvas.y + 11, line, 'bold', 12, INK);
    canvas.y += 15;
  }
  if (item.subtitle) {
    canvas.text(LEFT, canvas.y + 8, clip(pdfText(item.subtitle), 'regular', 8, WIDTH), 'regular', 8, MUTED);
    canvas.y += 12;
  }
  canvas.y += 6;
  if (item.error) errorBox(canvas, item.error);
  else {
    if (item.value) valueRow(canvas, item.value);
    if (item.progress) progress(canvas, item.progress);
    if (item.facts?.length) factsGrid(canvas, item.facts);
    if (item.chart) chart(canvas, item.chart);
    if (item.table) table(canvas, item.table, snapshot);
    if (item.paragraphs?.length) paragraphs(canvas, item.paragraphs);
  }
  if (item.note) note(canvas, item.note);
  canvas.y += 10;
  canvas.room(14);
  canvas.line(LEFT, canvas.y, RIGHT, canvas.y, RULE, 0.4);
  canvas.y += 16;
}

function footers(canvas: Canvas, snapshot: ReportSnapshot): void {
  const total = canvas.pages.length;
  const left = clip(pdfText(`${snapshot.title} · ${snapshot.generatedLabel}`), 'regular', 7.5, WIDTH * 0.72);
  canvas.pages.forEach((ops, index) => {
    const page = pdfText(fillText(snapshot.text.page, { page: index + 1, pages: total }));
    ops.push(`${rgb(RULE)} RG 0.5 w ${num(LEFT)} 46 m ${num(RIGHT)} 46 l S`);
    ops.push(`BT /F1 7.5 Tf ${rgb(MUTED)} rg ${num(LEFT)} 32 Td (${escape(left)}) Tj ET`);
    ops.push(`BT /F1 7.5 Tf ${rgb(MUTED)} rg ${num(RIGHT - widthOf(page, 'regular', 7.5))} 32 Td (${escape(page)}) Tj ET`);
  });
}

function utf16(text: string): string {
  let out = 'FEFF';
  for (let index = 0; index < text.length; index += 1) out += text.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase();
  return `<${out}>`;
}

function pdfDate(at: number): string {
  return `D:${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;
}

function assemble(pages: string[][], info: { title: string; author: string; at: number }): Buffer {
  const objects: Buffer[] = [];
  const add = (body: Buffer | string) => {
    objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
    return objects.length;
  };
  const catalog = add('');
  const tree = add('');
  const encoding = add('<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >>');
  const regular = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding ${encoding} 0 R >>`);
  const bold = add(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding ${encoding} 0 R >>`);
  const kids: number[] = [];
  for (const ops of pages) {
    const content = deflateSync(Buffer.from(ops.join('\n'), 'latin1'));
    const stream = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')]));
    kids.push(add(`<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${tree} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`, 'latin1');
  objects[tree - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`, 'latin1');
  const meta = add(`<< /Title ${utf16(info.title)} /Author ${utf16(info.author)} /Producer ${utf16('wizmoni')} /CreationDate (${pdfDate(info.at)}) >>`);
  const head = Buffer.from('%PDF-1.4\n%âãÏÓ\n', 'latin1');
  const parts: Buffer[] = [head];
  const offsets: number[] = [];
  let offset = head.length;
  objects.forEach((body, index) => {
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    offsets.push(offset);
    parts.push(chunk);
    offset += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((value) => `${String(value).padStart(10, '0')} 00000 n \n`).join('')}`;
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${meta} 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return Buffer.concat([...parts, Buffer.from(xref + trailer, 'latin1')]);
}

export function pdfReport(snapshot: ReportSnapshot): Buffer {
  const canvas = new Canvas({ title: snapshot.title, brand: snapshot.brand });
  header(canvas, snapshot);
  if (!snapshot.blocks.length) paragraphs(canvas, [snapshot.text.empty], 10, MUTED);
  for (let index = 0; index < snapshot.blocks.length; ) {
    if (isCard(snapshot.blocks[index])) {
      const group: ReportBlock[] = [];
      while (index < snapshot.blocks.length && group.length < 3 && isCard(snapshot.blocks[index])) group.push(snapshot.blocks[index++]);
      cards(canvas, group);
    } else block(canvas, snapshot.blocks[index++], snapshot);
  }
  footers(canvas, snapshot);
  return assemble(canvas.pages, { title: snapshot.title, author: snapshot.brand, at: snapshot.generatedAt });
}
