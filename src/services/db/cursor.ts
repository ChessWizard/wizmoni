/**
 * Keyset pagination. A page carries the sort key of its last row, and the next page starts
 * strictly after that key, so a list keeps its place while new rows arrive at the top and
 * a deep page costs the same as the first. The cursor is opaque to the browser: base64url
 * JSON of the key, checked against the shape the list expects before it is used.
 */
export const PAGE_SIZE = 30;

export interface Page<T> {
  items: T[];
  next: string | null;
}

type Part = 'string' | 'number';

export function encodeCursor(values: readonly (string | number)[]): string {
  return Buffer.from(JSON.stringify(values)).toString('base64url');
}

export function decodeCursor(cursor: string | null | undefined, shape: readonly Part[]): (string | number)[] | null {
  if (!cursor || cursor.length > 512) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== shape.length) return null;
    return parsed.every((value, index) => typeof value === shape[index] && (typeof value !== 'number' || Number.isFinite(value))) ? (parsed as (string | number)[]) : null;
  } catch {
    return null;
  }
}

/** Rows were read with one extra; that extra row only says whether another page exists. */
export function pageOf<T, R = T>(rows: T[], size: number, keyOf: (row: T) => readonly (string | number)[], map?: (row: T) => R): Page<R> {
  const items = rows.slice(0, size);
  const last = items[items.length - 1];
  return {
    items: map ? items.map(map) : (items as unknown as R[]),
    next: rows.length > size && last !== undefined ? encodeCursor(keyOf(last)) : null,
  };
}

export function pageSize(value: number | undefined, max = 100): number {
  return value && Number.isInteger(value) && value > 0 ? Math.min(value, max) : PAGE_SIZE;
}
