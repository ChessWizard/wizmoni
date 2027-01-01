import { deflateSync } from 'node:zlib';
import type { Drawing, Shape, Step } from '@/core/drawing/shapes';
import { roundedBox } from '@/core/drawing/shapes';
import type { PdfImage } from './images';
import type { Face, PdfRun } from './pdf-text';
import { BOX_ARMS, BOX_FILL, pdfRuns, runsWidth } from './pdf-text';

export interface PdfPage {
  ops: string[];
  body: number;
  links: { x: number; y: number; w: number; h: number; href?: string; page?: number; top?: number }[];
}

export interface PdfInfo {
  title: string;
  author: string;
  language: string;
  at: number;
}

export interface Paint {
  fill?: string;
  stroke?: string;
  weight?: number;
  dash?: readonly number[];
}

interface Mark {
  level: number;
  title: string;
  page: number;
  y: number;
}

const FONTS = ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Courier', 'Courier-Bold', 'Symbol', 'ZapfDingbats'];

export function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function rgb(color: string): string {
  return [1, 3, 5].map((at) => num(Math.round((parseInt(color.slice(at, at + 2), 16) / 255) * 1000) / 1000)).join(' ');
}

const escape = (codes: string) => codes.replace(/[\\()]/g, (char) => `\\${char}`);

export function utf16(text: string): string {
  let out = 'FEFF';
  for (let index = 0; index < text.length; index += 1) out += text.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase();
  return `<${out}>`;
}

const pdfDate = (at: number) => `D:${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`;

const uri = (href: string) => {
  try {
    return new URL(href).href.replace(/[^\x21-\x7e]/g, encodeURIComponent).replace(/[\\()]/g, (char) => `\\${char}`);
  } catch {
    return null;
  }
};

/** Pages of a PDF measured from the top left corner: text, shapes, pictures, links and bookmarks. */
export class PdfCanvas {
  readonly pages: PdfPage[] = [];
  private current = 0;
  private readonly images: PdfImage[] = [];
  private readonly marks: Mark[] = [];

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  get page(): PdfPage {
    return this.pages[this.current];
  }

  addPage(): PdfPage {
    this.current = this.pages.push({ ops: [], body: 0, links: [] }) - 1;
    return this.page;
  }

  /** Draws on a page that is already written, under everything from `at` on. */
  behind(index: number, at: number, draw: () => void): void {
    const page = this.pages[index];
    const back = this.current;
    const kept = page.ops;
    page.ops = [];
    this.current = index;
    draw();
    kept.splice(at, 0, ...page.ops);
    page.ops = kept;
    this.current = back;
  }

  text(x: number, baseline: number, text: string | readonly PdfRun[], face: Face, size: number, color: string): number {
    const runs = typeof text === 'string' ? pdfRuns(text, face) : text;
    let at = x;
    let parts = '';
    let from = x;
    const flush = () => {
      if (parts) this.page.ops.push(`BT ${rgb(color)} rg ${num(from)} ${num(this.height - baseline)} Td ${parts}ET`);
      parts = '';
    };
    for (const run of runs) {
      if (run.font === 'BX') {
        flush();
        this.boxes(at, baseline, run.codes, size, color);
        at += (run.width * size) / 1000;
        from = at;
        continue;
      }
      parts += `/${run.font} ${num(size)} Tf (${escape(run.codes)}) Tj `;
      at += (run.width * size) / 1000;
    }
    flush();
    return at - x;
  }

  private boxes(x: number, baseline: number, cells: string, size: number, color: string): void {
    const w = size * 0.6;
    const top = baseline - size * 0.98;
    const h = size * 1.45;
    const middle = baseline - size * 0.3;
    let at = x;
    for (const cell of cells) {
      const fill = BOX_FILL[cell];
      if (fill) this.rect(at + w * fill[0], baseline - size * 0.75 + size * 0.95 * fill[1], w * fill[2], size * 0.95 * fill[3], { fill: shade(color, fill[4]) });
      else {
        const arms = BOX_ARMS[cell] ?? '';
        const steps: Step[] = [];
        const centre = at + w / 2;
        if (arms.includes('l')) steps.push(['M', at, middle], ['L', centre, middle]);
        if (arms.includes('r')) steps.push(['M', centre, middle], ['L', at + w, middle]);
        if (arms.includes('u')) steps.push(['M', centre, top], ['L', centre, middle]);
        if (arms.includes('d')) steps.push(['M', centre, middle], ['L', centre, top + h]);
        if (steps.length) this.steps(steps, { stroke: color, weight: size * 0.06 });
      }
      at += w;
    }
  }

  rect(x: number, y: number, w: number, h: number, paint: Paint & { r?: number }): void {
    if (w <= 0 || h <= 0) return;
    if (paint.r) {
      this.steps(roundedBox(x, y, w, h, paint.r), paint);
      return;
    }
    this.page.ops.push(rectOps(this.height, x, y, w, h, paint));
  }

  line(x1: number, y1: number, x2: number, y2: number, color: string, weight = 0.6): void {
    this.steps([['M', x1, y1], ['L', x2, y2]], { stroke: color, weight });
  }

  steps(steps: readonly Step[], paint: Paint): void {
    const ops = pathOps(this.height, steps, paint);
    if (ops) this.page.ops.push(ops);
  }

  drawing(drawing: Drawing, x: number, y: number, scale: number): void {
    const px = (value: number) => x + value * scale;
    const py = (value: number) => y + value * scale;
    for (const shape of drawing.shapes) this.shape(shape, px, py, scale);
  }

  private shape(shape: Shape, px: (value: number) => number, py: (value: number) => number, scale: number): void {
    const paint = (item: Paint): Paint => ({ fill: item.fill, stroke: item.stroke, weight: (item.weight ?? 1) * scale, dash: item.dash?.map((part) => part * scale) });
    if (shape.kind === 'rect') this.rect(px(shape.x), py(shape.y), shape.w * scale, shape.h * scale, { ...paint(shape), r: shape.r ? shape.r * scale : undefined });
    else if (shape.kind === 'path') this.steps(shape.steps.map((step) => placed(step, px, py)), paint(shape));
    else {
      const face: Face = shape.bold ? 'bold' : 'regular';
      const runs = pdfRuns(shape.text, face);
      const size = shape.size * scale;
      const width = runsWidth(runs, size);
      const from = shape.anchor === 'middle' ? width / 2 : shape.anchor === 'end' ? width : 0;
      if (shape.turn) this.turned(px(shape.x), py(shape.y), from, runs, size, shape.color, shape.turn);
      else this.text(px(shape.x) - from, py(shape.y), runs, face, size, shape.color);
    }
  }

  private turned(x: number, y: number, from: number, runs: readonly PdfRun[], size: number, color: string, turn: number): void {
    const angle = (-turn * Math.PI) / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const parts = runs.filter((run) => run.font !== 'BX').map((run) => `/${run.font} ${num(size)} Tf (${escape(run.codes)}) Tj `);
    const spin = [cos, sin, -sin, cos].map((value) => String(Math.round(value * 10_000) / 10_000));
    this.page.ops.push(`BT ${rgb(color)} rg ${spin.join(' ')} ${num(x - cos * from)} ${num(this.height - y - sin * from)} Tm ${parts.join('')}ET`);
  }

  image(image: PdfImage, x: number, y: number, w: number, h: number): void {
    let index = this.images.indexOf(image);
    if (index < 0) index = this.images.push(image) - 1;
    this.page.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /I${index + 1} Do Q`);
  }

  link(x: number, y: number, w: number, h: number, href: string): void {
    this.page.links.push({ x, y, w, h, href });
  }

  jump(x: number, y: number, w: number, h: number, page: number, top: number): void {
    this.page.links.push({ x, y, w, h, page, top });
  }

  bookmark(level: number, title: string, y: number): void {
    this.marks.push({ level, title, page: this.current, y });
  }

  finish(info: PdfInfo): Buffer {
    const objects: Buffer[] = [];
    const add = (body: Buffer | string) => objects.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
    const stream = (dictionary: string, data: Buffer) => add(Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream', 'latin1')]));
    const catalog = add('');
    const tree = add('');
    const encoding = add('<< /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [208 /Gbreve 221 /Idotaccent 222 /Scedilla 240 /gbreve 253 /dotlessi 254 /scedilla] >>');
    const fonts = FONTS.map((name, index) => add(`<< /Type /Font /Subtype /Type1 /BaseFont /${name}${index < 6 ? ` /Encoding ${encoding} 0 R` : ''} >>`));
    const pictures = this.images.map((image) => {
      const mask = image.alpha ? stream(`/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, image.alpha) : 0;
      return stream(`/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} ${image.dictionary}${mask ? ` /SMask ${mask} 0 R` : ''}`, image.data);
    });
    const resources = add(`<< /Font << ${fonts.map((id, index) => `/F${index + 1} ${id} 0 R`).join(' ')} >>${pictures.length ? ` /XObject << ${pictures.map((id, index) => `/I${index + 1} ${id} 0 R`).join(' ')} >>` : ''} >>`);
    const pages = this.pages.map(() => add(''));
    this.pages.forEach((page, index) => {
      const content = stream('/Filter /FlateDecode', deflateSync(Buffer.from(page.ops.join('\n'), 'latin1')));
      const links = page.links.flatMap((link) => {
        const rect = `/Rect [${num(link.x)} ${num(this.height - link.y - link.h)} ${num(link.x + link.w)} ${num(this.height - link.y)}] /Border [0 0 0]`;
        if (link.page !== undefined) return pages[link.page] ? [add(`<< /Type /Annot /Subtype /Link ${rect} /Dest [${pages[link.page]} 0 R /XYZ null ${num(this.height - (link.top ?? 0))} null] >>`)] : [];
        const target = uri(link.href ?? '');
        return target ? [add(`<< /Type /Annot /Subtype /Link ${rect} /A << /S /URI /URI (${target}) >> >>`)] : [];
      });
      objects[pages[index] - 1] = Buffer.from(
        `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(this.width)} ${num(this.height)}] /Resources ${resources} 0 R /Contents ${content} 0 R${links.length ? ` /Annots [${links.map((id) => `${id} 0 R`).join(' ')}]` : ''} >>`,
        'latin1',
      );
    });
    const outline = this.outline(add, objects, pages);
    objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${tree} 0 R /Lang (${info.language.replace(/[^A-Za-z-]/g, '')})${outline ? ` /Outlines ${outline} 0 R` : ''} /ViewerPreferences << /DisplayDocTitle true >> >>`, 'latin1');
    objects[tree - 1] = Buffer.from(`<< /Type /Pages /Kids [${pages.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`, 'latin1');
    const meta = add(`<< /Title ${utf16(info.title)} /Author ${utf16(info.author)} /Producer ${utf16('wizmoni')} /CreationDate (${pdfDate(info.at)}) >>`);
    return written(objects, catalog, meta);
  }

  private outline(add: (body: string) => number, objects: Buffer[], pages: readonly number[]): number {
    if (this.marks.length < 2) return 0;
    interface Node {
      mark: Mark;
      id: number;
      children: Node[];
    }
    const roots: Node[] = [];
    const open: Node[] = [];
    const root = add('');
    for (const mark of this.marks) {
      const node: Node = { mark, id: add(''), children: [] };
      while (open.length && open[open.length - 1].mark.level >= mark.level) open.pop();
      (open.length ? open[open.length - 1].children : roots).push(node);
      open.push(node);
    }
    const count = (nodes: readonly Node[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.children), 0);
    const write = (nodes: readonly Node[], parent: number) => {
      nodes.forEach((node, index) => {
        const { mark, children } = node;
        const near = `${nodes[index - 1] ? ` /Prev ${nodes[index - 1].id} 0 R` : ''}${nodes[index + 1] ? ` /Next ${nodes[index + 1].id} 0 R` : ''}`;
        const below = children.length ? ` /First ${children[0].id} 0 R /Last ${children[children.length - 1].id} 0 R /Count ${mark.level > 1 ? -count(children) : count(children)}` : '';
        objects[node.id - 1] = Buffer.from(`<< /Title ${utf16(mark.title.slice(0, 200))} /Parent ${parent} 0 R${near}${below} /Dest [${pages[mark.page]} 0 R /XYZ null ${num(this.height - mark.y)} null] >>`, 'latin1');
        write(children, node.id);
      });
    };
    write(roots, root);
    objects[root - 1] = Buffer.from(`<< /Type /Outlines /First ${roots[0].id} 0 R /Last ${roots[roots.length - 1].id} 0 R /Count ${roots.length} >>`, 'latin1');
    return root;
  }
}

function shade(color: string, share: number): string {
  return `#${[1, 3, 5].map((at) => Math.round(255 - (255 - parseInt(color.slice(at, at + 2), 16)) * share).toString(16).padStart(2, '0')).join('')}`;
}

function placed(step: Step, px: (value: number) => number, py: (value: number) => number): Step {
  if (step[0] === 'Z') return step;
  if (step[0] === 'C') return ['C', px(step[1]), py(step[2]), px(step[3]), py(step[4]), px(step[5]), py(step[6])];
  return [step[0], px(step[1]), py(step[2])];
}

const strokeOps = (paint: Paint) => `${rgb(paint.stroke ?? '#000000')} RG ${num(paint.weight ?? 1)} w 1 J 1 j ${paint.dash ? `[${paint.dash.map(num).join(' ')}] 0 d ` : ''}`;

const closing = (paint: Paint) => (paint.fill && paint.stroke ? 'B' : paint.fill ? 'f' : 'S');

export function rectOps(height: number, x: number, y: number, w: number, h: number, paint: Paint): string {
  return `q ${paint.fill ? `${rgb(paint.fill)} rg ` : ''}${paint.stroke ? strokeOps(paint) : ''}${num(x)} ${num(height - y - h)} ${num(w)} ${num(h)} re ${closing(paint)} Q`;
}

function pathOps(height: number, steps: readonly Step[], paint: Paint): string {
  if (!steps.length || (!paint.fill && !paint.stroke)) return '';
  const y = (value: number) => num(height - value);
  const path = steps
    .map((step) => {
      if (step[0] === 'Z') return 'h';
      if (step[0] === 'C') return `${num(step[1])} ${y(step[2])} ${num(step[3])} ${y(step[4])} ${num(step[5])} ${y(step[6])} c`;
      return `${num(step[1])} ${y(step[2])} ${step[0] === 'M' ? 'm' : 'l'}`;
    })
    .join(' ');
  return `q ${paint.fill ? `${rgb(paint.fill)} rg ` : ''}${paint.stroke ? strokeOps(paint) : ''}${path} ${closing(paint)} Q`;
}

function written(objects: readonly Buffer[], catalog: number, meta: number): Buffer {
  const head = Buffer.from('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n', 'latin1');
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
