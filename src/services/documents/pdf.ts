import type { DocumentBlock, DocumentFact, DocumentSpec, DocumentTone } from '@/core/documents/model';
import { NOTE_TONES, TONE_COLOURS, figureOf } from '@/core/documents/model';
import { chartDrawing } from '@/core/drawing/chart';
import type { Drawing } from '@/core/drawing/shapes';
import { PAPER, ellipse, polygon } from '@/core/drawing/shapes';
import type { Align, Block, Inline, ListItem } from '@/core/markdown/parse';
import { inlineText } from '@/core/markdown/parse';
import { fillText } from '@/core/reports/model';
import { pdfImage } from './images';
import { PdfCanvas } from './pdf-canvas';
import type { Line, TextLook } from './pdf-lines';
import { codeLines, drawLine, linesOf, oneLine, tableLayout, textLines } from './pdf-lines';
import { textSize } from './pdf-text';

const PAGE = { width: 595.28, height: 841.89 };
const LEFT = 48;
const WIDTH = PAGE.width - LEFT * 2;
const TOP = 52;
const RUNNING_TOP = 66;
const BOTTOM = PAGE.height - 60;
const LEADING = 1.46;
const PX = 0.75;
const HEADINGS = [17, 14, 11.8, 10.6, 10, 10] as const;
const ABOVE = [20, 17, 13, 10, 9, 9] as const;

interface Area {
  x: number;
  width: number;
  look: TextLook;
  depth: number;
  lists: number;
}

interface Heading {
  text: string;
  level: number;
  page: number;
  y: number;
}

const BODY: TextLook = { face: 'regular', size: 10, color: PAPER.ink };
const PLAIN: Area = { x: LEFT, width: WIDTH, look: BODY, depth: 0, lists: 0 };
const bold = (look: TextLook, changes: Partial<TextLook> = {}): TextLook => ({ ...look, face: 'bold', ...changes });
const cellText = (text: string): Inline[] => (text ? [{ kind: 'text', text }] : []);

const isLabel = (block: DocumentBlock | undefined) => block?.kind === 'paragraph' && block.children.length === 1 && (block.children[0].kind === 'strong' || block.children[0].kind === 'em');

class Writer {
  readonly canvas = new PdfCanvas(PAGE.width, PAGE.height);
  readonly headings: Heading[] = [];
  private y = TOP;

  constructor(
    private readonly spec: DocumentSpec,
    private readonly known: readonly Heading[],
  ) {
    this.newPage();
  }

  private get top(): number {
    return this.canvas.pages.length === 1 ? TOP : RUNNING_TOP;
  }

  private newPage(): void {
    this.canvas.addPage();
    if (this.canvas.pages.length > 1) {
      const brand = oneLine(this.spec.brand, { face: 'regular', size: 8, color: PAPER.faint }, WIDTH * 0.3);
      drawLine(this.canvas, oneLine(this.spec.title, { face: 'bold', size: 8, color: PAPER.body }, WIDTH * 0.66), LEFT, 36);
      drawLine(this.canvas, brand, LEFT, 36, 'right', WIDTH);
      this.canvas.line(LEFT, 44, LEFT + WIDTH, 44, PAPER.line, 0.6);
      this.canvas.page.body = this.canvas.page.ops.length;
    }
    this.y = this.top;
  }

  private room(height: number): void {
    if (this.y + height > BOTTOM && this.y > this.top + 0.5) this.newPage();
  }

  private space(height: number): void {
    if (this.y > this.top + 0.5) this.y += height;
  }

  private framed(pad: number, paint: (y: number, height: number) => void, body: () => void): void {
    const page = this.canvas.pages.length - 1;
    const from = this.canvas.page.ops.length;
    const start = this.y;
    this.y += pad;
    body();
    this.y += pad;
    const last = this.canvas.pages.length - 1;
    const drawn = last === page || this.canvas.pages[page].ops.length > from;
    for (let index = drawn ? page : page + 1; index <= last; index += 1) {
      const y = index === page ? start : RUNNING_TOP;
      const end = index === last ? this.y : BOTTOM + 6;
      if (end > y) this.canvas.behind(index, index === page ? from : this.canvas.pages[index].body, () => paint(y, end - y));
    }
  }

  private lines(lines: readonly Line[], area: Area, leading = area.look.size * LEADING, align: Align = null): void {
    for (const line of lines) {
      this.room(leading);
      drawLine(this.canvas, line, area.x, this.y + leading * 0.72, align, area.width);
      this.y += leading;
    }
  }

  cover(): void {
    const { spec, canvas } = this;
    canvas.rect(0, 0, PAGE.width, 6, { fill: PAPER.accent });
    drawLine(canvas, oneLine(spec.brand, { face: 'bold', size: 9.5, color: PAPER.accent }, WIDTH), LEFT, this.y + 4);
    this.y += 16;
    this.lines(textLines(spec.title, { face: 'bold', size: 22, color: PAPER.ink }, WIDTH, 4), { ...PLAIN, look: { face: 'bold', size: 22, color: PAPER.ink } }, 27);
    if (spec.subtitle) {
      this.y += 3;
      this.lines(textLines(spec.subtitle, { face: 'regular', size: 11, color: PAPER.body }, WIDTH, 6), { ...PLAIN, look: { face: 'regular', size: 11, color: PAPER.body } });
    }
    this.y += 8;
    this.facts(spec.facts);
    canvas.line(LEFT, this.y + 2, LEFT + WIDTH, this.y + 2, PAPER.accent, 1.2);
    this.y += 20;
  }

  private facts(facts: readonly DocumentFact[]): void {
    if (!facts.length) return;
    const label: TextLook = { face: 'bold', size: 8.4, color: PAPER.faint };
    const room = Math.min(150, Math.max(...facts.map((fact) => textSize(fact.label, 'bold', 8.4))) + 14);
    for (const fact of facts) {
      const value = textLines(fact.value, { face: 'regular', size: 9.2, color: fact.tone ? TONE_COLOURS[fact.tone].strong : PAPER.ink }, WIDTH - room, 4);
      this.room(value.length * 13);
      drawLine(this.canvas, oneLine(fact.label, label, room - 8), LEFT, this.y + 9);
      for (const line of value) {
        drawLine(this.canvas, line, LEFT + room, this.y + 9);
        this.y += 13;
      }
      this.y += 1.5;
    }
    this.y += 4;
  }

  contents(list: readonly { text: string; level: number }[]): void {
    this.lines([oneLine(this.spec.words.contents, { face: 'bold', size: 13, color: PAPER.ink }, WIDTH)], { ...PLAIN, look: { face: 'bold', size: 13, color: PAPER.ink } }, 22);
    const highest = Math.min(...list.map((item) => item.level));
    list.forEach((item, index) => {
      const known = this.known[index];
      const deep = item.level > highest;
      const look: TextLook = { face: deep ? 'regular' : 'bold', size: deep ? 9.4 : 10, color: deep ? PAPER.body : PAPER.ink };
      const x = LEFT + (item.level - highest) * 14;
      const height = deep ? 14.5 : 18;
      this.room(height);
      const number = known ? String(known.page + 1) : '00';
      const page = oneLine(number, { ...look, face: 'regular' }, 40);
      const title = oneLine(item.text, look, WIDTH - (x - LEFT) - 50);
      const baseline = this.y + height * 0.72;
      drawLine(this.canvas, title, x, baseline);
      drawLine(this.canvas, page, LEFT, baseline, 'right', WIDTH);
      this.canvas.steps([['M', x + title.width + 6, baseline - 2], ['L', LEFT + WIDTH - page.width - 6, baseline - 2]], { stroke: PAPER.strong, weight: 0.5, dash: [0.5, 3] });
      if (known) this.canvas.jump(x, this.y, LEFT + WIDTH - x, height, known.page, known.y);
      this.y += height;
    });
    this.y += 10;
    this.newPage();
  }

  blocks(blocks: readonly DocumentBlock[], area: Area, gap = 8): void {
    blocks.forEach((block, index) => {
      if (index) this.space(block.kind === 'heading' ? ABOVE[block.level - 1] - (blocks[index - 1].kind === 'heading' ? 6 : 0) : gap);
      if (isLabel(block) && !isLabel(blocks[index - 1])) this.keepWithNext(blocks.slice(index), area, gap);
      this.block(block, area, blocks[index + 1]);
    });
  }

  private keepWithNext(blocks: readonly DocumentBlock[], area: Area, gap: number): void {
    const after = blocks.findIndex((block) => !isLabel(block));
    if (after < 0) return;
    this.room(after * (area.look.size * LEADING + gap) + this.opening(blocks[after], area));
  }

  private opening(block: DocumentBlock | { kind: 'panel'; blocks: readonly DocumentBlock[] }, area: Area): number {
    const leading = area.look.size * LEADING;
    if (block.kind === 'code') return Math.min(block.code.split('\n').length, 4) * 12 + 18;
    if (block.kind === 'paragraph' || block.kind === 'list') return leading * 2;
    if (block.kind !== 'panel' && block.kind !== 'quote') return 56;
    const [first] = block.blocks;
    const lines = first?.kind === 'paragraph' ? linesOf(first.children, area.look, area.width - 26).length : 2;
    return 40 + (lines <= 8 ? lines : 3) * leading;
  }

  private block(block: DocumentBlock, area: Area, next?: DocumentBlock): void {
    switch (block.kind) {
      case 'heading':
        return this.heading(block.level, block.children, area, next);
      case 'paragraph': {
        const [only] = block.children;
        const picture = block.children.length === 1 && only.kind === 'image' ? /^data:image\/[a-z]+;base64,(.+)$/.exec(only.src) : null;
        if (picture && only.kind === 'image') return this.image(only.alt, picture[1], area);
        const lines = linesOf(block.children, area.look, area.width);
        if (lines.length > 1 && lines.length < 4) this.room(lines.length * area.look.size * LEADING);
        return this.lines(lines, area);
      }
      case 'rule':
        this.room(8);
        this.canvas.line(area.x, this.y + 4, area.x + area.width, this.y + 4, PAPER.line, 0.8);
        this.y += 8;
        return;
      case 'list':
        return this.list(block, area);
      case 'quote':
        return this.quote(block, area);
      case 'table':
        return this.table(block.head, block.rows, block.align, area);
      case 'code':
        return this.code(block.lang, block.code, area);
      case 'cards':
        return this.cards(block.items, area);
      case 'panel':
        return this.panel(block, area);
      case 'chart':
        return this.drawing(chartDrawing(block.spec, { width: area.width / PX, locale: this.spec.locale, rest: this.spec.words.other }), area);
      case 'meter':
        return this.meter(block, area);
      case 'image':
        return this.image(block.name, block.data, area);
      case 'page':
        if (this.y > this.top + 0.5) this.newPage();
        return;
    }
  }

  private heading(level: number, children: readonly Inline[], area: Area, next?: DocumentBlock): void {
    const size = HEADINGS[level - 1] * (area.depth ? 0.9 : 1);
    const lines = linesOf(children, { face: 'bold', size, color: PAPER.ink }, area.width);
    const leading = size * 1.28;
    this.room(lines.length * leading + (next?.kind === 'table' || next?.kind === 'code' ? 60 : 36));
    if (!area.depth && level <= 3) {
      const text = inlineText(children).trim();
      if (level <= 2) this.headings.push({ text, level, page: this.canvas.pages.length - 1, y: this.y - 4 });
      this.canvas.bookmark(level, text, this.y - 4);
    }
    this.lines(lines, area, leading);
    if (level === 1 && !area.depth) {
      this.canvas.line(area.x, this.y + 3, area.x + area.width, this.y + 3, PAPER.line, 0.8);
      this.y += 6;
    }
    this.y += level <= 2 ? 1 : 0;
  }

  private list(block: Extract<Block, { kind: 'list' }>, area: Area): void {
    const number = (index: number) => `${block.start + index}.`;
    const indent = block.ordered ? Math.max(16, textSize(number(block.items.length - 1), 'regular', area.look.size) + 7) : 14;
    block.items.forEach((item, index) => {
      if (index) this.y += block.loose ? 5 : 2;
      this.item(item, block.ordered ? number(index) : null, { ...area, x: area.x + indent, width: area.width - indent, depth: area.depth + 1, lists: area.lists + 1 }, indent);
    });
  }

  private item(item: ListItem, number: string | null, area: Area, indent: number): void {
    const { size, color } = area.look;
    const [first] = item.blocks;
    const lines = first?.kind === 'paragraph' ? linesOf(first.children, area.look, area.width).length : 1;
    this.room((lines < 4 ? lines : 1) * size * LEADING);
    const middle = this.y + size * LEADING * 0.72 - size * 0.34;
    const x = area.x - indent;
    if (item.checked !== null) {
      this.canvas.rect(x + 1, middle - 4, 8, 8, { stroke: item.checked ? PAPER.ok : PAPER.strong, fill: item.checked ? PAPER.okSoft : undefined, weight: 0.8, r: 1.5 });
      if (item.checked) this.canvas.steps(polygon([[x + 2.8, middle + 0.2], [x + 4.4, middle + 2], [x + 7.4, middle - 2]], false), { stroke: PAPER.ok, weight: 1.1 });
    } else if (number) drawLine(this.canvas, oneLine(number, area.look, indent), x, this.y + size * LEADING * 0.72);
    else if (area.lists % 3 === 2) this.canvas.steps(ellipse(x + 5, middle, 1.7, 1.7), { stroke: color, weight: 0.8 });
    else if (area.lists % 3 === 0) this.canvas.rect(x + 3.4, middle - 1.6, 3.2, 3.2, { fill: color });
    else this.canvas.steps(ellipse(x + 5, middle, 1.7, 1.7), { fill: color });
    if (item.blocks.length) this.blocks(item.blocks, area, 5);
    else this.y += size * LEADING;
  }

  private quote(block: Extract<Block, { kind: 'quote' }>, area: Area): void {
    if (block.tone) return this.panel({ kind: 'panel', tone: NOTE_TONES[block.tone], tag: this.spec.words.notes[block.tone], title: '', blocks: block.blocks }, area);
    this.framed(1, (y, height) => this.canvas.rect(area.x, y, 2.4, height, { fill: PAPER.strong }), () => this.blocks(block.blocks, { ...area, x: area.x + 13, width: area.width - 13, look: { ...area.look, color: PAPER.body }, depth: area.depth + 1 }, 6));
  }

  private panel(block: { tone: DocumentTone; tag: string; title: string; blocks: readonly DocumentBlock[]; kind: 'panel' }, area: Area): void {
    const tone = TONE_COLOURS[block.tone];
    const inner: Area = { ...area, x: area.x + 14, width: area.width - 26, depth: area.depth + 1 };
    this.room(this.opening(block, area));
    this.framed(
      9,
      (y, height) => {
        this.canvas.rect(area.x, y, area.width, height, { fill: tone.soft });
        this.canvas.rect(area.x, y, 3, height, { fill: tone.strong });
      },
      () => {
        if (block.tag || block.title) {
          const tag = block.tag ? oneLine(block.tag, { face: 'bold', size: 8, color: block.title ? PAPER.back : tone.strong }, 170) : null;
          const chip = tag && block.title ? tag.width + 12 : 0;
          const title = block.title ? textLines(block.title, bold(area.look, { size: 10.6 }), inner.width - chip - (chip ? 8 : 0), 3) : [];
          this.room(16 * Math.max(1, title.length) + 20);
          if (tag && block.title) {
            this.canvas.rect(inner.x, this.y, chip, 13.5, { fill: tone.strong, r: 3 });
            drawLine(this.canvas, tag, inner.x + 6, this.y + 9.6);
          } else if (tag) drawLine(this.canvas, { ...tag }, inner.x, this.y + 10);
          title.forEach((line, index) => drawLine(this.canvas, line, inner.x + chip + (chip ? 8 : 0), this.y + 10.4 + index * 14.5));
          this.y += Math.max(1, title.length) * 14.5 + (block.blocks.length ? 4 : 0);
        }
        this.blocks(block.blocks, inner, 6);
      },
    );
  }

  private cards(items: readonly DocumentFact[], area: Area): void {
    const gap = 9;
    const columns = Math.max(1, Math.min(items.length <= 5 ? items.length : 4, Math.floor((area.width + gap) / (items.length === 5 ? 98 : 110))));
    const width = (area.width - gap * (columns - 1)) / columns;
    for (let from = 0; from < items.length; from += columns) {
      const row = items.slice(from, from + columns).map((item) => ({ item, value: textLines(item.value, { face: 'bold', size: 15, color: item.tone ? TONE_COLOURS[item.tone].strong : PAPER.ink }, width - 18, 2) }));
      const height = 28 + Math.max(...row.map((card) => card.value.length)) * 18;
      this.room(height + 4);
      row.forEach(({ item, value }, index) => {
        const x = area.x + index * (width + gap);
        this.canvas.rect(x, this.y, width, height, { fill: PAPER.soft, stroke: PAPER.line, weight: 0.6, r: 4 });
        if (item.tone && item.tone !== 'plain') this.canvas.rect(x + 0.3, this.y + 5, 2.6, height - 10, { fill: TONE_COLOURS[item.tone].strong });
        drawLine(this.canvas, oneLine(item.label, { face: 'regular', size: 8, color: PAPER.faint }, width - 18), x + 10, this.y + 15);
        value.forEach((line, at) => drawLine(this.canvas, line, x + 10, this.y + 34 + at * 18));
      });
      this.y += height + (from + columns < items.length ? gap : 0);
    }
  }

  private meter(block: { label: string; value: string; share: number; tone: DocumentTone }, area: Area): void {
    this.room(28);
    drawLine(this.canvas, oneLine(block.label, { ...area.look, size: 9.2 }, area.width * 0.7), area.x, this.y + 9);
    drawLine(this.canvas, oneLine(block.value, bold(area.look, { size: 9.2 }), area.width * 0.3), area.x, this.y + 9, 'right', area.width);
    this.canvas.rect(area.x, this.y + 14, area.width, 6, { fill: PAPER.line, r: 3 });
    const share = Math.min(1, Math.max(0, block.share));
    if (share > 0) this.canvas.rect(area.x, this.y + 14, Math.max(6, area.width * share), 6, { fill: TONE_COLOURS[block.tone].strong, r: 3 });
    this.y += 24;
  }

  private code(lang: string, code: string, area: Area): void {
    const figure = figureOf(lang, code, { locale: this.spec.locale, words: this.spec.words, width: area.width / PX });
    if (figure?.kind === 'drawing') return this.drawing(figure.drawing, area);
    if (figure?.kind === 'table') return this.table((figure.rows[0] ?? []).map(cellText), figure.rows.slice(1).map((row) => row.map(cellText)), [], area);
    if (figure?.kind === 'svg') return this.note(`${this.spec.words.picture}${figure.title ? `: ${figure.title}` : ''}`, area);
    const size = 8.2;
    const leading = size * 1.42;
    const lines = codeLines(code, lang, size, area.width - 20);
    this.room(Math.min(lines.length, 4) * leading + 18);
    this.framed(
      7,
      (y, height) => this.canvas.rect(area.x, y, area.width, height, { fill: PAPER.soft, stroke: PAPER.line, weight: 0.6, r: 4 }),
      () => {
        for (const line of lines) {
          this.room(leading);
          if (line.tint) this.canvas.rect(area.x + 0.5, this.y, area.width - 1, leading, { fill: line.tint });
          drawLine(this.canvas, line, area.x + 10, this.y + leading * 0.74);
          this.y += leading;
        }
      },
    );
  }

  private note(text: string, area: Area): void {
    this.room(34);
    this.canvas.rect(area.x, this.y, area.width, 30, { fill: PAPER.soft, stroke: PAPER.line, weight: 0.6, dash: [3, 3] });
    drawLine(this.canvas, oneLine(text, { face: 'italic', size: 9, color: PAPER.faint }, area.width - 20), area.x, this.y + 18.5, 'center', area.width);
    this.y += 30;
  }

  private drawing(drawing: Drawing, area: Area): void {
    const most = BOTTOM - RUNNING_TOP - 10;
    const scale = Math.min(PX, area.width / drawing.width, most / drawing.height);
    const height = drawing.height * scale;
    this.room(height + 6);
    this.canvas.drawing(drawing, area.x + (area.width - drawing.width * scale) / 2, this.y + 2, scale);
    this.y += height + 6;
  }

  private image(name: string, data: string, area: Area): void {
    const image = pdfImage(Buffer.from(data, 'base64'));
    if (!image) return this.note(`${this.spec.words.picture}${name ? `: ${name}` : ''}`, area);
    const scale = Math.min(PX, area.width / image.width, 460 / image.height);
    const [w, h] = [image.width * scale, image.height * scale];
    this.room(h + 6);
    this.canvas.image(image, area.x + (area.width - w) / 2, this.y + 2, w, h);
    this.y += h + 6;
  }

  private table(head: readonly Inline[][], rows: readonly Inline[][][], align: readonly Align[], area: Area): void {
    const pad = 5.5;
    const table = tableLayout(head, rows, area.width, 9, pad);
    const leading = table.size * 1.36;
    const heightOf = (cells: readonly Line[][]) => Math.max(1, ...cells.map((cell) => cell.length)) * leading + 7;
    const cells = (row: readonly Line[][], from: number, count: number) => {
      let x = area.x;
      row.forEach((lines, column) => {
        lines.slice(from, from + count).forEach((line, index) => drawLine(this.canvas, line, x + pad, this.y + 3.5 + index * leading + leading * 0.74, align[column] ?? null, table.widths[column] - pad * 2));
        x += table.widths[column];
      });
    };
    const header = () => {
      if (!table.head) return;
      const height = heightOf(table.head);
      this.canvas.rect(area.x, this.y, area.width, height, { fill: '#e9eef7' });
      cells(table.head, 0, Number.POSITIVE_INFINITY);
      this.y += height;
    };
    const first = table.rows[0] ? Math.min(heightOf(table.rows[0]), 80) : 0;
    this.room((table.head ? heightOf(table.head) : 0) + first);
    header();
    table.rows.forEach((row, index) => {
      const height = heightOf(row);
      if (this.y + height > BOTTOM && height < (BOTTOM - RUNNING_TOP) * 0.5) {
        this.newPage();
        header();
      }
      const total = Math.max(1, ...row.map((cell) => cell.length));
      for (let from = 0; from < total; ) {
        const fits = Math.max(1, Math.floor((BOTTOM - this.y - 7) / leading));
        const count = Math.min(total - from, fits);
        const part = count * leading + 7;
        if (index % 2) this.canvas.rect(area.x, this.y, area.width, part, { fill: '#f8fafd' });
        cells(row, from, count);
        this.y += part;
        from += count;
        if (from < total) {
          this.newPage();
          header();
        }
      }
      this.canvas.line(area.x, this.y, area.x + area.width, this.y, PAPER.line, 0.5);
    });
    this.y += 4;
  }

  finish(): Buffer {
    const { spec, canvas } = this;
    const total = canvas.pages.length;
    const look: TextLook = { face: 'regular', size: 8, color: PAPER.faint };
    canvas.pages.forEach((_, index) => {
      canvas.behind(index, canvas.pages[index].ops.length, () => {
        canvas.line(LEFT, PAGE.height - 44, LEFT + WIDTH, PAGE.height - 44, PAPER.line, 0.6);
        drawLine(canvas, oneLine([spec.title, spec.madeAt].filter(Boolean).join(' · '), look, WIDTH * 0.74), LEFT, PAGE.height - 30);
        drawLine(canvas, oneLine(fillText(spec.words.page, { page: index + 1, pages: total }), look, WIDTH * 0.24), LEFT, PAGE.height - 30, 'right', WIDTH);
      });
    });
    return canvas.finish({ title: spec.title, author: spec.brand, language: spec.locale, at: spec.at });
  }
}

function write(spec: DocumentSpec, known: readonly Heading[], list: readonly { text: string; level: number }[]): Writer {
  const writer = new Writer(spec, known);
  writer.cover();
  if (list.length) writer.contents(list);
  writer.blocks(spec.blocks, PLAIN);
  return writer;
}

/** The document as a PDF; with contents it is laid out twice, so the page numbers in the list are the real ones. */
export function pdfDocument(spec: DocumentSpec): Buffer {
  const first = write(spec, [], []);
  if (!spec.contents || first.headings.length < 2) return first.finish();
  const draft = write(spec, [], first.headings);
  return write(spec, draft.headings, first.headings).finish();
}
