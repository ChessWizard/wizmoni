/**
 * Geometry of the topology map that does not depend on how it is drawn: where a card's lines
 * leave and enter, the curve between two points, and the positions a user arranged by hand.
 * Positions are wizmoni's own data (where a box sits on the map), stored per project.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Side = 'left' | 'right';

export interface Anchor extends Point {
  side: Side;
}

/** Positions on the canvas by resource id; a resource without one keeps its automatic place. */
export type Positions = Record<string, Point>;

export const GRID = 8;
export const CANVAS_MAX = 20_000;
export const POSITIONS_MAX = 500;

/** Which sides of two boxes face each other; boxes stacked over each other both use the right side and the line loops around. */
export function facingSides(from: Box, to: Box): { from: Side; to: Side } {
  const fromCentre = from.x + from.w / 2;
  const toCentre = to.x + to.w / 2;
  if (to.x >= from.x + from.w - 1) return { from: 'right', to: 'left' };
  if (to.x + to.w <= from.x + 1) return { from: 'left', to: 'right' };
  return toCentre >= fromCentre ? { from: 'right', to: 'right' } : { from: 'left', to: 'left' };
}

export function sideX(box: Box, side: Side): number {
  return side === 'right' ? box.x + box.w : box.x;
}

/**
 * A smooth line that leaves and enters horizontally, bending outwards on the side it uses, so
 * lines between boxes in a row are gentle S-curves and lines between stacked boxes loop around.
 */
export function route(from: Anchor, to: Anchor): string {
  const out = (side: Side) => (side === 'right' ? 1 : -1);
  const reach = Math.max(48, Math.abs(to.x - from.x) * 0.45, from.side === to.side ? 70 + Math.abs(to.y - from.y) * 0.15 : 0);
  const c1x = from.x + out(from.side) * reach;
  const c2x = to.x + out(to.side) * reach;
  return `M${round(from.x)} ${round(from.y)} C ${round(c1x)} ${round(from.y)}, ${round(c2x)} ${round(to.y)}, ${round(to.x)} ${round(to.y)}`;
}

/** Offsets that spread lines meeting at one point, so a row with several readers shows each line. */
export function fanOffsets(count: number, spread = 18, maxStep = 7): number[] {
  if (count <= 1) return [0];
  const step = Math.min(maxStep, spread / (count - 1));
  return Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * step);
}

export function snap(value: number, grid = GRID): number {
  return Math.round(value / grid) * grid;
}

/** A box moved by a drag, kept on the grid and inside the canvas. */
export function moved(start: Point, dx: number, dy: number): Point {
  return { x: clamp(snap(start.x + dx), 0, CANVAS_MAX), y: clamp(snap(start.y + dy), 0, CANVAS_MAX) };
}

/** The stored layout of a project, with anything malformed or out of range dropped. */
export function parsePositions(value: unknown, known?: ReadonlySet<string>): Positions {
  const source = value && typeof value === 'object' ? (value as { positions?: unknown }).positions : undefined;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  const positions: Positions = {};
  let count = 0;
  for (const [id, point] of Object.entries(source as Record<string, unknown>)) {
    if (count >= POSITIONS_MAX) break;
    if (known && !known.has(id)) continue;
    if (!point || typeof point !== 'object') continue;
    const { x, y } = point as { x?: unknown; y?: unknown };
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < 0 || y < 0 || x > CANVAS_MAX || y > CANVAS_MAX) continue;
    positions[id] = { x: Math.round(x), y: Math.round(y) };
    count += 1;
  }
  return positions;
}

/** The smallest canvas that holds every box with a margin around it. */
export function canvasOf(boxes: Box[], pad: number, minimum: { w: number; h: number }): { w: number; h: number } {
  let w = minimum.w;
  let h = minimum.h;
  for (const box of boxes) {
    w = Math.max(w, box.x + box.w + pad);
    h = Math.max(h, box.y + box.h + pad);
  }
  return { w: Math.ceil(w), h: Math.ceil(h) };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
