import type { CSSProperties } from 'react';

export const ROW_PX = 140;
export const GAP_PX = 16;

const PHONE_ROWS = 4;

/** The cells of a widget as CSS variables; a board of one column keeps only its height. */
export function cellOf(place: { col: number; row: number; w: number; h: number }): CSSProperties {
  return { '--col': place.col + 1, '--row': place.row + 1, '--w': place.w, '--h': place.h, '--tall': Math.min(place.h, PHONE_ROWS) } as CSSProperties;
}

export function rowsHeight(rows: number): number {
  return rows * ROW_PX + Math.max(0, rows - 1) * GAP_PX;
}
