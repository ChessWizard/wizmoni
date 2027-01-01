import type { DocumentWords } from '@/core/documents/model';
import { NOTE_TONES, TONE_COLOURS, figureOf } from '@/core/documents/model';
import type { Slide, SlideText } from '@/core/documents/slides';
import type { Drawing } from '@/core/drawing/shapes';
import { PAPER } from '@/core/drawing/shapes';
import type { Align, Block, Inline } from '@/core/markdown/parse';
import { readImage } from '@/core/files/model';
import type { Line, TableLayout, TextLook } from './pdf-lines';
import { codeLines, linesOf, tableLayout } from './pdf-lines';

export const SLIDE = { width: 960, height: 540, side: 48, top: 112, bottom: 492 } as const;
const WIDTH = SLIDE.width - SLIDE.side * 2;
const ROOM = SLIDE.bottom - SLIDE.top;
const SIZES = [22, 20, 18, 16, 14.5, 13, 12] as const;
const READABLE = 14.5;
const GAP = 14;
export const LEAD = 1.3;

export interface SlidePara {
  inlines: Inline[];
  look: TextLook;
  indent: number;
  mark: string;
  markColor: string;
  number: number | null;
  lines: Line[];
  after: number;
}

export type SlideItem =
  | { kind: 'text'; x: number; y: number; w: number; h: number; paras: SlidePara[]; tone?: { strong: string; soft: string } }
  | { kind: 'code'; x: number; y: number; w: number; h: number; size: number; lines: Line[] }
  | { kind: 'table'; x: number; y: number; w: number; h: number; layout: TableLayout; head: Inline[][]; rows: Inline[][][]; align: readonly Align[]; pad: number }
  | { kind: 'drawing'; x: number; y: number; w: number; h: number; drawing: Drawing }
  | { kind: 'image'; x: number; y: number; w: number; h: number; name: string; data: Buffer };

export interface SlidePage {
  look: Slide['look'];
  title: Inline[];
  subtitle: Inline[];
  items: SlideItem[];
  notes: string;
}

export interface Deck {
  title: string;
  brand: string;
  madeAt: string;
  at: number;
  locale: string;
  words: DocumentWords;
  pages: SlidePage[];
}

export type DeckInfo = Omit<Deck, 'title' | 'pages'>;

const paraHeight = (para: SlidePara) => para.lines.length * para.look.size * LEAD + para.after;
const textHeight = (paras: readonly SlidePara[]) => paras.reduce((sum, para) => sum + paraHeight(para), 0) - (paras.at(-1)?.after ?? 0);
export const rowHeight = (cells: readonly Line[][], size: number, pad: number) => Math.max(1, ...cells.map((lines) => lines.length)) * size * LEAD + pad * 1.6;
const codeHeight = (lines: number, size: number) => lines * size * 1.36 + 24;

function parasOf(blocks: readonly Block[], size: number, width: number, indent = 0, depth = 0, color: string = PAPER.ink): SlidePara[] {
  const look: TextLook = { face: 'regular', size, color };
  const make = (inlines: Inline[], changes: Partial<SlidePara> = {}): SlidePara => {
    const own = { ...look, ...changes.look };
    const at = changes.indent ?? indent;
    return { inlines, indent: at, mark: '', markColor: PAPER.accent, number: null, after: size * 0.5, ...changes, look: own, lines: linesOf(inlines, own, width - at) };
  };
  return blocks.flatMap((block): SlidePara[] => {
    switch (block.kind) {
      case 'heading':
        return [make(block.children, { look: { face: 'bold', size: size * (block.level <= 3 ? 1.08 : 1), color: PAPER.accent }, after: size * 0.3 })];
      case 'paragraph':
        return [make(block.children)];
      case 'list': {
        const inner = indent + size * (block.ordered ? 1.5 : 1.15);
        return block.items.flatMap((item, index) => {
          const [first, ...rest] = item.blocks;
          const lead = first?.kind === 'paragraph' ? first.children : [];
          const mark = item.checked === null ? (block.ordered ? `${block.start + index}.` : ['•', '–', '•'][depth % 3]) : item.checked ? '✔' : '□';
          const para = make(lead, { indent: inner, mark, number: item.checked === null && block.ordered ? block.start + index : null, markColor: item.checked === null ? PAPER.accent : item.checked ? PAPER.ok : PAPER.faint, after: size * (block.loose ? 0.5 : 0.32) });
          return [para, ...parasOf(first?.kind === 'paragraph' ? rest : item.blocks, Math.max(11, size - 1), width, inner, depth + 1, color)];
        });
      }
      case 'quote':
        return parasOf(block.blocks, size, width, indent + size, depth, PAPER.body).map((para) => ({ ...para, look: { ...para.look, face: para.look.face === 'regular' ? ('italic' as const) : para.look.face } })).map((para) => ({ ...para, lines: linesOf(para.inlines, para.look, width - para.indent) }));
      case 'code':
        return block.code.replace(/\n+$/, '').split('\n').map((line) => make([{ kind: 'text', text: line || ' ' }], { look: { face: 'mono', size: size * 0.82, color: PAPER.ink }, after: 0 }));
      case 'table':
        return [block.head, ...block.rows].map((row) => make(row.flatMap((cell, index): Inline[] => [...(index ? [{ kind: 'text' as const, text: '  |  ' }] : []), ...cell])));
      case 'rule':
        return [];
    }
  });
}

const isText = (block: Block) => block.kind === 'heading' || block.kind === 'paragraph' || block.kind === 'list' || (block.kind === 'quote' && !block.tone);

class Layout {
  constructor(private readonly info: DeckInfo) {}

  items(blocks: readonly Block[], size: number, width: number): SlideItem[] {
    const items: SlideItem[] = [];
    let run: Block[] = [];
    const flush = () => {
      if (!run.length) return;
      const paras = parasOf(run, size, width);
      items.push({ kind: 'text', x: 0, y: 0, w: width, h: textHeight(paras), paras });
      run = [];
    };
    for (const block of blocks) {
      const picture = this.picture(block);
      if (!picture && isText(block)) {
        run.push(block);
        continue;
      }
      flush();
      if (picture) items.push(picture);
      else items.push(...this.other(block, size, width));
    }
    flush();
    return items;
  }

  picture(block: Block, width = WIDTH): SlideItem | null {
    if (block.kind === 'code') {
      const figure = figureOf(block.lang, block.code, { locale: this.info.locale, words: this.info.words, width: Math.min(700, width) });
      return figure?.kind === 'drawing' ? { kind: 'drawing', x: 0, y: 0, w: figure.drawing.width, h: figure.drawing.height, drawing: figure.drawing } : null;
    }
    if (block.kind !== 'paragraph' || block.children.length !== 1 || block.children[0].kind !== 'image') return null;
    const [{ src, alt }] = block.children;
    const data = /^data:image\/[a-z]+;base64,(.+)$/.exec(src)?.[1];
    const bytes = data ? Buffer.from(data, 'base64') : null;
    const facts = bytes ? readImage(bytes) : null;
    return bytes && facts && facts.mediaType !== 'image/webp' ? { kind: 'image', x: 0, y: 0, w: facts.width, h: facts.height, name: alt, data: bytes } : null;
  }

  private other(block: Block, size: number, width: number): SlideItem[] {
    if (block.kind === 'quote' && block.tone) {
      const tone = TONE_COLOURS[NOTE_TONES[block.tone]];
      const label: Block = { kind: 'paragraph', children: [{ kind: 'strong', children: [{ kind: 'text', text: this.info.words.notes[block.tone] }] }] };
      const paras = [...parasOf([label], size * 0.8, width - 36, 0, 0, tone.strong).map((para) => ({ ...para, after: 3 })), ...parasOf(block.blocks, size, width - 36)];
      return [{ kind: 'text', x: 0, y: 0, w: width, h: textHeight(paras) + 22, paras, tone }];
    }
    if (block.kind === 'table') return [this.table(block.head, block.rows, block.align, size, width)];
    if (block.kind === 'code') {
      const figure = figureOf(block.lang, block.code, { locale: this.info.locale, words: this.info.words });
      const cells = (text: string): Inline[] => (text ? [{ kind: 'text', text }] : []);
      if (figure?.kind === 'table') return [this.table((figure.rows[0] ?? []).map(cells), figure.rows.slice(1).map((row) => row.map(cells)), [], size, width)];
      if (figure?.kind === 'svg') return this.items([{ kind: 'paragraph', children: [{ kind: 'em', children: [{ kind: 'text', text: `${this.info.words.picture}${figure.title ? `: ${figure.title}` : ''}` }] }] }], size, width);
      const small = Math.max(10, size * 0.78);
      const lines = codeLines(block.code, block.lang, small, width - 32);
      return [{ kind: 'code', x: 0, y: 0, w: width, h: codeHeight(lines.length, small), size: small, lines }];
    }
    return [];
  }

  private table(head: Inline[][], rows: Inline[][][], align: readonly Align[], size: number, width: number): SlideItem {
    const pad = 9;
    const layout = tableLayout(head, rows, width, Math.max(10.5, size * 0.82), pad);
    const item = { kind: 'table' as const, x: 0, y: 0, w: width, h: 0, layout, head, rows, align, pad };
    return { ...item, h: tableHeight(item) };
  }
}

const tableHeight = (item: Extract<SlideItem, { kind: 'table' }>) => (item.layout.head ? rowHeight(item.layout.head, item.layout.size, item.pad) : 0) + item.layout.rows.reduce((sum, row) => sum + rowHeight(row, item.layout.size, item.pad), 0);

const flexible = (item: SlideItem) => item.kind === 'drawing' || item.kind === 'image';

function placed(items: readonly SlideItem[], x: number, width: number, room: number): SlideItem[] | null {
  const gaps = GAP * Math.max(0, items.length - 1);
  const fixed = items.reduce((sum, item) => sum + (flexible(item) ? 0 : item.h), 0) + gaps;
  const pictures = items.filter(flexible);
  const share = pictures.length ? (room - fixed) / pictures.length : 0;
  if (fixed > room || (pictures.length && share < Math.min(150, ...pictures.map((item) => item.h)))) return null;
  let y = SLIDE.top;
  const done = items.map((item): SlideItem => {
    if (!flexible(item)) {
      const at = { ...item, x, y };
      y += item.h + GAP;
      return at;
    }
    const scale = Math.min(width / item.w, share / item.h, item.kind === 'image' ? 1.2 : 1.6);
    const [w, h] = [item.w * scale, item.h * scale];
    const at = { ...item, x: x + (width - w) / 2, y, w, h };
    y += h + GAP;
    return at;
  });
  const free = room - (y - GAP - SLIDE.top);
  return items.every(flexible) && free > 0 ? done.map((item) => ({ ...item, y: item.y + free / 2 })) : done;
}

function cut(item: SlideItem, room: number, alone: boolean): [SlideItem, SlideItem] | null {
  if (item.kind === 'text') {
    const edge = item.tone ? 22 : 0;
    let count = 0;
    while (count < item.paras.length && textHeight(item.paras.slice(0, count + 1)) + edge <= room) count += 1;
    if (!count && alone) count = 1;
    if (!count || count >= item.paras.length) return null;
    const [first, rest] = [item.paras.slice(0, count), item.paras.slice(count)];
    return [{ ...item, paras: first, h: textHeight(first) + edge }, { ...item, paras: rest, h: textHeight(rest) + edge }];
  }
  if (item.kind === 'code') {
    const count = Math.floor((room - 24) / (item.size * 1.36));
    if (count < (alone ? 1 : 4) || count >= item.lines.length) return null;
    return [{ ...item, lines: item.lines.slice(0, count), h: codeHeight(count, item.size) }, { ...item, lines: item.lines.slice(count), h: codeHeight(item.lines.length - count, item.size) }];
  }
  if (item.kind === 'table') {
    const at = (from: number, to: number) => {
      const part = { ...item, rows: item.rows.slice(from, to), layout: { ...item.layout, rows: item.layout.rows.slice(from, to) } };
      return { ...part, h: tableHeight(part) };
    };
    let count = 0;
    while (count < item.rows.length && at(0, count + 1).h <= room) count += 1;
    if (!count && alone) count = 1;
    if (count < (alone ? 1 : 2) || count >= item.rows.length) return null;
    return [at(0, count), at(count, item.rows.length)];
  }
  return null;
}

function spread(items: readonly SlideItem[]): SlideItem[][] {
  const pages: SlideItem[][] = [];
  let page: SlideItem[] = [];
  let used = 0;
  const queue = [...items];
  const close = () => {
    if (page.length) pages.push(page);
    page = [];
    used = 0;
  };
  while (queue.length && pages.length < 60) {
    const item = queue.shift() as SlideItem;
    const need = flexible(item) ? Math.min(item.h, 220) : item.h;
    const left = ROOM - used - (page.length ? GAP : 0);
    if (need <= left) {
      page.push(item);
      used = ROOM - left + need;
      continue;
    }
    const parts = cut(item, left, !page.length);
    if (parts) {
      page.push(parts[0]);
      queue.unshift(parts[1]);
      close();
    } else if (page.length) {
      queue.unshift(item);
      close();
    } else {
      page.push(item);
      close();
    }
  }
  close();
  return pages;
}

function contentPages(slide: Slide, layout: Layout): SlideItem[][] {
  const { blocks } = slide;
  const pictures = blocks.map((block) => layout.picture(block));
  const only = pictures.filter((item) => item !== null);
  const words = blocks.filter((_, index) => !pictures[index]);
  const left = Math.round(WIDTH * 0.45);
  const right = WIDTH - left - 28;
  const beside = blocks.map((block) => layout.picture(block, right)).filter((item) => item !== null);
  if (only.length === 1 && words.length && words.every((block) => isText(block) || block.kind === 'quote') && beside[0].w / beside[0].h < 2.3) {
    for (const size of SIZES.slice(0, 6)) {
      const text = placed(layout.items(words, size, left), SLIDE.side, left, ROOM);
      const figure = placed(beside, SLIDE.side + left + 28, right, ROOM);
      if (text && figure) return [[...text, ...figure.map((item) => ({ ...item, y: SLIDE.top + Math.max(0, Math.min((ROOM - item.h) / 2, 24)) }))]];
    }
  }
  for (const size of SIZES) {
    const items = placed(layout.items(blocks, size, WIDTH), SLIDE.side, WIDTH, ROOM);
    if (items) return [items];
  }
  return spread(layout.items(blocks, READABLE, WIDTH)).map((page) => placed(page, SLIDE.side, WIDTH, Math.max(ROOM, ...page.map((item) => (flexible(item) ? 0 : item.h)))) ?? page.map((item) => ({ ...item, x: SLIDE.side, y: SLIDE.top })));
}

/** Lays slides out: text shrinks a little to fit, and what still does not fit goes on on the next slide. */
export function deckOf(text: SlideText, info: DeckInfo): Deck {
  const layout = new Layout(info);
  const pages = text.slides.flatMap((slide): SlidePage[] => {
    if (slide.look !== 'content') return [{ look: slide.look, title: slide.title, subtitle: slide.subtitle, items: [], notes: slide.notes }];
    const parts = contentPages(slide, layout);
    return (parts.length ? parts : [[]]).map((items, index) => ({
      look: 'content',
      title: parts.length > 1 ? [...slide.title, { kind: 'text', text: `${slide.title.length ? ' ' : ''}(${index + 1}/${parts.length})` }] : slide.title,
      subtitle: [],
      items,
      notes: index ? '' : slide.notes,
    }));
  });
  return { ...info, title: text.title, pages };
}
