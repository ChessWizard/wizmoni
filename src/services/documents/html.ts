import type { DocumentBlock, DocumentFact, DocumentSpec, DocumentTone } from '@/core/documents/model';
import { NOTE_TONES, TONE_COLOURS, figureOf, headingsOf } from '@/core/documents/model';
import { chartDrawing } from '@/core/drawing/chart';
import { PAPER, drawingSvg } from '@/core/drawing/shapes';
import { readImage } from '@/core/files/model';
import { highlight } from '@/core/markdown/highlight';
import type { Align, Block, Inline } from '@/core/markdown/parse';
import { inlineText } from '@/core/markdown/parse';
import { tokenColor } from './pdf-lines';

const safe = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const OUTSIDE = /^(?:https?:\/\/|mailto:)/i;

function inlines(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.kind) {
        case 'text':
          return safe(node.text);
        case 'code':
          return `<code>${safe(node.text)}</code>`;
        case 'strong':
          return `<strong>${inlines(node.children)}</strong>`;
        case 'em':
          return `<em>${inlines(node.children)}</em>`;
        case 'del':
          return `<del>${inlines(node.children)}</del>`;
        case 'break':
          return '<br>';
        case 'link':
          return OUTSIDE.test(node.href) ? `<a href="${safe(node.href)}" rel="noreferrer noopener">${inlines(node.children)}</a>` : inlines(node.children);
        case 'image':
          return /^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(node.src) ? `<img src="${safe(node.src)}" alt="${safe(node.alt)}">` : OUTSIDE.test(node.src) ? `<a href="${safe(node.src)}" rel="noreferrer noopener">${safe(node.alt || node.src)}</a>` : safe(node.alt);
      }
    })
    .join('');
}

const cellOf = (tag: 'td' | 'th', cell: readonly Inline[], align: Align) => `<${tag}${align && align !== 'left' ? ` class="${align}"` : ''}>${inlines(cell)}</${tag}>`;

const tableHtml = (head: readonly Inline[][], rows: readonly Inline[][][], align: readonly Align[]) =>
  `<div class="wide"><table>${head.some((cell) => cell.length) ? `<thead><tr>${head.map((cell, index) => cellOf('th', cell, align[index] ?? null)).join('')}</tr></thead>` : ''}<tbody>${rows.map((row) => `<tr>${row.map((cell, index) => cellOf('td', cell, align[index] ?? null)).join('')}</tr>`).join('')}</tbody></table></div>`;

const facts = (items: readonly DocumentFact[]) => (items.length ? `<dl>${items.map((item) => `<dt>${safe(item.label)}</dt><dd${item.tone ? ` class="t-${item.tone}"` : ''}>${safe(item.value)}</dd>`).join('')}</dl>` : '');

class Html {
  private parts = 0;

  constructor(private readonly spec: DocumentSpec) {}

  blocks(blocks: readonly DocumentBlock[], top = false): string {
    return blocks.map((block) => this.block(block, top)).join('\n');
  }

  private block(block: DocumentBlock, top: boolean): string {
    switch (block.kind) {
      case 'heading': {
        const level = Math.min(6, block.level + 1);
        const id = top && block.level <= 2 ? ` id="part-${(this.parts += 1)}"` : '';
        return `<h${level}${id}>${inlines(block.children)}</h${level}>`;
      }
      case 'paragraph':
        return `<p>${inlines(block.children)}</p>`;
      case 'rule':
        return '<hr>';
      case 'list':
        return this.list(block);
      case 'quote':
        return block.tone ? this.panel(NOTE_TONES[block.tone], this.spec.words.notes[block.tone], '', block.blocks) : `<blockquote>${this.blocks(block.blocks)}</blockquote>`;
      case 'table':
        return tableHtml(block.head, block.rows, block.align);
      case 'code':
        return this.code(block.lang, block.code);
      case 'cards':
        return `<div class="cards">${block.items.map((item) => `<div class="card t-${item.tone ?? 'plain'}"><span>${safe(item.label)}</span><b>${safe(item.value)}</b></div>`).join('')}</div>`;
      case 'panel':
        return this.panel(block.tone, block.tag, block.title, block.blocks);
      case 'chart':
        return `<figure>${drawingSvg(chartDrawing(block.spec, { locale: this.spec.locale, rest: this.spec.words.other }), null)}</figure>`;
      case 'meter':
        return `<div class="meter t-${block.tone}"><span>${safe(block.label)}</span><b>${safe(block.value)}</b><i><i style="width:${Math.round(Math.min(1, Math.max(0, block.share)) * 1000) / 10}%"></i></i></div>`;
      case 'image': {
        const type = readImage(Buffer.from(block.data, 'base64'))?.mediaType;
        return type ? `<figure><img src="data:${type};base64,${block.data.replace(/[^A-Za-z0-9+/=]/g, '')}" alt="${safe(block.name)}"></figure>` : '';
      }
      case 'page':
        return '<div class="page"></div>';
    }
  }

  private list(block: Extract<Block, { kind: 'list' }>): string {
    const items = block.items.map((item) => {
      const [first, ...rest] = item.blocks;
      const lead = !block.loose && first?.kind === 'paragraph' ? inlines(first.children) : first ? this.block(first, false) : '';
      return `<li${item.checked === null ? '' : ` class="${item.checked ? 'done' : 'open'}"`}>${lead}${this.blocks(rest)}</li>`;
    });
    return block.ordered ? `<ol${block.start !== 1 ? ` start="${block.start}"` : ''}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`;
  }

  private panel(tone: DocumentTone, tag: string, title: string, blocks: readonly DocumentBlock[]): string {
    const head = tag || title ? `<p class="lead">${tag ? `<span class="tag">${safe(tag)}</span>` : ''}${title ? `<b>${safe(title)}</b>` : ''}</p>` : '';
    return `<section class="panel t-${tone}">${head}${this.blocks(blocks)}</section>`;
  }

  private code(lang: string, code: string): string {
    const figure = figureOf(lang, code, { locale: this.spec.locale, words: this.spec.words });
    if (figure?.kind === 'drawing') return `<figure>${drawingSvg(figure.drawing, null)}</figure>`;
    if (figure?.kind === 'svg') return `<figure><img src="data:image/svg+xml;base64,${Buffer.from(figure.source, 'utf8').toString('base64')}" alt="${safe(figure.title || this.spec.words.picture)}"></figure>`;
    const cells = (text: string): Inline[] => (text ? [{ kind: 'text', text }] : []);
    if (figure?.kind === 'table') return tableHtml((figure.rows[0] ?? []).map(cells), figure.rows.slice(1).map((row) => row.map(cells)), []);
    const body = highlight(code.replace(/\n+$/, ''), lang).map((token) => (token.kind === 'plain' ? safe(token.text) : `<span style="color:${tokenColor(token.kind)}">${safe(token.text)}</span>`));
    return `<pre>${body.join('')}</pre>`;
  }
}

const STYLE = `:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#eef2f8;color:${PAPER.ink};font:15px/1.6 Inter,"Helvetica Neue",Helvetica,Arial,sans-serif}main{max-width:880px;margin:32px auto;padding:44px 52px 36px;background:#fff;border-top:6px solid ${PAPER.accent};border-radius:4px;box-shadow:0 1px 12px rgba(15,23,42,.08)}.brand{color:${PAPER.accent};font-weight:700;font-size:13px;margin:0}h1{font-size:30px;line-height:1.2;margin:4px 0 6px}h2{font-size:22px;margin:34px 0 10px}h3{font-size:18px;margin:26px 0 8px}h4,h5,h6{font-size:15px;margin:20px 0 6px}h1,h2,h3,h4{line-height:1.3;break-after:avoid}.sub{color:${PAPER.body};font-size:16px;margin:0 0 14px}dl{display:grid;grid-template-columns:max-content 1fr;gap:3px 22px;margin:0 0 16px;font-size:13.5px}dt{color:${PAPER.faint};font-weight:600}dd{margin:0}header{border-bottom:2px solid ${PAPER.accent};margin-bottom:22px;padding-bottom:4px}nav{margin:0 0 26px}nav p{font-weight:700;margin:0 0 6px}nav ol{list-style:none;margin:0;padding:0}nav .deep{padding-left:20px;color:${PAPER.body}}a{color:${PAPER.accent}}nav a{color:inherit;text-decoration:none}nav a:hover{text-decoration:underline}p{margin:0 0 12px}ul,ol{margin:0 0 12px;padding-left:24px}li{margin:3px 0}li.done,li.open{list-style:none;position:relative}li.done:before,li.open:before{content:"";position:absolute;left:-21px;top:6px;width:12px;height:12px;border:1.5px solid ${PAPER.strong};border-radius:3px}li.done:before{background:${PAPER.ok};border-color:${PAPER.ok}}code{font:.9em/1.4 ui-monospace,"JetBrains Mono",Menlo,Consolas,monospace;background:#eaeff7;border-radius:4px;padding:1px 5px;overflow-wrap:anywhere}pre{font:13px/1.55 ui-monospace,"JetBrains Mono",Menlo,Consolas,monospace;background:${PAPER.soft};border:1px solid ${PAPER.line};border-radius:6px;padding:12px 16px;margin:0 0 14px;white-space:pre-wrap;overflow-wrap:anywhere}blockquote{margin:0 0 12px;padding:2px 0 2px 16px;border-left:3px solid ${PAPER.strong};color:${PAPER.body}}hr{border:0;border-top:1px solid ${PAPER.line};margin:22px 0}.wide{overflow-x:auto;margin:0 0 16px}table{border-collapse:collapse;width:100%;font-size:13.5px}th,td{text-align:left;vertical-align:top;padding:7px 10px;border-bottom:1px solid ${PAPER.line}}thead th{background:#e9eef7}tbody tr:nth-child(even){background:#f8fafd}.right{text-align:right}.center{text-align:center}figure{margin:10px 0 18px;text-align:center}figure svg,figure img,p img{max-width:100%;height:auto}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 16px}.card{border:1px solid ${PAPER.line};border-left-width:4px;border-radius:6px;background:${PAPER.soft};padding:10px 14px}.card span{display:block;color:${PAPER.faint};font-size:12.5px}.card b{font-size:21px}.panel{border-left:4px solid;border-radius:4px;padding:14px 18px 4px;margin:0 0 16px;break-inside:avoid-page}.lead{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 8px}.lead b{font-size:16px}.tag{color:#fff;font-size:11.5px;font-weight:700;border-radius:4px;padding:2px 8px}.meter{display:grid;grid-template-columns:1fr auto;gap:4px 12px;margin:0 0 14px}.meter>i{grid-column:1/-1;height:8px;border-radius:4px;background:${PAPER.line};overflow:hidden}.meter>i>i{display:block;height:100%;border-radius:4px}.page{break-after:page}footer{margin-top:34px;padding-top:12px;border-top:1px solid ${PAPER.line};color:${PAPER.faint};font-size:12.5px}${(Object.entries(TONE_COLOURS) as [DocumentTone, { strong: string; soft: string }][])
  .map(([tone, colour]) => `dd.t-${tone},.card.t-${tone} b{color:${tone === 'plain' ? PAPER.ink : colour.strong}}.card.t-${tone}{border-left-color:${tone === 'plain' ? PAPER.line : colour.strong}}.panel.t-${tone}{background:${colour.soft};border-color:${colour.strong}}.panel.t-${tone} .tag,.meter.t-${tone}>i>i{background:${tone === 'plain' ? PAPER.faint : colour.strong}}`)
  .join('')}@media(max-width:700px){main{margin:0;padding:24px 18px;border-radius:0}}@media print{@page{size:A4;margin:16mm}body{background:#fff;font-size:10.5pt}main{max-width:none;margin:0;padding:0;box-shadow:none;border-top:0}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

/** The document as one web page that holds everything it shows: no scripts, nothing loaded from elsewhere. */
export function htmlDocument(spec: DocumentSpec): Buffer {
  const list = spec.contents ? headingsOf(spec.blocks) : [];
  const highest = Math.min(...list.map((item) => item.level));
  const contents = list.length > 1 ? `<nav><p>${safe(spec.words.contents)}</p><ol>${list.map((item, index) => `<li${item.level > highest ? ' class="deep"' : ''}><a href="#part-${index + 1}">${safe(item.text)}</a></li>`).join('')}</ol></nav>` : '';
  const page = `<!DOCTYPE html>
<html lang="${safe(spec.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="generator" content="${safe(spec.brand)}">
<title>${safe(spec.title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<header><p class="brand">${safe(spec.brand)}</p><h1>${safe(spec.title)}</h1>${spec.subtitle ? `<p class="sub">${safe(spec.subtitle)}</p>` : ''}${facts(spec.facts)}</header>
${contents}
${new Html(spec).blocks(spec.blocks, true)}
<footer>${safe([spec.title, spec.madeAt].filter(Boolean).join(' · '))}</footer>
</main>
</body>
</html>
`;
  return Buffer.from(page, 'utf8');
}

export const plainHeading = (block: DocumentBlock): string => (block.kind === 'heading' ? inlineText(block.children) : '');
