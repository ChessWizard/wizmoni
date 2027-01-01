import { PAPER } from '@/core/drawing/shapes';
import { highlight } from '@/core/markdown/highlight';
import type { TokenKind } from '@/core/markdown/highlight';
import type { Align, Inline } from '@/core/markdown/parse';
import type { PdfCanvas } from './pdf-canvas';
import type { Face, PdfRun } from './pdf-text';
import { pdfRuns, runsWidth, textSize } from './pdf-text';

export interface TextLook {
  face: Face;
  size: number;
  color: string;
}

interface Bit extends TextLook {
  text: string;
  href?: string;
  strike?: boolean;
  code?: boolean;
}

export interface Piece extends Bit {
  runs: PdfRun[];
  x: number;
  width: number;
}

export interface Line {
  pieces: Piece[];
  width: number;
  tint?: string;
}

const CODE_BACK = '#eaeff7';
const OUTSIDE = /^(?:https?:\/\/|mailto:)/i;

const bolder = (face: Face): Face => (face === 'italic' || face === 'boldItalic' ? 'boldItalic' : face === 'mono' || face === 'monoBold' ? 'monoBold' : 'bold');
const slanted = (face: Face): Face => (face === 'bold' || face === 'boldItalic' ? 'boldItalic' : face === 'mono' || face === 'monoBold' ? face : 'italic');

function bitsOf(nodes: readonly Inline[], look: Omit<Bit, 'text'>): Bit[] {
  return nodes.flatMap((node): Bit[] => {
    switch (node.kind) {
      case 'text':
        return [{ ...look, text: node.text }];
      case 'code':
        return [{ ...look, text: node.text, code: true, face: look.face === 'bold' || look.face === 'boldItalic' ? 'monoBold' : 'mono', size: look.size * 0.92 }];
      case 'strong':
        return bitsOf(node.children, { ...look, face: bolder(look.face) });
      case 'em':
        return bitsOf(node.children, { ...look, face: slanted(look.face) });
      case 'del':
        return bitsOf(node.children, { ...look, strike: true });
      case 'link':
        return bitsOf(node.children, OUTSIDE.test(node.href) ? { ...look, href: node.href, color: PAPER.accent } : look);
      case 'image':
        return [{ ...look, text: node.alt || (OUTSIDE.test(node.src) ? node.src : ''), ...(OUTSIDE.test(node.src) ? { href: node.src, color: PAPER.accent } : {}) }];
      case 'break':
        return [{ ...look, text: '\n' }];
    }
  });
}

const widthOf = (bit: Bit) => textSize(bit.text, bit.face, bit.size);
const alike = (a: Bit, b: Bit) => a.face === b.face && a.size === b.size && a.color === b.color && a.href === b.href && a.strike === b.strike && a.code === b.code;

function lineOf(bits: readonly Bit[]): Line {
  const merged: Bit[] = [];
  for (const bit of bits) {
    const last = merged[merged.length - 1];
    if (last && alike(last, bit)) last.text += bit.text;
    else merged.push({ ...bit });
  }
  let x = 0;
  const pieces = merged.map((bit): Piece => {
    const runs = pdfRuns(bit.text, bit.face);
    const width = runsWidth(runs, bit.size);
    const piece = { ...bit, runs, x, width };
    x += width;
    return piece;
  });
  return { pieces, width: x };
}

function cutPoint(text: string, face: Face, size: number, room: number): number {
  const chars = [...text];
  let used = 0;
  let end = 0;
  let soft = 0;
  for (const char of chars) {
    used += textSize(char, face, size);
    if (used > room) break;
    end += char.length;
    if (/[/\\.\-_?&=,:;)\]}|]/.test(char)) soft = end;
  }
  return soft > end * 0.4 ? soft : end;
}

function wrapBits(bits: readonly Bit[], width: number): Line[] {
  const lines: Line[] = [];
  let line: Bit[] = [];
  let used = 0;
  let word: Bit[] = [];
  let gap: Bit | null = null;
  const close = () => {
    lines.push(lineOf(line));
    line = [];
    used = 0;
  };
  const place = () => {
    if (!word.length) return;
    const size = word.reduce((sum, bit) => sum + widthOf(bit), 0);
    const space = gap && line.length ? widthOf(gap) : 0;
    if (line.length && used + space + size > width) close();
    else if (gap && space) {
      line.push(gap);
      used += space;
    }
    for (const bit of word) {
      let rest = bit.text;
      while (rest) {
        const whole = textSize(rest, bit.face, bit.size);
        if (used + whole <= width + 0.01) {
          line.push({ ...bit, text: rest });
          used += whole;
          break;
        }
        let cut = cutPoint(rest, bit.face, bit.size, width - used);
        if (!cut && line.length) {
          close();
          continue;
        }
        cut ||= [...rest][0].length;
        line.push({ ...bit, text: rest.slice(0, cut) });
        close();
        rest = rest.slice(cut);
      }
    }
    word = [];
    gap = null;
  };
  for (const bit of bits) {
    for (const part of bit.text.split(/(\n| +)/)) {
      if (!part) continue;
      if (part === '\n') {
        place();
        close();
        gap = null;
      } else if (part.startsWith(' ')) {
        place();
        gap = { ...bit, text: part.length > 1 && bit.code ? part : ' ' };
      } else word.push({ ...bit, text: part });
    }
  }
  place();
  if (line.length || !lines.length) close();
  return lines;
}

export function linesOf(nodes: readonly Inline[], look: TextLook, width: number): Line[] {
  return wrapBits(bitsOf(nodes, look), width);
}

export function textLines(text: string, look: TextLook, width: number, most = Number.POSITIVE_INFINITY): Line[] {
  const lines = wrapBits([{ ...look, text: text.replace(/\r\n?/g, '\n').replace(/\t/g, '  ') }], width);
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  const last = kept[most - 1].pieces.map((piece) => piece.text).join('');
  kept[most - 1] = oneLine(`${last.trimEnd()}…`, look, width, true);
  return kept;
}

/** One line of text, cut with an ellipsis when it is wider than the room. */
export function oneLine(text: string, look: TextLook, width: number, cut = false): Line {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (textSize(clean, look.face, look.size) <= width) return lineOf([{ ...look, text: clean }]);
  const body = [...(cut ? clean.replace(/…$/, '') : clean)];
  while (body.length > 1 && textSize(`${body.join('').trimEnd()}…`, look.face, look.size) > width) body.pop();
  return lineOf([{ ...look, text: `${body.join('').trimEnd()}…` }]);
}

export const naturalWidth = (nodes: readonly Inline[], look: TextLook): number => Math.max(0, ...wrapBits(bitsOf(nodes, look), Number.POSITIVE_INFINITY).map((line) => line.width));

export function longestWord(nodes: readonly Inline[], look: TextLook): number {
  let longest = 0;
  let run = 0;
  for (const bit of bitsOf(nodes, look)) {
    const parts = bit.text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s/.test(part)) run = 0;
      else {
        run += textSize(part, bit.face, bit.size);
        longest = Math.max(longest, run);
      }
    }
  }
  return longest;
}

export function drawLine(canvas: PdfCanvas, line: Line, x: number, baseline: number, align: Align = null, width = 0): void {
  const from = align === 'right' ? x + width - line.width : align === 'center' ? x + (width - line.width) / 2 : x;
  for (const piece of line.pieces) {
    const at = from + piece.x;
    if (piece.code) canvas.rect(at - 1, baseline - piece.size * 0.86, piece.width + 2, piece.size * 1.2, { fill: CODE_BACK, r: 2 });
    canvas.text(at, baseline, piece.runs, piece.face, piece.size, piece.color);
    if (piece.strike) canvas.line(at, baseline - piece.size * 0.28, at + piece.width, baseline - piece.size * 0.28, piece.color, 0.6);
    if (piece.href) {
      canvas.line(at, baseline + 1.4, at + piece.width, baseline + 1.4, piece.color, 0.35);
      canvas.link(at, baseline - piece.size * 0.85, piece.width, piece.size * 1.2, piece.href);
    }
  }
}

const TOKEN: Record<TokenKind, string> = { plain: PAPER.ink, comment: PAPER.faint, string: PAPER.ok, number: PAPER.warn, keyword: PAPER.info, name: PAPER.accent, added: PAPER.ok, removed: PAPER.crit, meta: PAPER.faint };

export const tokenColor = (kind: TokenKind): string => TOKEN[kind];

/** Highlighted code, cut into lines that fit the width. */
export function codeLines(code: string, lang: string, size: number, width: number): Line[] {
  const room = Math.max(8, Math.floor(width / (size * 0.6)));
  const lines: Line[] = [];
  let bits: Bit[] = [];
  let count = 0;
  let tint: string | undefined;
  const close = () => {
    lines.push({ ...lineOf(bits), ...(tint ? { tint } : {}) });
    bits = [];
    count = 0;
  };
  for (const token of highlight(code.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\n+$/, ''), lang)) {
    const parts = token.text.split('\n');
    parts.forEach((part, index) => {
      if (index) {
        close();
        tint = undefined;
      }
      if (token.kind === 'added' && part) tint = PAPER.okSoft;
      else if (token.kind === 'removed' && part) tint = PAPER.critSoft;
      let rest = [...part];
      while (rest.length) {
        if (count >= room) close();
        const taken = rest.slice(0, room - count);
        bits.push({ text: taken.join(''), face: 'mono', size, color: TOKEN[token.kind] });
        count += taken.length;
        rest = rest.slice(taken.length);
      }
    });
  }
  close();
  return lines;
}

export interface TableLayout {
  widths: number[];
  head: Line[][] | null;
  rows: Line[][][];
  size: number;
}

export function columnWidths(least: readonly number[], natural: readonly number[], total: number): number[] {
  const wanted = natural.reduce((sum, width) => sum + width, 0);
  if (wanted <= total) return natural.map((width) => width + (total - wanted) * (wanted ? width / wanted : 1 / natural.length));
  const floor = least.reduce((sum, width) => sum + width, 0);
  if (floor >= total) return least.map((width) => (width * total) / floor);
  const spare = natural.map((width, index) => Math.max(0, width - least[index]));
  const sum = spare.reduce((all, width) => all + width, 0) || 1;
  return least.map((width, index) => width + ((total - floor) * spare[index]) / sum);
}

/** Cells wrapped to columns that share the width by what they hold; the text shrinks a little when long words need it. */
export function tableLayout(head: readonly Inline[][], rows: readonly Inline[][][], width: number, size: number, pad: number): TableLayout {
  const columns = Math.max(1, head.length, ...rows.map((row) => row.length));
  const titled = head.some((cell) => cell.length);
  const sample = rows.slice(0, 200);
  const measured = (at: number) => {
    const bold: TextLook = { face: 'bold', size: at, color: PAPER.ink };
    const plain: TextLook = { face: 'regular', size: at, color: PAPER.ink };
    const least: number[] = [];
    const natural: number[] = [];
    for (let column = 0; column < columns; column += 1) {
      const cells: [readonly Inline[], TextLook][] = [[head[column] ?? [], bold], ...sample.map((row): [readonly Inline[], TextLook] => [row[column] ?? [], plain])];
      least.push(Math.min(130, Math.max(18, ...cells.map(([cell, look]) => longestWord(cell, look)))) + pad * 2);
      natural.push(Math.min(width * 0.7, Math.max(24, ...cells.map(([cell, look]) => naturalWidth(cell, look)))) + pad * 2);
    }
    return { least, natural };
  };
  let used = size;
  let { least, natural } = measured(used);
  while (used > size * 0.76 && least.reduce((sum, value) => sum + value, 0) > width) {
    used -= 0.6;
    ({ least, natural } = measured(used));
  }
  const widths = columnWidths(least, natural, width);
  const cell = (nodes: readonly Inline[] | undefined, column: number, face: Face) => linesOf(nodes ?? [], { face, size: used, color: PAPER.ink }, Math.max(8, widths[column] - pad * 2));
  return {
    widths,
    size: used,
    head: titled ? widths.map((_, column) => cell(head[column], column, 'bold')) : null,
    rows: rows.map((row) => widths.map((_, column) => cell(row[column], column, 'regular'))),
  };
}
