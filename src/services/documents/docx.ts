import type { DocumentBlock, DocumentFact, DocumentSpec, DocumentTone } from '@/core/documents/model';
import { NOTE_TONES, TONE_COLOURS, figureOf, headingsOf } from '@/core/documents/model';
import { chartDrawing } from '@/core/drawing/chart';
import type { Drawing } from '@/core/drawing/shapes';
import { PAPER } from '@/core/drawing/shapes';
import { readImage } from '@/core/files/model';
import { highlight } from '@/core/markdown/highlight';
import type { Align, Block, Inline } from '@/core/markdown/parse';
import { inlineText } from '@/core/markdown/parse';
import type { ZipEntry } from '@/services/reports/zip';
import { zip } from '@/services/reports/zip';
import type { Relation } from './ooxml';
import { CORE_RELATION, CORE_TYPE, EMU_PT, MAIN_DRAWING, RELATIONS, XML_HEAD, coreXml, hexColour, relationsXml, typesXml, xml } from './ooxml';
import { columnWidths, longestWord, naturalWidth, tokenColor } from './pdf-lines';
import { drawingPng } from './png';

const WIDTH = 481.9;
const TWIPS = 20;
const PX = 0.75;
const NAMES = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${RELATIONS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="${MAIN_DRAWING}"`;

interface RunLook {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  color?: string;
  size?: number;
  link?: boolean;
}

interface Place {
  width: number;
  list: number;
  look: RunLook;
  indent: number;
  style?: string;
}

const PARAGRAPH_ORDER = ['pStyle', 'keepNext', 'keepLines', 'numPr', 'pBdr', 'shd', 'tabs', 'spacing', 'ind', 'contextualSpacing', 'jc', 'outlineLvl'];

function paragraphProperties(parts: string): string {
  const found = [...parts.matchAll(/<w:(pBdr|tabs|numPr)>[\s\S]*?<\/w:\1>|<w:(\w+)[^>]*\/>/g)].map((match) => ({ order: PARAGRAPH_ORDER.indexOf(match[1] ?? match[2]), text: match[0] }));
  return found.length ? `<w:pPr>${found.sort((a, b) => a.order - b.order).map((item) => item.text).join('')}</w:pPr>` : '';
}

const twips = (points: number) => Math.round(points * TWIPS);
const hex = hexColour;

function runXml(text: string, look: RunLook): string {
  if (!text) return '';
  const properties = [
    look.link ? '<w:rStyle w:val="Hyperlink"/>' : '',
    look.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : '',
    look.bold ? '<w:b/>' : '',
    look.italic ? '<w:i/>' : '',
    look.strike ? '<w:strike/>' : '',
    look.color && !look.link ? `<w:color w:val="${hex(look.color)}"/>` : '',
    look.size ? `<w:sz w:val="${Math.round(look.size * 2)}"/>` : look.code ? '<w:sz w:val="18"/>' : '',
    look.code ? '<w:shd w:val="clear" w:color="auto" w:fill="EAEFF7"/>' : '',
  ].join('');
  const body = text
    .split('\n')
    .map((part) => (part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : ''))
    .join('<w:br/>');
  return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${body}</w:r>`;
}

class DocxWriter {
  readonly relations: Relation[] = [];
  readonly media: ZipEntry[] = [];
  readonly numbers: { id: number; ordered: boolean; start: number }[] = [];
  private pictures = 0;
  private marks = 0;
  private readonly headings: string[] = [];

  constructor(private readonly spec: DocumentSpec) {}

  private relation(type: string, target: string, outside = false): string {
    const found = this.relations.find((item) => item.type === type && item.target === target);
    if (found) return found.id;
    const id = `rId${this.relations.length + 20}`;
    this.relations.push({ id, type, target, outside });
    return id;
  }

  private runs(nodes: readonly Inline[], look: RunLook = {}): string {
    return nodes
      .map((node) => {
        switch (node.kind) {
          case 'text':
            return runXml(node.text, look);
          case 'code':
            return runXml(node.text, { ...look, code: true });
          case 'strong':
            return this.runs(node.children, { ...look, bold: true });
          case 'em':
            return this.runs(node.children, { ...look, italic: true });
          case 'del':
            return this.runs(node.children, { ...look, strike: true });
          case 'break':
            return '<w:r><w:br/></w:r>';
          case 'link':
            return /^(?:https?:\/\/|mailto:)/i.test(node.href) ? `<w:hyperlink r:id="${this.relation('hyperlink', node.href, true)}">${this.runs(node.children, { ...look, link: true })}</w:hyperlink>` : this.runs(node.children, look);
          case 'image':
            return /^https?:\/\//i.test(node.src) ? `<w:hyperlink r:id="${this.relation('hyperlink', node.src, true)}">${runXml(node.alt || node.src, { ...look, link: true })}</w:hyperlink>` : runXml(node.alt, look);
        }
      })
      .join('');
  }

  private paragraph(content: string, options: { style?: string; properties?: string; indent?: number } = {}): string {
    return `<w:p>${paragraphProperties(`${options.style ? `<w:pStyle w:val="${options.style}"/>` : ''}${options.properties ?? ''}${options.indent ? `<w:ind w:left="${twips(options.indent)}"/>` : ''}`)}${content}</w:p>`;
  }

  body(): string {
    const { spec } = this;
    const list = spec.contents ? headingsOf(spec.blocks) : [];
    const contents = list.length > 1 ? this.contents(list) : '';
    return `${this.cover()}${contents}${this.blocks(spec.blocks, { width: WIDTH, list: -1, look: {}, indent: 0 })}`;
  }

  private cover(): string {
    const { spec } = this;
    const facts = spec.facts.length ? this.facts(spec.facts) : '';
    return `${this.paragraph(runXml(spec.brand, {}), { style: 'Brand' })}${this.paragraph(runXml(spec.title, {}), { style: 'Title' })}${spec.subtitle ? this.paragraph(runXml(spec.subtitle, {}), { style: 'Subtitle' }) : ''}${facts}${this.paragraph('', { properties: `<w:pBdr><w:bottom w:val="single" w:sz="10" w:space="1" w:color="${hex(PAPER.accent)}"/></w:pBdr><w:spacing w:before="0" w:after="200" w:line="120" w:lineRule="exact"/>` })}`;
  }

  private facts(facts: readonly DocumentFact[]): string {
    const rows = facts.map((fact) => `<w:tr>${this.cell(this.paragraph(runXml(fact.label, { bold: true, color: PAPER.faint, size: 9 }), { style: 'Cell' }), 120)}${this.cell(this.paragraph(runXml(fact.value, { size: 9.5, color: fact.tone ? TONE_COLOURS[fact.tone].strong : PAPER.ink }), { style: 'Cell' }), WIDTH - 120)}</w:tr>`);
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(WIDTH)}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="${twips(120)}"/><w:gridCol w:w="${twips(WIDTH - 120)}"/></w:tblGrid>${rows.join('')}</w:tbl>`;
  }

  private contents(list: readonly { text: string; level: number }[]): string {
    const highest = Math.min(...list.map((item) => item.level));
    const lines = list.map((item, index) => this.paragraph(`<w:hyperlink w:anchor="part${index + 1}" w:history="1">${runXml(item.text, { bold: item.level === highest, color: item.level === highest ? PAPER.ink : PAPER.body })}</w:hyperlink>`, { style: 'Contents', indent: (item.level - highest) * 16 }));
    return `${this.paragraph(runXml(this.spec.words.contents, {}), { style: 'ContentsTitle' })}${lines.join('')}${this.paragraph('<w:r><w:br w:type="page"/></w:r>')}`;
  }

  private blocks(blocks: readonly DocumentBlock[], place: Place): string {
    return blocks.map((block, index) => this.block(block, place) + (this.boxed(block) && index < blocks.length - 1 ? this.gap() : '')).join('');
  }

  private boxed(block: DocumentBlock): boolean {
    return ['table', 'panel', 'cards', 'code'].includes(block.kind) || (block.kind === 'quote' && Boolean(block.tone));
  }

  private gap(points = 6): string {
    return this.paragraph('', { properties: `<w:spacing w:before="0" w:after="0" w:line="${twips(points)}" w:lineRule="exact"/>` });
  }

  private block(block: DocumentBlock, place: Place): string {
    switch (block.kind) {
      case 'heading':
        return this.heading(block.level, block.children, place);
      case 'paragraph': {
        const [only] = block.children;
        const picture = block.children.length === 1 && only.kind === 'image' ? /^data:image\/[a-z]+;base64,(.+)$/.exec(only.src) : null;
        if (picture && only.kind === 'image') return this.image(only.alt, picture[1], place);
        return this.paragraph(this.runs(block.children, place.look), { style: place.style, indent: place.indent });
      }
      case 'rule':
        return this.paragraph('', { properties: `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${hex(PAPER.line)}"/></w:pBdr>` });
      case 'list':
        return this.list(block, place);
      case 'quote':
        return block.tone
          ? this.panel({ tone: NOTE_TONES[block.tone], tag: this.spec.words.notes[block.tone], title: '', blocks: block.blocks }, place)
          : this.blocks(block.blocks, { ...place, style: 'Quote', look: { ...place.look, color: PAPER.body }, indent: place.indent + 14 });
      case 'table':
        return this.table(block.head, block.rows, block.align, place);
      case 'code':
        return this.code(block.lang, block.code, place);
      case 'cards':
        return this.cards(block.items, place);
      case 'panel':
        return this.panel(block, place);
      case 'chart':
        return this.drawing(chartDrawing(block.spec, { width: place.width / PX, locale: this.spec.locale, rest: this.spec.words.other }), place);
      case 'meter':
        return this.meter(block, place);
      case 'image':
        return this.image(block.name, block.data, place);
      case 'page':
        return this.paragraph('<w:r><w:br w:type="page"/></w:r>');
    }
  }

  private heading(level: number, children: readonly Inline[], place: Place): string {
    const listed = level <= 2 && !place.indent && place.width === WIDTH;
    const text = inlineText(children);
    if (listed) this.headings.push(text);
    const id = (this.marks += 1);
    const name = listed ? `part${this.headings.length}` : `mark${id}`;
    return this.paragraph(`<w:bookmarkStart w:id="${id}" w:name="${name}"/>${this.runs(children)}<w:bookmarkEnd w:id="${id}"/>`, { style: `Heading${Math.min(6, level)}` });
  }

  private list(block: Extract<Block, { kind: 'list' }>, place: Place): string {
    const level = Math.min(8, place.list + 1);
    const id = this.numbers.push({ id: this.numbers.length + 1, ordered: block.ordered, start: block.start });
    const indent = 18 * (level + 1) + (place.list < 0 ? place.indent : place.indent - 18 * level);
    return block.items
      .map((item) => {
        const [first, ...rest] = item.blocks;
        const lead = item.checked === null ? '' : runXml(item.checked ? '☑ ' : '☐ ', { color: item.checked ? PAPER.ok : PAPER.faint });
        const numbered = item.checked === null ? `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>` : '';
        const body = first?.kind === 'paragraph' ? this.runs(first.children, place.look) : '';
        const inner: Place = { ...place, list: level, indent };
        const own = `<w:p><w:pPr><w:pStyle w:val="ListItem"/>${numbered}<w:spacing w:after="${block.loose ? 100 : 40}"/><w:ind w:left="${twips(indent)}" w:hanging="${twips(item.checked === null ? 18 : 16)}"/></w:pPr>${lead}${body}</w:p>`;
        return own + this.blocks(first?.kind === 'paragraph' ? rest : item.blocks, inner);
      })
      .join('');
  }

  private cell(content: string, width: number, options: { fill?: string; borders?: string; span?: number; margin?: string } = {}): string {
    return `<w:tc><w:tcPr><w:tcW w:w="${twips(width)}" w:type="dxa"/>${options.borders ? `<w:tcBorders>${options.borders}</w:tcBorders>` : ''}${options.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${hex(options.fill)}"/>` : ''}${options.margin ?? ''}</w:tcPr>${content}</w:tc>`;
  }

  private table(head: readonly Inline[][], rows: readonly Inline[][][], align: readonly Align[], place: Place): string {
    const columns = Math.max(1, head.length, ...rows.map((row) => row.length));
    const room = place.width - place.indent;
    const plain = { face: 'regular' as const, size: 9.5, color: PAPER.ink };
    const strong = { ...plain, face: 'bold' as const };
    const sample = rows.slice(0, 200);
    const measured = Array.from({ length: columns }, (_, column) => {
      const cells = sample.map((row) => row[column] ?? []);
      return {
        least: Math.min(140, Math.max(20, longestWord(head[column] ?? [], strong), ...cells.map((cell) => longestWord(cell, plain)))) + 13,
        natural: Math.min(room * 0.7, Math.max(24, naturalWidth(head[column] ?? [], strong), ...cells.map((cell) => naturalWidth(cell, plain)))) + 13,
      };
    });
    const widths = columnWidths(measured.map((item) => item.least), measured.map((item) => item.natural), room);
    const line = (cells: readonly Inline[][], header: boolean, index: number) =>
      `<w:tr>${header ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${widths
        .map((width, column) => this.cell(this.paragraph(this.runs(cells[column] ?? [], { bold: header || undefined, size: 9.5 }), { style: 'Cell', properties: align[column] && align[column] !== 'left' ? `<w:jc w:val="${align[column]}"/>` : '' }), width, { fill: header ? '#e9eef7' : index % 2 ? '#f8fafd' : undefined }))
        .join('')}</w:tr>`;
    const titled = head.some((cell) => cell.length);
    const edge = (side: string, size = 4) => `<w:${side} w:val="single" w:sz="${size}" w:space="0" w:color="${hex(PAPER.line)}"/>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(room)}" w:type="dxa"/>${place.indent ? `<w:tblInd w:w="${twips(place.indent)}" w:type="dxa"/>` : ''}<w:tblBorders>${edge('top')}${edge('bottom')}${edge('insideH')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${twips(width)}"/>`).join('')}</w:tblGrid>${titled ? line(head, true, 0) : ''}${rows.map((row, index) => line(row, false, index)).join('')}</w:tbl>`;
  }

  private panel(block: { tone: DocumentTone; tag: string; title: string; blocks: readonly DocumentBlock[] }, place: Place): string {
    const tone = TONE_COLOURS[block.tone];
    const tag = block.tag ? runXml(block.title ? `${block.tag}   ` : block.tag, { bold: true, color: tone.strong, size: 9 }) : '';
    const title = block.tag || block.title ? this.paragraph(`${tag}${runXml(block.title, { bold: true, size: 11 })}`, { properties: '<w:keepNext/>' }) : '';
    const width = place.width - place.indent;
    const inner = this.blocks(block.blocks, { ...place, width: width - 28, indent: 0, list: -1 });
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/>${place.indent ? `<w:tblInd w:w="${twips(place.indent)}" w:type="dxa"/>` : ''}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="${twips(width)}"/></w:tblGrid><w:tr>${this.cell(this.closed(`${title}${inner}`), width, { fill: tone.soft, borders: `<w:left w:val="single" w:sz="24" w:space="0" w:color="${hex(tone.strong)}"/>`, margin: '<w:tcMar><w:top w:w="120" w:type="dxa"/><w:left w:w="220" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="200" w:type="dxa"/></w:tcMar>' })}</w:tr></w:tbl>`;
  }

  private closed(content: string): string {
    return content.endsWith('</w:p>') ? content : `${content}${this.gap(2)}`;
  }

  private cards(items: readonly DocumentFact[], place: Place): string {
    const columns = items.length === 5 ? 5 : Math.min(4, items.length);
    const width = (place.width - place.indent) / columns;
    const edge = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${hex(PAPER.line)}"/>`;
    const rows: string[] = [];
    for (let from = 0; from < items.length; from += columns) {
      const row = Array.from({ length: columns }, (_, index) => items[from + index]);
      rows.push(
        `<w:tr>${row
          .map((item) =>
            this.cell(
              item ? `${this.paragraph(runXml(item.label, { color: PAPER.faint, size: 8.5 }), { style: 'Cell' })}${this.paragraph(runXml(item.value, { bold: true, size: 15, color: item.tone ? TONE_COLOURS[item.tone].strong : PAPER.ink }), { style: 'Cell' })}` : this.paragraph('', { style: 'Cell' }),
              width,
              { fill: item ? PAPER.soft : undefined, borders: item?.tone && item.tone !== 'plain' ? `<w:left w:val="single" w:sz="18" w:space="0" w:color="${hex(TONE_COLOURS[item.tone].strong)}"/>` : '' },
            ),
          )
          .join('')}</w:tr>`,
      );
    }
    return `<w:tbl><w:tblPr><w:tblW w:w="${twips(width * columns)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(edge).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${twips(width)}"/>`.repeat(columns)}</w:tblGrid>${rows.join('')}</w:tbl>`;
  }

  private meter(block: { label: string; value: string; share: number; tone: DocumentTone }, place: Place): string {
    const width = place.width - place.indent;
    const share = Math.min(1, Math.max(0, block.share));
    const line = this.paragraph(`${runXml(block.label, {})}<w:r><w:tab/></w:r>${runXml(block.value, { bold: true })}`, { properties: `<w:keepNext/><w:tabs><w:tab w:val="right" w:pos="${twips(width)}"/></w:tabs><w:spacing w:after="40"/>` });
    const parts = [{ part: share, color: TONE_COLOURS[block.tone].strong }, { part: 1 - share, color: PAPER.line }].filter((item) => item.part > 0.004);
    const thin = this.paragraph('', { properties: '<w:spacing w:before="0" w:after="0" w:line="100" w:lineRule="exact"/>' });
    const bar = `<w:tbl><w:tblPr><w:tblW w:w="${twips(width)}" w:type="dxa"/>${place.indent ? `<w:tblInd w:w="${twips(place.indent)}" w:type="dxa"/>` : ''}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${parts.map((item) => `<w:gridCol w:w="${twips(width * item.part)}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:trHeight w:val="110" w:hRule="exact"/></w:trPr>${parts.map((item) => this.cell(thin, width * item.part, { fill: item.color })).join('')}</w:tr></w:tbl>`;
    return `${line}${bar}${this.gap(8)}`;
  }

  private code(lang: string, code: string, place: Place): string {
    const figure = figureOf(lang, code, { locale: this.spec.locale, words: this.spec.words, width: (place.width - place.indent) / PX });
    const cells = (text: string): Inline[] => (text ? [{ kind: 'text', text }] : []);
    if (figure?.kind === 'drawing') return this.drawing(figure.drawing, place);
    if (figure?.kind === 'table') return this.table((figure.rows[0] ?? []).map(cells), figure.rows.slice(1).map((row) => row.map(cells)), [], place);
    if (figure?.kind === 'svg') return this.missing(figure.title, place);
    const runs = highlight(code.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\n+$/, ''), lang)
      .map((token) => {
        const properties = `<w:rPr><w:color w:val="${hex(tokenColor(token.kind))}"/></w:rPr>`;
        return `<w:r>${properties}${token.text.split('\n').map((part) => (part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : '')).join('<w:br/>')}</w:r>`;
      })
      .join('');
    return this.paragraph(runs, { style: 'Code', indent: place.indent ? place.indent + 6 : 0 });
  }

  private drawing(drawing: Drawing, place: Place): string {
    const png = drawingPng(drawing, 3);
    if (!png) return this.missing(drawing.title, place);
    const scale = Math.min(PX, (place.width - place.indent) / drawing.width, 620 / drawing.height);
    return this.picture(png, 'png', drawing.title, drawing.width * scale, drawing.height * scale, place);
  }

  private missing(name: string, place: Place): string {
    return this.paragraph(runXml(`${this.spec.words.picture}${name ? `: ${name}` : ''}`, { italic: true, color: PAPER.faint }), { indent: place.indent });
  }

  private picture(data: Buffer, extension: string, title: string, width: number, height: number, place: Place): string {
    const file = `media/image${this.media.length + 1}.${extension}`;
    this.media.push({ name: `word/${file}`, data });
    const id = (this.pictures += 1);
    const name = xml((title || this.spec.words.picture).slice(0, 240));
    const [cx, cy] = [Math.round(width * EMU_PT), Math.round(height * EMU_PT)];
    const picture = `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${this.relation('image', file)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`;
    const inline = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="${name}" descr="${name}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">${picture}</a:graphicData></a:graphic></wp:inline></w:drawing>`;
    return this.paragraph(`<w:r>${inline}</w:r>`, { properties: '<w:spacing w:before="60" w:after="120"/><w:jc w:val="center"/>', indent: place.indent });
  }

  private image(name: string, data: string, place: Place): string {
    const bytes = Buffer.from(data, 'base64');
    const facts = readImage(bytes);
    if (!facts || facts.mediaType === 'image/webp') return this.missing(name, place);
    const scale = Math.min(PX, (place.width - place.indent) / facts.width, 560 / facts.height);
    return this.picture(bytes, facts.mediaType === 'image/jpeg' ? 'jpeg' : facts.mediaType.slice(6), name, facts.width * scale, facts.height * scale, place);
  }
}

const HEADING_SIZES = [17, 14, 12, 11, 10.5, 10.5];

function stylesXml(language: string): string {
  const style = (id: string, name: string, paragraph: string, run: string, options: { base?: string; next?: string; kind?: string; extra?: string } = {}) =>
    `<w:style w:type="${options.kind ?? 'paragraph'}" w:styleId="${id}"><w:name w:val="${name}"/>${options.base ? `<w:basedOn w:val="${options.base}"/>` : ''}${options.next ? `<w:next w:val="${options.next}"/>` : ''}${options.extra ?? ''}<w:qFormat/>${paragraph ? `<w:pPr>${paragraph}</w:pPr>` : ''}${run ? `<w:rPr>${run}</w:rPr>` : ''}</w:style>`;
  const headings = HEADING_SIZES.map((size, index) =>
    style(`Heading${index + 1}`, `heading ${index + 1}`, `<w:keepNext/><w:keepLines/><w:spacing w:before="${360 - index * 45}" w:after="${index < 2 ? 100 : 70}"/><w:outlineLvl w:val="${index}"/>`, `<w:b/><w:color w:val="${hex(PAPER.ink)}"/><w:sz w:val="${size * 2}"/>`, { base: 'Normal', next: 'Normal' }),
  ).join('');
  const edge = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="6" w:color="${hex(PAPER.line)}"/>`;
  return `${XML_HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:color w:val="${hex(PAPER.ink)}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="${language}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="130" w:line="290" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="20"/></w:rPr></w:style>`,
    style('Title', 'Title', '<w:keepNext/><w:spacing w:before="40" w:after="80" w:line="260" w:lineRule="auto"/>', `<w:b/><w:sz w:val="46"/>`, { base: 'Normal', next: 'Normal' }),
    style('Subtitle', 'Subtitle', '<w:spacing w:after="160"/>', `<w:color w:val="${hex(PAPER.body)}"/><w:sz w:val="23"/>`, { base: 'Normal', next: 'Normal' }),
    style('Brand', 'Brand', '<w:keepNext/><w:spacing w:after="60"/>', `<w:b/><w:color w:val="${hex(PAPER.accent)}"/><w:sz w:val="19"/>`, { base: 'Normal' }),
    headings,
    style('ListItem', 'List Paragraph', '<w:contextualSpacing/>', '', { base: 'Normal' }),
    style('Cell', 'Table Text', '<w:spacing w:before="0" w:after="0" w:line="264" w:lineRule="auto"/>', '', { base: 'Normal' }),
    style('Quote', 'Quote', `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${hex(PAPER.strong)}"/></w:pBdr>`, `<w:color w:val="${hex(PAPER.body)}"/>`, { base: 'Normal' }),
    style('Code', 'Code', `<w:pBdr>${['top', 'left', 'bottom', 'right'].map(edge).join('')}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${hex(PAPER.soft)}"/><w:spacing w:before="100" w:after="100" w:line="250" w:lineRule="auto"/><w:ind w:left="140" w:right="140"/>`, '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:noProof/><w:sz w:val="17"/>', { base: 'Normal' }),
    style('ContentsTitle', 'Contents Title', '<w:spacing w:before="120" w:after="100"/>', '<w:b/><w:sz w:val="26"/>', { base: 'Normal' }),
    style('Contents', 'Contents Entry', '<w:spacing w:after="50"/>', '', { base: 'Normal' }),
    style('Hyperlink', 'Hyperlink', '', `<w:color w:val="${hex(PAPER.accent)}"/><w:u w:val="single"/>`, { kind: 'character' }),
  ].join('')}</w:styles>`;
}

function numberingXml(numbers: readonly { id: number; ordered: boolean; start: number }[]): string {
  const marks = ['•', '◦', '▪'];
  const levels = (ordered: boolean) =>
    Array.from({ length: 9 }, (_, level) => {
      const text = ordered ? `%${level + 1}.` : marks[level % 3];
      const format = ordered ? 'decimal' : 'bullet';
      return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${360 * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
    }).join('');
  return `${XML_HEAD}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="multilevel"/>${levels(true)}</w:abstractNum>${numbers
    .map((item) => `<w:num w:numId="${item.id}"><w:abstractNumId w:val="${item.ordered ? 1 : 0}"/>${item.ordered ? Array.from({ length: 9 }, (_, level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${item.start}"/></w:lvlOverride>`).join('') : ''}</w:num>`)
    .join('')}</w:numbering>`;
}

function edgeXml(kind: 'hdr' | 'ftr', content: string): string {
  return `${XML_HEAD}<w:${kind} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${RELATIONS}">${content}</w:${kind}>`;
}

function footerXml(spec: DocumentSpec): string {
  const look: RunLook = { size: 8, color: PAPER.faint };
  const field = (name: string) => `<w:r><w:rPr><w:color w:val="${hex(PAPER.faint)}"/><w:sz w:val="16"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="${hex(PAPER.faint)}"/><w:sz w:val="16"/></w:rPr><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${runXml('1', look)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const page = spec.words.page
    .split(/(\{pages?\})/)
    .map((part) => (part === '{page}' ? field('PAGE') : part === '{pages}' ? field('NUMPAGES') : runXml(part, look)))
    .join('');
  const line = `<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="${hex(PAPER.line)}"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${twips(WIDTH)}"/></w:tabs><w:spacing w:after="0"/></w:pPr>${runXml([spec.title, spec.madeAt].filter(Boolean).join(' · ').slice(0, 110), look)}<w:r><w:tab/></w:r>${page}</w:p>`;
  return edgeXml('ftr', line);
}

const headerXml = (spec: DocumentSpec) =>
  edgeXml('hdr', `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="6" w:color="${hex(PAPER.line)}"/></w:pBdr><w:tabs><w:tab w:val="right" w:pos="${twips(WIDTH)}"/></w:tabs><w:spacing w:after="0"/></w:pPr>${runXml(spec.title.slice(0, 90), { bold: true, size: 8, color: PAPER.body })}<w:r><w:tab/></w:r>${runXml(spec.brand, { size: 8, color: PAPER.faint })}</w:p>`);

/** The document as a Word file, with real headings, lists, tables and editable drawings. */
export function docxDocument(spec: DocumentSpec): Buffer {
  const writer = new DocxWriter(spec);
  const body = writer.body();
  const section = `<w:sectPr><w:headerReference w:type="default" r:id="rId4"/><w:headerReference w:type="first" r:id="rId6"/><w:footerReference w:type="default" r:id="rId5"/><w:footerReference w:type="first" r:id="rId5"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1340" w:right="1134" w:bottom="1240" w:left="1134" w:header="640" w:footer="560" w:gutter="0"/><w:titlePg/></w:sectPr>`;
  const main = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const parts: ZipEntry[] = [
    {
      name: '[Content_Types].xml',
      data: typesXml(
        { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif' },
        {
          '/word/document.xml': `${main}.document.main+xml`,
          '/word/styles.xml': `${main}.styles+xml`,
          '/word/numbering.xml': `${main}.numbering+xml`,
          '/word/settings.xml': `${main}.settings+xml`,
          '/word/header1.xml': `${main}.header+xml`,
          '/word/header2.xml': `${main}.header+xml`,
          '/word/footer1.xml': `${main}.footer+xml`,
          '/docProps/core.xml': CORE_TYPE,
        },
      ),
    },
    { name: '_rels/.rels', data: relationsXml([{ id: 'rId1', type: 'officeDocument', target: 'word/document.xml' }, { id: 'rId2', type: CORE_RELATION, target: 'docProps/core.xml' }]) },
    { name: 'docProps/core.xml', data: coreXml({ title: spec.title, author: spec.brand, at: spec.at, language: spec.locale }) },
    { name: 'word/document.xml', data: `${XML_HEAD}<w:document ${NAMES}><w:body>${body}${section}</w:body></w:document>` },
    { name: 'word/styles.xml', data: stylesXml(spec.locale) },
    { name: 'word/numbering.xml', data: numberingXml(writer.numbers) },
    { name: 'word/settings.xml', data: `${XML_HEAD}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:defaultTabStop w:val="708"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    { name: 'word/header1.xml', data: headerXml(spec) },
    { name: 'word/header2.xml', data: edgeXml('hdr', '<w:p/>') },
    { name: 'word/footer1.xml', data: footerXml(spec) },
    {
      name: 'word/_rels/document.xml.rels',
      data: relationsXml([
        { id: 'rId1', type: 'styles', target: 'styles.xml' },
        { id: 'rId2', type: 'numbering', target: 'numbering.xml' },
        { id: 'rId3', type: 'settings', target: 'settings.xml' },
        { id: 'rId4', type: 'header', target: 'header1.xml' },
        { id: 'rId5', type: 'footer', target: 'footer1.xml' },
        { id: 'rId6', type: 'header', target: 'header2.xml' },
        ...writer.relations,
      ]),
    },
    ...writer.media,
  ];
  return zip(parts, new Date(spec.at));
}
