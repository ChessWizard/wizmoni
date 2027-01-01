import type { ChartSpec } from '../charts/spec';
import { readChart } from '../charts/spec';
import { readDiagram } from '../diagrams/mermaid';
import { chartDrawing } from '../drawing/chart';
import { diagramDrawing } from '../drawing/diagram';
import type { Drawing } from '../drawing/shapes';
import { PAPER } from '../drawing/shapes';
import { svgDrawing, svgTitle } from '../drawing/svg';
import { parseTable, tableSeparator } from '../files/model';
import type { Block, Inline, NoteTone } from '../markdown/parse';
import { inlineText, parseMarkdown } from '../markdown/parse';

export const DOCUMENT_FORMATS = ['pdf', 'docx', 'html', 'md'] as const;
export type DocumentFormat = (typeof DOCUMENT_FORMATS)[number];

export const isDocumentFormat = (value: unknown): value is DocumentFormat => typeof value === 'string' && (DOCUMENT_FORMATS as readonly string[]).includes(value);

export type DocumentTone = 'ok' | 'info' | 'warn' | 'crit' | 'plain';

export interface DocumentFact {
  label: string;
  value: string;
  tone?: DocumentTone;
}

export type DocumentBlock =
  | Block
  | { kind: 'cards'; items: DocumentFact[] }
  | { kind: 'panel'; tone: DocumentTone; tag: string; title: string; blocks: DocumentBlock[] }
  | { kind: 'chart'; spec: ChartSpec }
  | { kind: 'meter'; label: string; value: string; share: number; tone: DocumentTone }
  | { kind: 'image'; name: string; data: string }
  | { kind: 'page' };

export interface DocumentWords {
  page: string;
  contents: string;
  picture: string;
  chart: string;
  other: string;
  otherwise: string;
  notes: Record<NoteTone, string>;
}

export interface DocumentSpec {
  title: string;
  subtitle: string;
  brand: string;
  facts: DocumentFact[];
  at: number;
  madeAt: string;
  locale: string;
  contents: boolean;
  words: DocumentWords;
  blocks: DocumentBlock[];
}

export const plainName = (name: string) => name.replace(/\.[A-Za-z0-9]{1,10}$/, '').replace(/[-_]+/g, ' ').trim();

export function documentFromMarkdown(markdown: string, name: string): { title: string; blocks: Block[] } {
  const blocks = parseMarkdown(markdown);
  const first = blocks[0];
  if (first?.kind === 'heading' && first.level === 1) return { title: inlineText(first.children).trim() || plainName(name), blocks: blocks.slice(1) };
  return { title: plainName(name) || name, blocks };
}

/** The same blocks with every inline rewritten by `change`, however deep it sits. */
export function mapInlines(blocks: readonly Block[], change: (node: Inline) => Inline): Block[] {
  const nodes = (list: readonly Inline[]): Inline[] => list.map((node) => change('children' in node ? { ...node, children: nodes(node.children) } : node));
  return blocks.map((block): Block => {
    switch (block.kind) {
      case 'heading':
      case 'paragraph':
        return { ...block, children: nodes(block.children) };
      case 'list':
        return { ...block, items: block.items.map((item) => ({ ...item, blocks: mapInlines(item.blocks, change) })) };
      case 'quote':
        return { ...block, blocks: mapInlines(block.blocks, change) };
      case 'table':
        return { ...block, head: block.head.map(nodes), rows: block.rows.map((row) => row.map(nodes)) };
      default:
        return block;
    }
  });
}

/** Headings moved down, so that a text can stand under a heading of the document around it. */
export const lowered = <T extends DocumentBlock>(blocks: readonly T[], by: number): T[] => blocks.map((block) => (block.kind === 'heading' ? { ...block, level: Math.min(6, block.level + by) } : block));

export const textInline = (text: string): Inline[] => [{ kind: 'text', text }];

export const paragraph = (text: string): Block => ({ kind: 'paragraph', children: textInline(text) });

export const heading = (level: number, text: string): Block => ({ kind: 'heading', level, children: textInline(text) });

export const bullets = (items: readonly string[], ordered = false): Block => ({ kind: 'list', ordered, start: 1, loose: false, items: items.map((item) => ({ checked: null, blocks: [paragraph(item)] })) });

export const codeBlock = (code: string, lang = ''): Block => ({ kind: 'code', lang, info: lang, code, closed: true });

export const tableBlock = (head: readonly string[], rows: readonly (readonly string[])[], align: readonly ('left' | 'center' | 'right' | null)[] = []): Block => ({
  kind: 'table',
  align: head.map((_, index) => align[index] ?? null),
  head: head.map(textInline),
  rows: rows.map((row) => row.map(textInline)),
});

export const TONE_COLOURS: Record<DocumentTone, { strong: string; soft: string }> = {
  ok: { strong: PAPER.ok, soft: PAPER.okSoft },
  info: { strong: PAPER.info, soft: PAPER.infoSoft },
  warn: { strong: PAPER.warn, soft: PAPER.warnSoft },
  crit: { strong: PAPER.crit, soft: PAPER.critSoft },
  plain: { strong: PAPER.strong, soft: PAPER.soft },
};

export const NOTE_TONES: Record<NoteTone, DocumentTone> = { note: 'info', tip: 'ok', important: 'info', warning: 'warn', caution: 'crit' };

export type Figure = { kind: 'drawing'; drawing: Drawing } | { kind: 'table'; rows: string[][] } | { kind: 'svg'; title: string; source: string } | null;

/** What a fenced block draws in a document: a chart, a diagram, a drawing or a table; null when it is code. */
export function figureOf(lang: string, code: string, look: { locale: string; words: Pick<DocumentWords, 'other' | 'otherwise'>; width?: number }): Figure {
  if (lang === 'chart') {
    const spec = readChart(code);
    return spec ? { kind: 'drawing', drawing: chartDrawing(spec, { locale: look.locale, rest: look.words.other, width: look.width }) } : null;
  }
  if (lang === 'mermaid') {
    const diagram = readDiagram(code);
    return diagram ? { kind: 'drawing', drawing: diagramDrawing(diagram, { locale: look.locale, rest: look.words.other, otherwise: look.words.otherwise }) } : null;
  }
  if (lang === 'svg' && /<svg[\s>]/i.test(code)) {
    const drawing = svgDrawing(code);
    return drawing ? { kind: 'drawing', drawing } : { kind: 'svg', title: svgTitle(code), source: code };
  }
  if ((lang === 'csv' || lang === 'tsv') && code.trim()) return { kind: 'table', rows: parseTable(code, tableSeparator(code, `table.${lang}`)) };
  return null;
}

export function headingsOf(blocks: readonly DocumentBlock[], deepest = 2): { level: number; text: string }[] {
  return blocks.flatMap((block) => (block.kind === 'heading' && block.level <= deepest ? [{ level: block.level, text: inlineText(block.children) }] : []));
}
