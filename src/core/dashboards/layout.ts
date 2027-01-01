export const GRID_COLUMNS = 12;
export const MIN_COLUMNS = 2;
export const MAX_HEIGHT = 8;
export const MAX_ROW = 400;

const SNAP = 0.75;

export interface Rect {
  col: number;
  row: number;
  w: number;
  h: number;
}

export interface Tile {
  id: string;
  w: number;
  h: number;
  col?: number | undefined;
  row?: number | undefined;
}

export type Placed<T extends Tile = Tile> = T & { col: number; row: number };

export const DIRECTIONS = ['left', 'right', 'up', 'down'] as const;
export type Direction = (typeof DIRECTIONS)[number];

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const middle = (item: Rect) => item.row + item.h / 2;
const across = (item: Rect) => item.col + item.w / 2;
const sharesColumns = (a: Rect, b: Rect) => a.col < b.col + b.w && b.col < a.col + a.w;
const sharesRows = (a: Rect, b: Rect) => a.row < b.row + b.h && b.row < a.row + a.h;
const overlaps = (a: Rect, b: Rect) => sharesColumns(a, b) && sharesRows(a, b);
const contains = (outer: Rect, inner: Rect) => inner.col >= outer.col && inner.row >= outer.row && inner.col + inner.w <= outer.col + outer.w && inner.row + inner.h <= outer.row + outer.h;
const sharedArea = (a: Rect, b: Rect) => Math.max(0, Math.min(a.col + a.w, b.col + b.w) - Math.max(a.col, b.col)) * Math.max(0, Math.min(a.row + a.h, b.row + b.h) - Math.max(a.row, b.row));

export function clampWidth(columns: number): number {
  return clamp(Math.round(columns), MIN_COLUMNS, GRID_COLUMNS);
}

export function clampHeight(rows: number): number {
  return clamp(Math.round(rows), 1, MAX_HEIGHT);
}

function hasPlace<T extends Tile>(item: T): item is Placed<T> {
  return typeof item.col === 'number' && typeof item.row === 'number';
}

function at<T extends Tile>(item: Placed<T>, place: Partial<Rect>): Placed<T> {
  const same = (Object.keys(place) as (keyof Rect)[]).every((key) => item[key] === place[key]);
  return same ? item : { ...item, ...place };
}

function reading<T extends Tile>(list: readonly Placed<T>[]): Placed<T>[] {
  return [...list].sort((a, b) => a.row - b.row || a.col - b.col);
}

function fall<T extends Tile>(order: readonly Placed<T>[]): Placed<T>[] {
  const heights = new Array<number>(GRID_COLUMNS).fill(0);
  const out = order.map((item) => {
    const row = Math.max(...heights.slice(item.col, item.col + item.w));
    heights.fill(row + item.h, item.col, item.col + item.w);
    return at(item, { row });
  });
  return reading(out);
}

function flow<T extends Tile>(list: readonly T[]): Placed<T>[] {
  const out: Placed<T>[] = [];
  let col = 0;
  let row = 0;
  for (const item of list) {
    for (;;) {
      if (col + item.w > GRID_COLUMNS) {
        col = 0;
        row += 1;
        continue;
      }
      const spot = { col, row, w: item.w, h: item.h };
      if (!out.some((other) => overlaps(spot, other))) break;
      col += 1;
    }
    out.push({ ...item, col, row });
  }
  return out;
}

/** Moves every widget up as far as it goes and separates the ones that overlap; the answer is in reading order. */
export function settle<T extends Tile>(list: readonly Placed<T>[]): Placed<T>[] {
  return fall(reading(list.map((item) => at(item, { col: clamp(item.col, 0, GRID_COLUMNS - item.w) }))));
}

/** The place of every widget: stored places as they are, boards from before places the way the browser used to flow them. */
export function arrange<T extends Tile>(list: readonly T[]): Placed<T>[] {
  const placed = list.filter(hasPlace);
  if (!placed.length) return flow(list);
  return list.filter((item) => !hasPlace(item)).reduce<Placed<T>[]>((out, item) => append(out, item), settle(placed));
}

export function rowsOf(list: readonly Rect[]): number {
  return list.reduce((most, item) => Math.max(most, item.row + item.h), 0);
}

/** Puts a widget into the first free spot from the last row on. */
export function append<T extends Tile>(list: readonly Placed<T>[], item: T): Placed<T>[] {
  for (let row = list.reduce((most, other) => Math.max(most, other.row), 0); ; row += 1) {
    for (let col = 0; col + item.w <= GRID_COLUMNS; col += 1) {
      const spot = { col, row, w: item.w, h: item.h };
      if (!list.some((other) => overlaps(spot, other))) return settle([...list, { ...item, col, row }]);
    }
  }
}

function insertBetween<T extends Tile>(others: readonly Placed<T>[], item: Placed<T>, under: (other: Placed<T>) => boolean): Placed<T>[] {
  const above: Placed<T>[] = [];
  const below: Placed<T>[] = [];
  for (const other of reading(others)) {
    const pushed = (sharesColumns(other, item) && under(other)) || below.some((upper) => sharesColumns(upper, other));
    (pushed ? below : above).push(other);
  }
  return fall([...above, item, ...below]);
}

/** Puts a widget at a place; what stands there or below it moves down. */
export function insertAt<T extends Tile>(list: readonly Placed<T>[], item: T, col: number, row: number): Placed<T>[] {
  const placed = { ...item, col: clamp(col, 0, GRID_COLUMNS - item.w), row: Math.max(0, row) };
  return insertBetween(list, placed, (other) => other.row + other.h > placed.row);
}

export function without<T extends Tile>(list: readonly Placed<T>[], id: string): Placed<T>[] {
  return settle(list.filter((item) => item.id !== id));
}

/** Puts a copy beside its original when there is room, else right below it. */
export function insertCopy<T extends Tile>(list: readonly Placed<T>[], id: string, copy: T): Placed<T>[] {
  const original = list.find((item) => item.id === id);
  if (!original) return append(list, copy);
  const beside = { col: original.col + original.w, row: original.row, w: copy.w, h: copy.h };
  if (beside.col + beside.w <= GRID_COLUMNS && !list.some((item) => overlaps(item, beside))) return settle([...list, { ...copy, col: beside.col, row: beside.row }]);
  return insertAt(list, copy, original.col, original.row + original.h);
}

interface Slide<T extends Tile> {
  col: number;
  list: Placed<T>[] | null;
}

function slide<T extends Tile>(others: readonly Placed<T>[], from: Placed<T>, col: number): Slide<T> | null {
  const right = col > from.col;
  const band = others.filter((item) => sharesRows(item, from) && (right ? item.col >= from.col + from.w : item.col + item.w <= from.col));
  const passed = new Set(band.filter((item) => (right ? across(item) < col + from.w : across(item) > col)));
  if (!passed.size) return null;
  const edgeOf = () => (right ? Math.max(...[...passed].map((item) => item.col + item.w)) : Math.min(...[...passed].map((item) => item.col)));
  const reached = edgeOf();
  for (;;) {
    const edge = edgeOf();
    const lane = right ? { col: from.col + from.w, row: from.row, w: edge - from.col - from.w, h: from.h } : { col: edge, row: from.row, w: from.col - edge, h: from.h };
    const touched = band.filter((item) => !passed.has(item) && overlaps(item, lane));
    if (!touched.length) break;
    for (const item of touched) passed.add(item);
  }
  if ([...passed].some((item) => item.row < from.row || item.row + item.h > from.row + from.h)) return { col: clamp(right ? reached - from.w : reached, 0, GRID_COLUMNS - from.w), list: null };
  const edge = edgeOf();
  const place = right ? edge - from.w : edge;
  const by = right ? -from.w : from.w;
  return { col: place, list: settle([...others.map((item) => (passed.has(item) ? at(item, { col: item.col + by }) : item)), at(from, { col: place })]) };
}

function exchange<T extends Tile>(others: readonly Placed<T>[], from: Placed<T>, target: Rect): Placed<T>[] | null {
  const hit = others.filter((item) => overlaps(item, target));
  const twin = hit.find((item) => item.w === from.w && item.h === from.h && sharedArea(item, target) * 2 > item.w * item.h);
  if (!twin && (!hit.length || hit.some((item) => !contains(target, item)) || hit.reduce((sum, item) => sum + item.w * item.h, 0) !== target.w * target.h)) return null;
  const place = twin ?? target;
  const moved = twin ? [twin] : hit;
  return settle([...others.map((item) => (moved.includes(item) ? at(item, { col: item.col + from.col - place.col, row: item.row + from.row - place.row }) : item)), at(from, { col: place.col, row: place.row })]);
}

function sameLayout<T extends Tile>(a: readonly Placed<T>[], b: readonly Placed<T>[]): boolean {
  const places = new Map(a.map((item) => [item.id, item]));
  return a.length === b.length && b.every((item) => {
    const other = places.get(item.id);
    return other !== undefined && other.col === item.col && other.row === item.row && other.w === item.w && other.h === item.h;
  });
}

/**
 * Moves a widget to a cell. The answer depends only on the layout the move started from, so going back restores it.
 * Within its row the neighbours slide sideways; elsewhere it changes places with what it covers, or the rest makes room.
 */
export function moveTo<T extends Tile>(list: Placed<T>[], id: string, col: number, row: number): Placed<T>[] {
  const from = list.find((item) => item.id === id);
  if (!from) return list;
  const others = list.filter((item) => item !== from);
  let toCol = clamp(Math.round(col), 0, GRID_COLUMNS - from.w);
  const toRow = clamp(Math.round(row), 0, rowsOf(others));
  if (toCol === from.col && toRow === from.row) return list;
  const covers = (place: Rect) => others.some((item) => overlaps(item, place));
  if (toRow === from.row && covers({ ...from, col: toCol })) {
    const slid = slide(others, from, toCol);
    if (slid?.list) return sameLayout(list, slid.list) ? list : slid.list;
    if (!slid) {
      const step = toCol > from.col ? -1 : 1;
      while (toCol !== from.col && covers({ ...from, col: toCol })) toCol += step;
      if (toCol === from.col) return list;
    } else toCol = slid.col;
  }
  const target = { col: toCol, row: toRow, w: from.w, h: from.h };
  const down = toRow > from.row;
  const between = insertBetween(others, at(from, { col: toCol, row: toRow }), (item) => (down ? middle(item) >= toRow + from.h : middle(item) > toRow));
  const swapped = rowsOf(between) > rowsOf(list) ? exchange(others, from, target) : null;
  const next = swapped ?? between;
  return sameLayout(list, next) ? list : next;
}

/** The column a dragged widget means: the edge of a neighbour when one is close, else the nearest one. */
export function columnNear(list: readonly Placed[], id: string, col: number): number {
  const from = list.find((item) => item.id === id);
  if (!from) return Math.round(col);
  const last = GRID_COLUMNS - from.w;
  const edges = [0, last, from.col];
  for (const item of list) if (item !== from) edges.push(item.col, item.col + item.w, item.col - from.w, item.col + item.w - from.w);
  const near = edges.filter((edge) => edge >= 0 && edge <= last && Math.abs(edge - col) <= SNAP).sort((a, b) => Math.abs(a - col) - Math.abs(b - col))[0];
  return near ?? clamp(Math.round(col), 0, last);
}

function makeRoom<T extends Tile>(others: readonly Placed<T>[], from: Placed<T>, grown: Placed<T>): Placed<T>[] {
  if (grown.w <= from.w) return [...others];
  const places = new Map(others.map((item) => [item.id, item]));
  const queue: Rect[] = [{ col: grown.col, row: from.row, w: grown.w, h: Math.min(from.h, grown.h) }];
  while (queue.length) {
    const pusher = queue.shift()!;
    for (const item of [...places.values()]) {
      if (item === pusher || !overlaps(item, pusher)) continue;
      const col = pusher.col + pusher.w;
      if (item.col < pusher.col || col + item.w > GRID_COLUMNS) return [...others];
      const next = at(item, { col });
      places.set(item.id, next);
      queue.push(next);
    }
  }
  return [...places.values()];
}

/** Gives a widget a new size; its top left corner stays unless the board is too narrow. Neighbours move aside when their row has room, else down. */
export function resizeTo<T extends Tile>(list: Placed<T>[], id: string, w: number, h: number): Placed<T>[] {
  const from = list.find((item) => item.id === id);
  if (!from) return list;
  const width = clampWidth(w);
  const grown = at(from, { w: width, h: clampHeight(h), col: Math.min(from.col, GRID_COLUMNS - width) });
  if (grown === from) return list;
  const others = makeRoom(
    list.filter((item) => item !== from),
    from,
    grown,
  );
  return insertBetween(others, grown, (item) => item.row + item.h > grown.row);
}

/** Moves a widget one place in a direction, as far as it takes for something to change. */
export function moveStep<T extends Tile>(list: Placed<T>[], id: string, direction: Direction): Placed<T>[] {
  const from = list.find((item) => item.id === id);
  if (!from) return list;
  const [dx, dy] = direction === 'left' ? [-1, 0] : direction === 'right' ? [1, 0] : direction === 'up' ? [0, -1] : [0, 1];
  const most = dx ? GRID_COLUMNS : rowsOf(list);
  for (let step = 1; step <= most; step += 1) {
    const next = moveTo(list, id, from.col + dx * step, from.row + dy * step);
    if (next !== list) return next;
  }
  return list;
}

/** Moves a widget before or after its neighbour in reading order, the order of a phone. */
export function moveInOrder<T extends Tile>(list: Placed<T>[], id: string, delta: 1 | -1): Placed<T>[] {
  const index = list.findIndex((item) => item.id === id);
  for (const direction of delta > 0 ? (['right', 'down'] as const) : (['left', 'up'] as const)) {
    const next = moveStep(list, id, direction);
    const place = next.findIndex((item) => item.id === id);
    if (delta > 0 ? place > index : place < index) return next;
  }
  return list;
}
