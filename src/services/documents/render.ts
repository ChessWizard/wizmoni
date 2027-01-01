import type { DocumentBlock, DocumentFact, DocumentFormat, DocumentSpec } from '@/core/documents/model';
import { documentFromMarkdown, figureOf, headingsOf, mapInlines } from '@/core/documents/model';
import { blocksMarkdown, specMarkdown } from '@/core/documents/markdown';
import { bookOf } from '@/core/documents/sheets';
import { slidesFromMarkdown } from '@/core/documents/slides';
import type { Drawing } from '@/core/drawing/shapes';
import { svgDrawing } from '@/core/drawing/svg';
import type { MadeType } from '@/core/files/made';
import { MADE_MEDIA, madeType } from '@/core/files/made';
import type { Block, Inline } from '@/core/markdown/parse';
import { parseMarkdown } from '@/core/markdown/parse';
import { branding } from '@/services/branding/branding';
import { publicUrl } from '@/services/paths';
import type { Locale } from '@/shared/i18n/config';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import { createTranslator } from '@/shared/i18n/translate';
import { docxDocument } from './docx';
import { htmlDocument } from './html';
import { pdfDocument } from './pdf';
import { lettersLost } from './pdf-text';
import { drawingPng } from './png';
import { pptxDocument } from './pptx';
import { bookFile } from './sheets';
import type { Deck } from './slides';
import { deckOf } from './slides';
import { slidesPdf } from './slides-pdf';
import { documentWords } from './words';

export interface Look {
  brand: string;
  base: string | null;
  locale: Locale;
  at: number;
  timeZone?: string;
}

export interface Rendered {
  body: Buffer;
  mediaType: string;
  extension: string;
}

/** Said to Claude, in English, when a file cannot be made from what it wrote. */
export class CannotMake extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CannotMake';
  }
}

export async function documentLook(locale: Locale, timeZone?: string, at = Date.now()): Promise<Look> {
  const brand = await branding().catch(() => null);
  return { brand: brand?.name ?? 'wizmoni', base: publicUrl('') ?? null, locale, at, ...(timeZone ? { timeZone } : {}) };
}

/** A moment as the document writes it, in the reader's language and time zone. */
export const momentIn = (look: Pick<Look, 'locale' | 'timeZone'>, at: number, style: 'medium' | 'long' = 'medium'): string =>
  new Intl.DateTimeFormat(NUMBER_LOCALE[look.locale], { dateStyle: style, timeStyle: 'short', ...(look.timeZone ? { timeZone: look.timeZone } : {}) }).format(at);

const dated = (look: Look) => new Intl.DateTimeFormat(NUMBER_LOCALE[look.locale], look.timeZone ? { dateStyle: 'long', timeStyle: 'short', timeZone: look.timeZone } : { dateStyle: 'long' }).format(look.at);

const linked = (look: Look) => (node: Inline): Inline => (node.kind === 'link' && node.href.startsWith('/') && !node.href.startsWith('//') && look.base ? { ...node, href: `${look.base}${node.href}` } : node);

const LEADS_IN = /\]\(\/(?!\/)/;
const LONG = 6_000;

export interface DocumentText {
  title: string;
  subtitle?: string;
  facts?: DocumentFact[];
  text: string;
  extra?: DocumentBlock[];
}

function specOf(input: DocumentText, blocks: readonly Block[], look: Look): DocumentSpec {
  const all: DocumentBlock[] = [...mapInlines(blocks, linked(look)), ...(input.extra ?? [])];
  return {
    title: input.title,
    subtitle: input.subtitle ?? '',
    brand: look.brand,
    facts: input.facts ?? [],
    at: look.at,
    madeAt: dated(look),
    locale: look.locale,
    contents: input.text.length > LONG && headingsOf(all).length > 3,
    words: documentWords(look.locale),
    blocks: all,
  };
}

export const DOCUMENT_MEDIA: Record<DocumentFormat, string> = { pdf: MADE_MEDIA.pdf, docx: MADE_MEDIA.docx, html: 'text/html; charset=utf-8', md: 'text/markdown; charset=utf-8' };

export function renderSpec(spec: DocumentSpec, format: DocumentFormat): Rendered {
  const body = format === 'pdf' ? pdfDocument(spec) : format === 'docx' ? docxDocument(spec) : format === 'html' ? htmlDocument(spec) : Buffer.from(specMarkdown(spec), 'utf8');
  return { body, mediaType: DOCUMENT_MEDIA[format], extension: format };
}

export interface DocumentParts {
  title: string;
  subtitle?: string;
  facts?: DocumentFact[];
  blocks: readonly DocumentBlock[];
}

function linkedParts(blocks: readonly DocumentBlock[], look: Look): DocumentBlock[] {
  return blocks.flatMap((block): DocumentBlock[] => {
    if (block.kind === 'panel') return [{ ...block, blocks: linkedParts(block.blocks, look) }];
    if (block.kind === 'cards' || block.kind === 'chart' || block.kind === 'meter' || block.kind === 'image' || block.kind === 'page') return [block];
    return mapInlines([block], linked(look));
  });
}

/** A document put together from blocks; `contents` is added once it is long enough to need one. */
export function renderParts(parts: DocumentParts, format: DocumentFormat, look: Look): Rendered {
  const blocks = linkedParts(parts.blocks, look);
  const spec: DocumentSpec = {
    title: parts.title,
    subtitle: parts.subtitle ?? '',
    brand: look.brand,
    facts: parts.facts ?? [],
    at: look.at,
    madeAt: dated(look),
    locale: look.locale,
    contents: headingsOf(blocks).length > 3 && blocksMarkdown(blocks).length > LONG,
    words: documentWords(look.locale),
    blocks,
  };
  return renderSpec(spec, format);
}

/** A text of Claude as a document the person can keep: PDF, Word, a web page or its Markdown. */
export function renderText(input: DocumentText, format: DocumentFormat, look: Look): Rendered {
  if (format === 'md') {
    const facts = (input.facts ?? []).map((fact) => `**${fact.label}:** ${fact.value}  `).join('\n');
    const titled = /^\s*#\s/.test(input.text);
    const text = look.base && LEADS_IN.test(input.text) ? blocksMarkdown(mapInlines(parseMarkdown(input.text), linked(look))) : input.text.trim();
    return { body: Buffer.from(`${titled ? '' : `# ${input.title}\n\n`}${facts ? `${facts}\n\n` : ''}${text}\n`, 'utf8'), mediaType: DOCUMENT_MEDIA.md, extension: 'md' };
  }
  const found = documentFromMarkdown(input.text, input.title);
  const titled = /^\s*#\s/.test(input.text);
  return renderSpec(specOf({ ...input, title: titled ? found.title : input.title }, found.blocks, look), format);
}

function deck(name: string, source: string, look: Look): Deck {
  const text = slidesFromMarkdown(source, name);
  const change = linked(look);
  const slides = text.slides.map((slide) => ({ ...slide, blocks: mapInlines(slide.blocks, change) }));
  return deckOf({ ...text, slides }, { brand: look.brand, madeAt: dated(look), at: look.at, locale: look.locale, words: documentWords(look.locale) });
}

export function pictureOf(source: string, look: Look): Drawing | null {
  const words = documentWords(look.locale);
  if (/<svg[\s>]/i.test(source)) return svgDrawing(source.slice(source.search(/<svg[\s>]/i)));
  const blocks = parseMarkdown(source);
  for (const block of blocks) {
    const figure = block.kind === 'code' ? figureOf(block.lang, block.code, { locale: look.locale, words }) : null;
    if (figure?.kind === 'drawing') return figure.drawing;
  }
  for (const lang of ['chart', 'mermaid']) {
    const figure = figureOf(lang, source.trim(), { locale: look.locale, words });
    if (figure?.kind === 'drawing') return figure.drawing;
  }
  return null;
}

const WRITTEN_AS: Record<MadeType, string> = { pdf: 'Markdown', docx: 'Markdown', pptx: 'Markdown', xlsx: 'Markdown tables or CSV', png: 'an <svg>, a chart block or a mermaid block' };

function checked(name: string, source: string, type: MadeType): void {
  if (/^\s*(?:%PDF-|JVBERi0|UEsDB|iVBORw0)/.test(source)) throw new CannotMake(`Do not write the bytes of ${name}. Send the text of the file: wizmoni makes the ${type} from ${WRITTEN_AS[type]}.`);
  if (type !== 'png' && /^\s*(?:<!doctype html|<html[\s>])/i.test(source)) throw new CannotMake(`Write the content of ${name} as Markdown, not as HTML. For an HTML page use a name that ends in .html.`);
  if (type !== 'pdf') return;
  const lost = lettersLost(source);
  if (lost > 5 && lost > source.length * 0.02) throw new CannotMake(`${name} holds ${lost} letters of a script the PDF writer cannot draw. Hand the same content over as .docx or .html instead.`);
}

/** The bytes of a file Claude wrote as text: a PDF or Word document, slides, a workbook or a picture. */
export function makeFile(name: string, source: string, look: Look): Rendered {
  const type = madeType(name);
  if (!type) throw new CannotMake(`${name} is not a kind of file wizmoni makes.`);
  checked(name, source, type);
  const made = (body: Buffer): Rendered => ({ body, mediaType: MADE_MEDIA[type], extension: type });
  if (type === 'pptx') {
    const slides = deck(name, source, look);
    if (!slides.pages.length) throw new CannotMake(`${name} holds no slides. Write one slide per heading, or separate slides with a line that holds only ---.`);
    return made(pptxDocument(slides));
  }
  if (type === 'xlsx') {
    const book = bookOf(source, name);
    if (!book.sheets.length) throw new CannotMake(`${name} holds no table. Write a Markdown table under a heading for every sheet, or plain CSV for a single sheet.`);
    const t = createTranslator(look.locale);
    return made(bookFile(book, { author: look.brand, at: look.at, locale: look.locale, numbers: 'dot', notes: t('documents.notes'), sheet: t('documents.sheet') }));
  }
  if (type === 'png') {
    const drawing = pictureOf(source, look);
    if (!drawing) throw new CannotMake(`${name} could not be drawn. Send a complete <svg> made of shapes, paths and text, or one chart or mermaid block.`);
    const png = drawingPng(drawing, 2);
    if (!png) throw new CannotMake('This server cannot draw PNG pictures. Hand the drawing over as .svg instead.');
    return made(png);
  }
  const found = documentFromMarkdown(source, name);
  const spec = specOf({ title: found.title, text: source }, found.blocks, look);
  return made(type === 'pdf' ? pdfDocument(spec) : docxDocument(spec));
}

/** What the panel shows of a Word file or of slides: the same content as a PDF. */
export function previewPdf(name: string, source: string, look: Look): Buffer | null {
  const type = madeType(name);
  if (type === 'pptx') return slidesPdf(deck(name, source, look));
  if (type !== 'docx') return null;
  const found = documentFromMarkdown(source, name);
  return pdfDocument(specOf({ title: found.title, text: source }, found.blocks, look));
}
