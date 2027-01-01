import { PAPER } from '@/core/drawing/shapes';
import { fillText } from '@/core/reports/model';
import { pdfImage } from './images';
import { PdfCanvas } from './pdf-canvas';
import type { TextLook } from './pdf-lines';
import { drawLine, linesOf, oneLine, textLines } from './pdf-lines';
import type { Deck, SlideItem, SlidePage } from './slides';
import { LEAD, SLIDE, rowHeight } from './slides';

export const NIGHT = '#0f1b33';
export const NIGHT_SOFT = '#b8c6de';
export const NIGHT_BAR = '#2fa3d6';
export const TITLES = { cover: 40, section: 34, content: 27 } as const;
const ROOM = SLIDE.width - SLIDE.side * 2;

/** The size a title gets: smaller when it does not fit in one line, or in two for a cover. */
export function titleSize(page: Pick<SlidePage, 'look' | 'title'>): number {
  const most = page.look === 'content' ? 1 : 3;
  for (let size: number = TITLES[page.look]; size > 18; size -= 1) if (linesOf(page.title, { face: 'bold', size, color: PAPER.ink }, ROOM).length <= most) return size;
  return 18;
}

export const UNDER = { size: 19, lead: 1.4, gap: 22 } as const;

/** Where the bar, the title and the lines under it stand on a cover or a section slide. */
export function coverPlaces(page: Pick<SlidePage, 'look' | 'title' | 'subtitle'>): { size: number; bar: number; title: number; titleHeight: number; under: number; underHeight: number; lines: number } {
  const size = titleSize(page);
  const titleHeight = linesOf(page.title, { face: 'bold', size, color: PAPER.ink }, ROOM).length * size * 1.2;
  const lines = page.subtitle.length ? Math.min(5, linesOf(page.subtitle, { face: 'regular', size: UNDER.size, color: PAPER.ink }, ROOM).length) : 0;
  const underHeight = lines * UNDER.size * UNDER.lead;
  const title = (SLIDE.height - titleHeight - (lines ? UNDER.gap + underHeight : 0)) / 2;
  return { size, bar: title - 26, title, titleHeight, under: title + titleHeight + UNDER.gap, underHeight, lines };
}

function draw(canvas: PdfCanvas, item: SlideItem): void {
  switch (item.kind) {
    case 'text': {
      const [x, pad] = item.tone ? [item.x + 20, 11] : [item.x, 0];
      if (item.tone) {
        canvas.rect(item.x, item.y, item.w, item.h, { fill: item.tone.soft, r: 4 });
        canvas.rect(item.x, item.y, 4, item.h, { fill: item.tone.strong });
      }
      let y = item.y + pad;
      for (const para of item.paras) {
        const { size } = para.look;
        if (para.mark) {
          const mark = oneLine(para.mark, { face: para.number === null ? 'regular' : 'bold', size, color: para.markColor }, 80);
          drawLine(canvas, mark, x + para.indent - mark.width - size * 0.42, y + size * 0.98);
        }
        for (const line of para.lines) {
          drawLine(canvas, line, x + para.indent, y + size * 0.98);
          y += size * LEAD;
        }
        y += para.after;
      }
      return;
    }
    case 'code':
      canvas.rect(item.x, item.y, item.w, item.h, { fill: PAPER.soft, stroke: PAPER.line, weight: 0.8, r: 6 });
      item.lines.forEach((line, index) => {
        const y = item.y + 12 + index * item.size * 1.36;
        if (line.tint) canvas.rect(item.x + 1, y, item.w - 2, item.size * 1.36, { fill: line.tint });
        drawLine(canvas, line, item.x + 16, y + item.size);
      });
      return;
    case 'table': {
      const { widths, head, rows, size } = item.layout;
      let y = item.y;
      [...(head ? [head] : []), ...rows].forEach((cells, index) => {
        const height = rowHeight(cells, size, item.pad);
        const top = head && index === 0;
        if (top || (index - (head ? 1 : 0)) % 2) canvas.rect(item.x, y, item.w, height, { fill: top ? '#e9eef7' : '#f8fafd' });
        let x = item.x;
        cells.forEach((lines, column) => {
          lines.forEach((line, at) => drawLine(canvas, line, x + item.pad, y + item.pad * 0.8 + at * size * LEAD + size * 0.98, item.align[column] ?? null, widths[column] - item.pad * 2));
          x += widths[column];
        });
        y += height;
        canvas.line(item.x, y, item.x + item.w, y, PAPER.line, 0.7);
      });
      return;
    }
    case 'drawing':
      canvas.drawing(item.drawing, item.x, item.y, item.w / item.drawing.width);
      return;
    case 'image': {
      const image = pdfImage(item.data);
      if (image) canvas.image(image, item.x, item.y, item.w, item.h);
    }
  }
}

function face(canvas: PdfCanvas, page: SlidePage, deck: Deck, number: number): void {
  const size = titleSize(page);
  if (page.look !== 'content') {
    const night = page.look === 'cover';
    canvas.rect(0, 0, SLIDE.width, SLIDE.height, { fill: night ? NIGHT : PAPER.accentSoft });
    const title = linesOf(page.title, { face: 'bold', size, color: night ? '#ffffff' : PAPER.ink }, ROOM);
    const under: TextLook = { face: 'regular', size: UNDER.size, color: night ? NIGHT_SOFT : PAPER.body };
    const places = coverPlaces(page);
    canvas.rect(SLIDE.side, places.bar, 64, 5, { fill: night ? NIGHT_BAR : PAPER.accent });
    title.forEach((line, index) => drawLine(canvas, line, SLIDE.side, places.title + index * size * 1.2 + size * 0.95));
    linesOf(page.subtitle, under, ROOM).slice(0, places.lines).forEach((line, index) => drawLine(canvas, line, SLIDE.side, places.under + index * UNDER.size * UNDER.lead + UNDER.size));
    drawLine(canvas, oneLine([deck.brand, deck.madeAt].filter(Boolean).join(' · '), { face: 'regular', size: 11, color: night ? NIGHT_SOFT : PAPER.faint }, ROOM), SLIDE.side, SLIDE.height - 28);
    return;
  }
  const title = linesOf(page.title, { face: 'bold', size, color: PAPER.ink }, ROOM).slice(0, 2);
  title.forEach((line, index) => drawLine(canvas, line, SLIDE.side, 60 - (title.length - 1) * size * 0.6 + index * size * 1.2 + size * 0.2));
  canvas.rect(SLIDE.side, 88, 48, 3.5, { fill: PAPER.accent });
  drawLine(canvas, oneLine(deck.title, { face: 'regular', size: 10, color: PAPER.faint }, ROOM - 140), SLIDE.side, SLIDE.height - 20);
  drawLine(canvas, oneLine(fillText(deck.words.page, { page: number, pages: deck.pages.length }), { face: 'regular', size: 10, color: PAPER.faint }, 130), SLIDE.side, SLIDE.height - 20, 'right', ROOM);
  for (const item of page.items) draw(canvas, item);
}

/** The slides as a landscape PDF, one page per slide. */
export function slidesPdf(deck: Deck): Buffer {
  const canvas = new PdfCanvas(SLIDE.width, SLIDE.height);
  const shown = deck.pages.length ? deck.pages : [{ look: 'cover' as const, title: [{ kind: 'text' as const, text: deck.title }], subtitle: [], items: [], notes: '' }];
  shown.forEach((page, index) => {
    canvas.addPage();
    face(canvas, page, deck, index + 1);
    const name = textLines(page.title.map((node) => (node.kind === 'text' ? node.text : '')).join('') || `${index + 1}`, { face: 'regular', size: 10, color: PAPER.ink }, 600, 1)[0];
    canvas.bookmark(1, name.pieces.map((piece) => piece.text).join('') || `${index + 1}`, 0);
  });
  return canvas.finish({ title: deck.title, author: deck.brand, language: deck.locale, at: deck.at });
}
