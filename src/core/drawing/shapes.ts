export type Step = readonly ['M', number, number] | readonly ['L', number, number] | readonly ['C', number, number, number, number, number, number] | readonly ['Z'];

export type Shape =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; weight?: number; dash?: readonly number[] }
  | { kind: 'path'; steps: readonly Step[]; fill?: string; stroke?: string; weight?: number; dash?: readonly number[] }
  | { kind: 'text'; x: number; y: number; text: string; size: number; color: string; anchor?: 'start' | 'middle' | 'end'; bold?: boolean; turn?: number };

export interface Drawing {
  title: string;
  width: number;
  height: number;
  shapes: Shape[];
}

export const PAPER = {
  back: '#ffffff',
  soft: '#f6f8fc',
  ink: '#0f172a',
  body: '#46536b',
  faint: '#5f6b82',
  line: '#d3dae7',
  strong: '#b3bfd3',
  accent: '#086d96',
  accentSoft: '#e6f3f9',
  ok: '#0b7550',
  okSoft: '#e7f5ef',
  warn: '#8a5a16',
  warnSoft: '#faf1df',
  crit: '#bb2a4f',
  critSoft: '#faeaee',
  info: '#3556d6',
  infoSoft: '#eceffb',
} as const;

export const SERIES = ['#0b8fc4', '#5b4be0', '#0f9f88', '#c28410', '#d1335b', '#5d8f12', '#6e6191', '#8e688a'] as const;

const ROUND = 0.5522847498;

export function ellipse(cx: number, cy: number, rx: number, ry: number): Step[] {
  const kx = rx * ROUND;
  const ky = ry * ROUND;
  return [
    ['M', cx - rx, cy],
    ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
    ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy],
    ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
    ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
    ['Z'],
  ];
}

export function polygon(points: readonly (readonly [number, number])[], closed = true): Step[] {
  const steps: Step[] = points.map(([x, y], index) => [index ? 'L' : 'M', x, y] as const);
  return closed ? [...steps, ['Z']] : steps;
}

export function roundedBox(x: number, y: number, w: number, h: number, r: number): Step[] {
  const side = Math.min(r, w / 2, h / 2);
  if (side <= 0) return polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  const k = side * (1 - ROUND);
  return [
    ['M', x + side, y],
    ['L', x + w - side, y],
    ['C', x + w - k, y, x + w, y + k, x + w, y + side],
    ['L', x + w, y + h - side],
    ['C', x + w, y + h - k, x + w - k, y + h, x + w - side, y + h],
    ['L', x + side, y + h],
    ['C', x + k, y + h, x, y + h - k, x, y + h - side],
    ['L', x, y + side],
    ['C', x, y + k, x + k, y, x + side, y],
    ['Z'],
  ];
}

export function stepsOf(d: string): Step[] {
  const steps: Step[] = [];
  for (const match of d.matchAll(/([MLCZ])([^MLCZ]*)/g)) {
    const values = (match[2].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (match[1] === 'Z') steps.push(['Z']);
    else if (match[1] === 'C') for (let at = 0; at + 5 < values.length; at += 6) steps.push(['C', values[at], values[at + 1], values[at + 2], values[at + 3], values[at + 4], values[at + 5]]);
    else for (let at = 0; at + 1 < values.length; at += 2) steps.push([match[1] as 'M' | 'L', values[at], values[at + 1]]);
  }
  return steps;
}

export const textSpan = (text: string, size: number) => [...text].length * size * 0.54;

const escaped = (text: string) =>
  text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const short = (value: number) => String(Math.round(value * 100) / 100);

const paint = (shape: { fill?: string; stroke?: string; weight?: number; dash?: readonly number[] }) =>
  ` fill="${shape.fill ?? 'none'}"${shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${short(shape.weight ?? 1)}" stroke-linecap="round" stroke-linejoin="round"` : ''}${shape.dash ? ` stroke-dasharray="${shape.dash.join(' ')}"` : ''}`;

function shapeSvg(shape: Shape): string {
  if (shape.kind === 'rect') return `<rect x="${short(shape.x)}" y="${short(shape.y)}" width="${short(Math.max(0, shape.w))}" height="${short(Math.max(0, shape.h))}"${shape.r ? ` rx="${short(shape.r)}"` : ''}${paint(shape)}/>`;
  if (shape.kind === 'path') return `<path d="${shape.steps.map((step) => `${step[0]}${step.slice(1).map((value) => short(value as number)).join(' ')}`).join('')}"${paint(shape)}/>`;
  return `<text x="${short(shape.x)}" y="${short(shape.y)}" font-size="${short(shape.size)}" fill="${shape.color}"${shape.anchor && shape.anchor !== 'start' ? ` text-anchor="${shape.anchor}"` : ''}${shape.bold ? ' font-weight="700"' : ''}${shape.turn ? ` transform="rotate(${short(shape.turn)} ${short(shape.x)} ${short(shape.y)})"` : ''}>${escaped(shape.text)}</text>`;
}

export function drawingSvg(drawing: Drawing, back: string | null = PAPER.back): string {
  const { width, height } = drawing;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${short(width)} ${short(height)}" width="${short(width)}" height="${short(height)}" role="img" font-family="Inter, 'Helvetica Neue', Helvetica, Arial, sans-serif">${drawing.title ? `<title>${escaped(drawing.title)}</title>` : ''}${back ? `<rect width="${short(width)}" height="${short(height)}" fill="${back}"/>` : ''}${drawing.shapes.map(shapeSvg).join('')}</svg>`;
}
