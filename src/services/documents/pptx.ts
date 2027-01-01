import { PAPER, SERIES } from '@/core/drawing/shapes';
import type { Inline } from '@/core/markdown/parse';
import { inlineText } from '@/core/markdown/parse';
import type { ZipEntry } from '@/services/reports/zip';
import { zip } from '@/services/reports/zip';
import { readImage } from '@/core/files/model';
import type { Relation } from './ooxml';
import { CORE_RELATION, CORE_TYPE, MAIN_DRAWING, RELATIONS, XML_HEAD, coreXml, frameXml, hexColour, placedShapes, relationsXml, solid, toEmu, typesXml, xml } from './ooxml';
import type { Line, TextLook } from './pdf-lines';
import { drawingPng } from './png';
import type { Deck, SlideItem, SlidePage, SlidePara } from './slides';
import { LEAD, SLIDE, rowHeight } from './slides';
import { NIGHT, NIGHT_BAR, NIGHT_SOFT, UNDER, coverPlaces, titleSize } from './slides-pdf';

const NAMES = `xmlns:a="${MAIN_DRAWING}" xmlns:r="${RELATIONS}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const ROOM = SLIDE.width - SLIDE.side * 2;
const CODE_FACE = 'Courier New';
const MOST_SHAPES = 700;

const box = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${toEmu(x)}" y="${toEmu(y)}"/><a:ext cx="${toEmu(w)}" cy="${toEmu(h)}"/></a:xfrm>`;
const fontSize = (points: number) => Math.max(100, Math.round(points * 100));

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  link?: string;
}

class SlideWriter {
  readonly relations: Relation[] = [];
  private ids = 1;

  constructor(
    private readonly deck: Deck,
    private readonly page: SlidePage,
    private readonly addMedia: (data: Buffer, extension: string) => string,
  ) {
    this.relations.push({ id: 'rId1', type: 'slideLayout', target: `../slideLayouts/slideLayout${page.look === 'cover' ? 1 : page.look === 'content' ? 2 : 3}.xml` });
  }

  private id(): number {
    this.ids += 1;
    return this.ids;
  }

  private relation(type: string, target: string, outside = false): string {
    const found = this.relations.find((item) => item.type === type && item.target === target);
    if (found) return found.id;
    const id = `rId${this.relations.length + 1}`;
    this.relations.push({ id, type, target, outside });
    return id;
  }

  private properties(look: TextLook, style: RunStyle, tag = 'rPr'): string {
    const face = style.code || look.face.startsWith('mono') ? CODE_FACE : '';
    const strong = style.bold || look.face === 'bold' || look.face === 'boldItalic' || look.face === 'monoBold';
    const slanted = style.italic || look.face === 'italic' || look.face === 'boldItalic';
    return `<a:${tag} lang="${this.deck.locale}" sz="${fontSize(look.size * (style.code ? 0.92 : 1))}"${strong ? ' b="1"' : ' b="0"'}${slanted ? ' i="1"' : ''}${style.strike ? ' strike="sngStrike"' : ''} dirty="0">${solid(style.link ? PAPER.accent : look.color)}${face ? `<a:latin typeface="${face}"/><a:cs typeface="${face}"/>` : ''}${style.link ? `<a:hlinkClick r:id="${this.relation('hyperlink', style.link, true)}"/>` : ''}</a:${tag}>`;
  }

  private run(text: string, look: TextLook, style: RunStyle = {}): string {
    return text ? `<a:r>${this.properties(look, style)}<a:t>${xml(text)}</a:t></a:r>` : '';
  }

  private runs(nodes: readonly Inline[], look: TextLook, style: RunStyle = {}): string {
    return nodes
      .map((node) => {
        switch (node.kind) {
          case 'text':
            return this.run(node.text, look, style);
          case 'code':
            return this.run(node.text, look, { ...style, code: true });
          case 'strong':
            return this.runs(node.children, look, { ...style, bold: true });
          case 'em':
            return this.runs(node.children, look, { ...style, italic: true });
          case 'del':
            return this.runs(node.children, look, { ...style, strike: true });
          case 'break':
            return `<a:br>${this.properties(look, {})}</a:br>`;
          case 'link':
            return this.runs(node.children, look, /^(?:https?:\/\/|mailto:)/i.test(node.href) ? { ...style, link: node.href } : style);
          case 'image':
            return /^https?:\/\//i.test(node.src) ? this.run(node.alt || node.src, look, { ...style, link: node.src }) : this.run(node.alt, look, style);
        }
      })
      .join('');
  }

  private shape(name: string, place: string, body: string, options: { fill?: string; line?: string; geometry?: string; anchor?: string; inset?: readonly [number, number, number, number]; text?: boolean; holder?: string; fit?: boolean } = {}): string {
    const [left, top, right, bottom] = options.inset ?? [0, 0, 0, 0];
    const content = body
      ? `<p:txBody><a:bodyPr wrap="square" lIns="${toEmu(left)}" tIns="${toEmu(top)}" rIns="${toEmu(right)}" bIns="${toEmu(bottom)}" anchor="${options.anchor ?? 't'}">${options.fit ? '<a:normAutofit/>' : '<a:noAutofit/>'}</a:bodyPr><a:lstStyle/>${body}</p:txBody>`
      : '';
    const look = options.holder && !options.fill ? '' : `<a:prstGeom prst="${options.geometry ?? 'rect'}"><a:avLst/></a:prstGeom>${options.fill ? solid(options.fill) : '<a:noFill/>'}${options.line ? `<a:ln w="9525">${solid(options.line)}</a:ln>` : '<a:ln><a:noFill/></a:ln>'}`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${this.id()}" name="${xml(name)}"/><p:cNvSpPr${options.text ? ' txBox="1"' : ''}>${options.holder ? '<a:spLocks noGrp="1"/>' : ''}</p:cNvSpPr><p:nvPr>${options.holder ?? ''}</p:nvPr></p:nvSpPr><p:spPr>${place}${look}</p:spPr>${content}</p:sp>`;
  }

  private paragraph(para: SlidePara): string {
    const { size } = para.look;
    const mark = para.number !== null ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="${Math.max(1, para.number)}"/>` : para.mark ? `<a:buFont typeface="Arial"/><a:buChar char="${xml(para.mark)}"/>` : '<a:buNone/>';
    const hang = para.mark ? size * (para.number === null ? 1.05 : 1.4) : 0;
    const colour = para.mark ? `<a:buClr><a:srgbClr val="${hexColour(para.markColor)}"/></a:buClr>` : '';
    return `<a:p><a:pPr marL="${toEmu(para.indent)}" indent="${-toEmu(Math.min(hang, para.indent))}"><a:lnSpc><a:spcPct val="${Math.round((LEAD / 1.15) * 100_000)}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="${Math.round(para.after * 100)}"/></a:spcAft>${colour}${mark}</a:pPr>${this.runs(para.inlines, para.look)}${this.properties(para.look, {}, 'endParaRPr')}</a:p>`;
  }

  private lineRuns(line: Line): string {
    return line.pieces.map((piece) => this.run(piece.text, piece)).join('');
  }

  private item(item: SlideItem): string {
    switch (item.kind) {
      case 'text': {
        const body = item.paras.map((para) => this.paragraph(para)).join('');
        if (!item.tone) return this.shape('Text', box(item.x, item.y, item.w, item.h + 6), body, { text: true });
        return `${this.shape('Note', box(item.x, item.y, item.w, item.h), body, { fill: item.tone.soft, inset: [20, 10, 14, 8], anchor: 'ctr' })}${this.shape('Bar', box(item.x, item.y, 4, item.h), '', { fill: item.tone.strong })}`;
      }
      case 'code': {
        const lines = item.lines.map((line) => `<a:p><a:pPr marL="0" indent="0"><a:lnSpc><a:spcPts val="${Math.round(item.size * 136)}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/></a:pPr>${this.lineRuns(line)}${this.properties({ face: 'mono', size: item.size, color: PAPER.ink }, {}, 'endParaRPr')}</a:p>`);
        return this.shape('Code', box(item.x, item.y, item.w, item.h), lines.join(''), { fill: PAPER.soft, line: PAPER.line, inset: [16, 12, 10, 10] });
      }
      case 'table':
        return this.table(item);
      case 'drawing': {
        const shapes = item.drawing.shapes.length > MOST_SHAPES ? null : placedShapes(item.drawing, item.x, item.y, item.w / item.drawing.width);
        if (!shapes) {
          const png = drawingPng(item.drawing, 2);
          return png ? this.picture(png, 'png', item.drawing.title, item) : '';
        }
        const at = `<a:off x="${toEmu(item.x)}" y="${toEmu(item.y)}"/><a:ext cx="${toEmu(item.w)}" cy="${toEmu(item.h)}"/>`;
        const name = xml(item.drawing.title || this.deck.words.picture);
        const parts = shapes.map((shape) => {
          const id = this.id();
          const text = shape.text;
          const body = text
            ? `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="${text.align}"/>${this.run(text.value, { face: text.bold ? 'bold' : 'regular', size: text.size, color: text.color })}</a:p></p:txBody>`
            : '';
          return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr${text ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${frameXml(shape)}${shape.properties}</p:spPr>${body}</p:sp>`;
        });
        return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${this.id()}" name="${name}" descr="${name}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${at}${at.replace('a:off', 'a:chOff').replace('a:ext', 'a:chExt')}</a:xfrm></p:grpSpPr>${parts.join('')}</p:grpSp>`;
      }
      case 'image': {
        const type = readImage(item.data)?.mediaType;
        return type ? this.picture(item.data, type === 'image/jpeg' ? 'jpeg' : type.slice(6), item.name, item) : '';
      }
    }
  }

  private picture(data: Buffer, extension: string, name: string, item: { x: number; y: number; w: number; h: number }): string {
    const id = this.relation('image', `../media/${this.addMedia(data, extension)}`);
    const title = xml(name || this.deck.words.picture);
    return `<p:pic><p:nvPicPr><p:cNvPr id="${this.id()}" name="${title}" descr="${title}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${box(item.x, item.y, item.w, item.h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  }

  private table(item: Extract<SlideItem, { kind: 'table' }>): string {
    const { widths, head, rows, size } = item.layout;
    const none = (side: string) => `<a:${side} w="0"><a:noFill/></a:${side}>`;
    const cell = (inlines: readonly Inline[], column: number, look: TextLook, fill: string | null) => {
      const align = item.align[column] === 'right' ? 'r' : item.align[column] === 'center' ? 'ctr' : 'l';
      return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${align}"/>${this.runs(inlines, look)}${this.properties(look, {}, 'endParaRPr')}</a:p></a:txBody><a:tcPr marL="${toEmu(item.pad)}" marR="${toEmu(item.pad)}" marT="${toEmu(item.pad * 0.6)}" marB="${toEmu(item.pad * 0.6)}" anchor="ctr">${none('lnL')}${none('lnR')}${none('lnT')}<a:lnB w="9525">${solid(PAPER.line)}</a:lnB>${fill ? solid(fill) : '<a:noFill/>'}</a:tcPr></a:tc>`;
    };
    const line = (cells: readonly Inline[][], measured: readonly Line[][], strong: boolean, fill: string | null) => `<a:tr h="${toEmu(rowHeight(measured, size, item.pad))}">${widths.map((_, column) => cell(cells[column] ?? [], column, { face: strong ? 'bold' : 'regular', size, color: PAPER.ink }, fill)).join('')}</a:tr>`;
    const body = [...(head ? [line(item.head, head, true, '#e9eef7')] : []), ...item.rows.map((row, index) => line(row, rows[index], false, index % 2 ? '#f8fafd' : null))];
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${this.id()}" name="Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${toEmu(item.x)}" y="${toEmu(item.y)}"/><a:ext cx="${toEmu(item.w)}" cy="${toEmu(item.h)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${head ? ' firstRow="1"' : ''} bandRow="1"/><a:tblGrid>${widths.map((width) => `<a:gridCol w="${toEmu(width)}"/>`).join('')}</a:tblGrid>${body.join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }

  private title(): string {
    const { page } = this;
    const night = page.look === 'cover';
    const size = titleSize(page);
    const look: TextLook = { face: 'bold', size, color: night ? '#ffffff' : PAPER.ink };
    const body = `<a:p>${this.runs(page.title, look)}${this.properties(look, {}, 'endParaRPr')}</a:p>`;
    const places = coverPlaces(page);
    const place = page.look === 'content' ? '' : box(SLIDE.side, places.title - 4, ROOM, places.titleHeight + 8);
    return this.shape('Title', place, body, { holder: `<p:ph type="${night ? 'ctrTitle' : 'title'}"/>`, fit: true, anchor: 'ctr' });
  }

  slide(number: number): string {
    const { page, deck } = this;
    const parts = [this.title()];
    const places = coverPlaces(page);
    if (page.look !== 'content') parts.push(this.shape('Accent', box(SLIDE.side, places.bar, 64, 5), '', { fill: page.look === 'cover' ? NIGHT_BAR : PAPER.accent }));
    if (page.look === 'cover' && page.subtitle.length) {
      const look: TextLook = { face: 'regular', size: UNDER.size, color: NIGHT_SOFT };
      parts.push(this.shape('Subtitle', box(SLIDE.side, places.under - 2, ROOM, places.underHeight + 14), `<a:p>${this.runs(page.subtitle, look)}${this.properties(look, {}, 'endParaRPr')}</a:p>`, { holder: '<p:ph type="subTitle" idx="1"/>', fit: true }));
    }
    const small: TextLook = { face: 'regular', size: page.look === 'content' ? 10 : 11, color: page.look === 'cover' ? NIGHT_SOFT : PAPER.faint };
    const foot = page.look === 'content' ? deck.title : [deck.brand, deck.madeAt].filter(Boolean).join(' · ');
    parts.push(this.shape('Footer', box(SLIDE.side, SLIDE.height - 34, ROOM - 150, 18), `<a:p>${this.run(foot.slice(0, 120), small)}</a:p>`, { text: true }));
    if (page.look === 'content') {
      const field = `<a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum">${this.properties(small, {})}<a:t>${number}</a:t></a:fld>`;
      parts.push(this.shape('Number', box(SLIDE.width - SLIDE.side - 80, SLIDE.height - 34, 80, 18), `<a:p><a:pPr algn="r"/>${field}</a:p>`, { text: true }));
    }
    parts.push(...page.items.map((item) => this.item(item)));
    return `${XML_HEAD}<p:sld ${NAMES}><p:cSld><p:spTree>${TREE}${parts.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  }
}

function themeXml(name: string): string {
  const colours: [string, string][] = [['dk1', PAPER.ink], ['lt1', '#ffffff'], ['dk2', NIGHT], ['lt2', PAPER.soft], ...SERIES.slice(0, 6).map((color, index): [string, string] => [`accent${index + 1}`, color]), ['hlink', PAPER.accent], ['folHlink', PAPER.body]];
  const font = (tag: string) => `<a:${tag}><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface="Arial"/></a:${tag}>`;
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = (width: number) => `<a:ln w="${width}">${fill}<a:prstDash val="solid"/></a:ln>`;
  const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
  return `${XML_HEAD}<a:theme xmlns:a="${MAIN_DRAWING}" name="${name}"><a:themeElements><a:clrScheme name="${name}">${colours.map(([tag, color]) => `<a:${tag}><a:srgbClr val="${hexColour(color)}"/></a:${tag}>`).join('')}</a:clrScheme><a:fontScheme name="${name}">${font('majorFont')}${font('minorFont')}</a:fontScheme><a:fmtScheme name="${name}"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6_350)}${line(12_700)}${line(19_050)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const holder = (id: number, name: string, type: string, place: string, body: string, properties: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0" ${properties}><a:normAutofit/></a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;

const bar = (id: number, x: number, y: number, w: number, h: number, color: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Accent"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${box(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid(color)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`;

const TITLE_PLACE = box(SLIDE.side, 28, ROOM, 54);
const line = (text: string) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`;
const background = (color: string) => `<p:bg><p:bgPr>${solid(color)}<a:effectLst/></p:bgPr></p:bg>`;

function masterXml(): string {
  const levels = Array.from({ length: 9 }, (_, index) => `<a:lvl${index + 1}pPr marL="${toEmu(18 * index)}" algn="l"><a:defRPr sz="${1800 - Math.min(3, index) * 100}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${index + 1}pPr>`).join('');
  return `${XML_HEAD}<p:sldMaster ${NAMES}><p:cSld>${background('#ffffff')}<p:spTree>${TREE}${holder(2, 'Title', 'type="title"', TITLE_PLACE, line('Title'), 'anchor="ctr"')}${holder(3, 'Text', 'type="body" idx="1"', box(SLIDE.side, SLIDE.top, ROOM, SLIDE.bottom - SLIDE.top), line('Text'), 'anchor="t"')}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${[1, 2, 3].map((index) => `<p:sldLayoutId id="${2147483648 + index}" r:id="rId${index}"/>`).join('')}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:buNone/><a:defRPr sz="2700" b="1"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${levels}</p:bodyStyle><p:otherStyle>${levels}</p:otherStyle></p:txStyles></p:sldMaster>`;
}

function layoutXml(kind: 'cover' | 'content' | 'section'): string {
  const parts =
    kind === 'content'
      ? `${holder(2, 'Title', 'type="title"', TITLE_PLACE, line('Title'), 'anchor="ctr"')}${bar(3, SLIDE.side, 88, 48, 3.5, PAPER.accent)}`
      : kind === 'cover'
        ? `${holder(2, 'Title', 'type="ctrTitle"', box(SLIDE.side, 140, ROOM, 150), line('Title'), 'anchor="b"')}${holder(3, 'Subtitle', 'type="subTitle" idx="1"', box(SLIDE.side, 308, ROOM, 130), line('Subtitle'), 'anchor="t"')}`
        : `${holder(2, 'Title', 'type="title"', box(SLIDE.side, 190, ROOM, 140), line('Title'), 'anchor="b"')}`;
  const type = kind === 'cover' ? 'title' : kind === 'section' ? 'secHead' : 'titleOnly';
  const name = kind === 'cover' ? 'Title slide' : kind === 'section' ? 'Section' : 'Title only';
  return `${XML_HEAD}<p:sldLayout ${NAMES} type="${type}" preserve="1"><p:cSld name="${name}">${kind === 'content' ? '' : background(kind === 'cover' ? NIGHT : PAPER.accentSoft)}<p:spTree>${TREE}${parts}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
}

const noteShape = (id: number, type: string, place: string, body: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type.includes('sldImg') ? 'Slide' : 'Notes'}"/><p:cNvSpPr><a:spLocks noGrp="1"${type.includes('sldImg') ? ' noRot="1" noChangeAspect="1"' : ''}/></p:cNvSpPr><p:nvPr><p:ph ${type}/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr>${body ? `<p:txBody><a:bodyPr/><a:lstStyle/>${body}</p:txBody>` : ''}</p:sp>`;

const notesMasterXml = () =>
  `${XML_HEAD}<p:notesMaster ${NAMES}><p:cSld>${background('#ffffff')}<p:spTree>${TREE}${noteShape(2, 'type="sldImg" idx="2"', `${box(54, 60, 432, 243)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, '')}${noteShape(3, 'type="body" sz="quarter" idx="3"', `${box(54, 330, 432, 320)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`, line('Notes'))}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`;

const notesXml = (text: string, locale: string) =>
  `${XML_HEAD}<p:notes ${NAMES}><p:cSld><p:spTree>${TREE}${noteShape(2, 'type="sldImg"', '', '')}${noteShape(3, 'type="body" idx="1"', '', text.split('\n').map((part) => `<a:p><a:r><a:rPr lang="${locale}"/><a:t>${xml(part)}</a:t></a:r></a:p>`).join(''))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;

/** The slides as a PowerPoint file with real titles, lists, tables, editable drawings and speaker notes. */
export function pptxDocument(deck: Deck): Buffer {
  const pages = deck.pages.length ? deck.pages : [{ look: 'cover' as const, title: [{ kind: 'text' as const, text: deck.title }], subtitle: [], items: [], notes: '' }];
  const media: ZipEntry[] = [];
  const addMedia = (data: Buffer, extension: string) => {
    const name = `image${media.length + 1}.${extension}`;
    media.push({ name: `ppt/media/${name}`, data });
    return name;
  };
  const noted = pages.some((page) => page.notes);
  const main = 'application/vnd.openxmlformats-officedocument.presentationml';
  const theme = 'application/vnd.openxmlformats-officedocument.theme+xml';
  const parts: ZipEntry[] = [];
  const types: Record<string, string> = {
    '/ppt/presentation.xml': `${main}.presentation.main+xml`,
    '/ppt/slideMasters/slideMaster1.xml': `${main}.slideMaster+xml`,
    '/ppt/theme/theme1.xml': theme,
    '/docProps/core.xml': CORE_TYPE,
    ...Object.fromEntries([1, 2, 3].map((index) => [`/ppt/slideLayouts/slideLayout${index}.xml`, `${main}.slideLayout+xml`])),
    ...(noted ? { '/ppt/notesMasters/notesMaster1.xml': `${main}.notesMaster+xml`, '/ppt/theme/theme2.xml': theme } : {}),
  };
  pages.forEach((page, index) => {
    const number = index + 1;
    const writer = new SlideWriter(deck, page, addMedia);
    parts.push({ name: `ppt/slides/slide${number}.xml`, data: writer.slide(number) });
    types[`/ppt/slides/slide${number}.xml`] = `${main}.slide+xml`;
    if (page.notes) {
      writer.relations.push({ id: `rId${writer.relations.length + 1}`, type: 'notesSlide', target: `../notesSlides/notesSlide${number}.xml` });
      types[`/ppt/notesSlides/notesSlide${number}.xml`] = `${main}.notesSlide+xml`;
      parts.push({ name: `ppt/notesSlides/notesSlide${number}.xml`, data: notesXml(page.notes, deck.locale) });
      parts.push({ name: `ppt/notesSlides/_rels/notesSlide${number}.xml.rels`, data: relationsXml([{ id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' }, { id: 'rId2', type: 'slide', target: `../slides/slide${number}.xml` }]) });
    }
    parts.push({ name: `ppt/slides/_rels/slide${number}.xml.rels`, data: relationsXml(writer.relations) });
  });
  const first = noted ? 3 : 2;
  const presentation = `${XML_HEAD}<p:presentation ${NAMES} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' : ''}<p:sldIdLst>${pages.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${first + index}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${toEmu(SLIDE.width)}" cy="${toEmu(SLIDE.height)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  return zip(
    [
      { name: '[Content_Types].xml', data: typesXml({ png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif' }, types) },
      { name: '_rels/.rels', data: relationsXml([{ id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' }, { id: 'rId2', type: CORE_RELATION, target: 'docProps/core.xml' }]) },
      { name: 'docProps/core.xml', data: coreXml({ title: deck.title, author: deck.brand, at: deck.at, language: deck.locale }) },
      { name: 'ppt/presentation.xml', data: presentation },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: relationsXml([
          { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
          ...(noted ? [{ id: 'rId2', type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' }] : []),
          ...pages.map((_, index) => ({ id: `rId${first + index}`, type: 'slide', target: `slides/slide${index + 1}.xml` })),
          { id: `rId${first + pages.length}`, type: 'theme', target: 'theme/theme1.xml' },
        ]),
      },
      { name: 'ppt/theme/theme1.xml', data: themeXml('wizmoni') },
      { name: 'ppt/slideMasters/slideMaster1.xml', data: masterXml() },
      { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: relationsXml([...[1, 2, 3].map((index) => ({ id: `rId${index}`, type: 'slideLayout', target: `../slideLayouts/slideLayout${index}.xml` })), { id: 'rId4', type: 'theme', target: '../theme/theme1.xml' }]) },
      ...(['cover', 'content', 'section'] as const).flatMap((kind, index): ZipEntry[] => [
        { name: `ppt/slideLayouts/slideLayout${index + 1}.xml`, data: layoutXml(kind) },
        { name: `ppt/slideLayouts/_rels/slideLayout${index + 1}.xml.rels`, data: relationsXml([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]) },
      ]),
      ...(noted
        ? [
            { name: 'ppt/notesMasters/notesMaster1.xml', data: notesMasterXml() },
            { name: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: relationsXml([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]) },
            { name: 'ppt/theme/theme2.xml', data: themeXml('wizmoni notes') },
          ]
        : []),
      ...parts,
      ...media,
    ],
    new Date(deck.at),
  );
}

export const slideTitles = (deck: Deck): string[] => deck.pages.map((page) => inlineText(page.title));
