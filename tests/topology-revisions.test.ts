import { describe, expect, it } from 'vitest';
import { checkSplit } from '@/core/revisions/split';
import { CANVAS_MAX, GRID, POSITIONS_MAX, canvasOf, facingSides, fanOffsets, moved, parsePositions, route, snap } from '@/core/topology/layout';

describe('topology layout', () => {
  const box = (x: number, y = 0) => ({ x, y, w: 200, h: 80 });

  it('connects boxes on the sides that face each other', () => {
    expect(facingSides(box(0), box(400))).toEqual({ from: 'right', to: 'left' });
    expect(facingSides(box(400), box(0))).toEqual({ from: 'left', to: 'right' });
    expect(facingSides(box(0), box(100, 200))).toEqual({ from: 'right', to: 'right' });
    expect(facingSides(box(100), box(0, 200))).toEqual({ from: 'left', to: 'left' });
  });

  it('draws a curve that leaves and enters horizontally', () => {
    expect(route({ x: 200, y: 40, side: 'right' }, { x: 400, y: 140, side: 'left' })).toBe('M200 40 C 290 40, 310 140, 400 140');
  });

  it('fans parallel lines apart without spreading them too far', () => {
    expect(fanOffsets(1)).toEqual([0]);
    expect(fanOffsets(3)).toEqual([-7, 0, 7]);
    expect(fanOffsets(10).every((offset) => Math.abs(offset) <= 9)).toBe(true);
  });

  it('snaps a dragged box to the grid and keeps it on the canvas', () => {
    expect(snap(13)).toBe(16);
    expect(GRID).toBe(8);
    expect(moved({ x: 100, y: 100 }, 13, -3)).toEqual({ x: 112, y: 96 });
    expect(moved({ x: 10, y: 10 }, -500, CANVAS_MAX * 2)).toEqual({ x: 0, y: CANVAS_MAX });
  });

  it('keeps only sound positions of known resources from a stored layout', () => {
    const stored = { positions: { a: { x: 10.4, y: 20.6 }, b: { x: -1, y: 0 }, c: { x: 'x', y: 0 }, d: { x: CANVAS_MAX + 1, y: 0 }, gone: { x: 1, y: 1 } } };
    expect(parsePositions(stored, new Set(['a', 'b', 'c', 'd']))).toEqual({ a: { x: 10, y: 21 } });
    expect(parsePositions(null)).toEqual({});
    expect(parsePositions({ positions: [] })).toEqual({});
    const many = { positions: Object.fromEntries(Array.from({ length: POSITIONS_MAX + 10 }, (_, index) => [`r${index}`, { x: index, y: index }])) };
    expect(Object.keys(parsePositions(many))).toHaveLength(POSITIONS_MAX);
  });

  it('grows the canvas to fit every box with room around it', () => {
    expect(canvasOf([box(900, 500)], 40, { w: 800, h: 400 })).toEqual({ w: 1140, h: 620 });
    expect(canvasOf([], 40, { w: 800, h: 400 })).toEqual({ w: 800, h: 400 });
  });
});

describe('traffic splits', () => {
  it('accepts whole percentages that add up to 100 over distinct revisions', () => {
    expect(checkSplit([{ revision: 'api-00042', percent: 90 }, { revision: 'api-00043', percent: 10, tag: 'canary' }])).toBeNull();
    expect(checkSplit([])).toBe('revisions.error.empty');
    expect(checkSplit([{ revision: 'a', percent: 50.5 }, { revision: 'b', percent: 49.5 }])).toBe('revisions.error.percent');
    expect(checkSplit([{ revision: 'a', percent: 60 }, { revision: 'b', percent: 30 }])).toBe('revisions.error.sum');
    expect(checkSplit([{ revision: 'a', percent: 50 }, { revision: 'a', percent: 50 }])).toBe('revisions.error.duplicate');
  });
});
