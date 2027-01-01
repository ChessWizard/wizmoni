import type { Drawing, Shape, Step } from '@/core/drawing/shapes';
import { roundedBox } from '@/core/drawing/shapes';
import { textSize } from './pdf-text';

export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const RELATIONS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const PACKAGE_RELATIONS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const MAIN_DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const EMU_PT = 12_700;

export function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface Relation {
  id: string;
  type: string;
  target: string;
  outside?: boolean;
}

export const relationsXml = (relations: readonly Relation[]): string =>
  `${XML_HEAD}<Relationships xmlns="${PACKAGE_RELATIONS}">${relations.map((item) => `<Relationship Id="${item.id}" Type="${item.type.startsWith('http') ? item.type : `${RELATIONS}/${item.type}`}" Target="${xml(item.target)}"${item.outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

export function typesXml(defaults: Record<string, string>, overrides: Record<string, string>): string {
  return `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${Object.entries({ rels: 'application/vnd.openxmlformats-package.relationships+xml', xml: 'application/xml', ...defaults }).map(([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`).join('')}${Object.entries(overrides).map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`).join('')}</Types>`;
}

export function coreXml(info: { title: string; author: string; at: number; language: string }): string {
  const at = new Date(info.at).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(info.title)}</dc:title><dc:creator>${xml(info.author)}</dc:creator><dc:language>${xml(info.language)}</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`;
}

export const CORE_TYPE = 'application/vnd.openxmlformats-package.core-properties+xml';
export const CORE_RELATION = 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties';

const colour = (value: string) => value.slice(1).toUpperCase();
const emu = (value: number) => Math.round(value * EMU_PT);

export const solid = (value: string) => `<a:solidFill><a:srgbClr val="${colour(value)}"/></a:solidFill>`;

export interface PlacedShape {
  x: number;
  y: number;
  w: number;
  h: number;
  properties: string;
  text?: { value: string; size: number; color: string; bold: boolean; align: 'l' | 'ctr' | 'r'; turn: number };
}

function outline(shape: { stroke?: string; weight?: number; dash?: readonly number[] }, scale: number): string {
  if (!shape.stroke) return '<a:ln><a:noFill/></a:ln>';
  const dash = shape.dash ? `<a:prstDash val="${Math.max(...shape.dash) <= 1.5 ? 'sysDot' : 'dash'}"/>` : '';
  return `<a:ln w="${Math.max(3_175, emu((shape.weight ?? 1) * scale))}" cap="rnd">${solid(shape.stroke)}${dash}<a:round/></a:ln>`;
}

function bounds(steps: readonly Step[]): { x: number; y: number; w: number; h: number } {
  const points = steps.flatMap((step): [number, number][] => (step[0] === 'Z' ? [] : step[0] === 'C' ? [[step[1], step[2]], [step[3], step[4]], [step[5], step[6]]] : [[step[1], step[2]]]));
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function placedPath(steps: readonly Step[], shape: Extract<Shape, { kind: 'rect' | 'path' }>, x: number, y: number, scale: number): PlacedShape {
  const box = bounds(steps);
  const w = Math.max(1, emu(box.w * scale));
  const h = Math.max(1, emu(box.h * scale));
  const point = (px: number, py: number) => `<a:pt x="${emu((px - box.x) * scale)}" y="${emu((py - box.y) * scale)}"/>`;
  const path = steps
    .map((step) => {
      if (step[0] === 'Z') return '<a:close/>';
      if (step[0] === 'C') return `<a:cubicBezTo>${point(step[1], step[2])}${point(step[3], step[4])}${point(step[5], step[6])}</a:cubicBezTo>`;
      return step[0] === 'M' ? `<a:moveTo>${point(step[1], step[2])}</a:moveTo>` : `<a:lnTo>${point(step[1], step[2])}</a:lnTo>`;
    })
    .join('');
  const fill = shape.fill ? solid(shape.fill) : '<a:noFill/>';
  return {
    x: emu(x + box.x * scale),
    y: emu(y + box.y * scale),
    w,
    h,
    properties: `<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${w}" h="${h}"${shape.fill ? '' : ' fill="none"'}>${path}</a:path></a:pathLst></a:custGeom>${fill}${outline(shape, scale)}`,
  };
}

/** The shapes of a drawing in EMU, ready for the drawing part of a Word or PowerPoint file. */
export function placedShapes(drawing: Drawing, x: number, y: number, scale: number): PlacedShape[] {
  return drawing.shapes.flatMap((shape): PlacedShape[] => {
    if (shape.kind === 'text') {
      if (!shape.text.trim()) return [];
      const size = shape.size * scale;
      const w = textSize(shape.text, shape.bold ? 'bold' : 'regular', size) * 1.08 + size * 0.6;
      const h = size * 1.35;
      const slack = size * 0.3;
      const from = shape.anchor === 'middle' ? w / 2 : shape.anchor === 'end' ? w - slack : slack;
      let left = x + shape.x * scale - from;
      let top = y + shape.y * scale - size * 1.02;
      if (shape.turn) {
        const angle = (shape.turn * Math.PI) / 180;
        const [ox, oy] = [w / 2 - from, h / 2 - size * 1.02];
        left = x + shape.x * scale + Math.cos(angle) * ox - Math.sin(angle) * oy - w / 2;
        top = y + shape.y * scale + Math.sin(angle) * ox + Math.cos(angle) * oy - h / 2;
      }
      return [
        {
          x: emu(left),
          y: emu(top),
          w: emu(w),
          h: emu(h),
          properties: '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln>',
          text: { value: shape.text, size, color: shape.color, bold: Boolean(shape.bold), align: shape.anchor === 'middle' ? 'ctr' : shape.anchor === 'end' ? 'r' : 'l', turn: shape.turn ?? 0 },
        },
      ];
    }
    const steps = shape.kind === 'rect' ? roundedBox(shape.x, shape.y, Math.max(0.1, shape.w), Math.max(0.1, shape.h), shape.r ?? 0) : shape.steps;
    return steps.length ? [placedPath(steps, shape, x, y, scale)] : [];
  });
}

export const frameXml = (shape: PlacedShape): string => `<a:xfrm${shape.text?.turn ? ` rot="${Math.round((((shape.text.turn % 360) + 360) % 360) * 60_000)}"` : ''}><a:off x="${shape.x}" y="${shape.y}"/><a:ext cx="${shape.w}" cy="${shape.h}"/></a:xfrm>`;

export const hexColour = colour;
export const toEmu = emu;
