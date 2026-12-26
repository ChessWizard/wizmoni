import { describe, expect, it } from 'vitest';
import { chartRange, lineSegments, niceScale, pieParts, readChart } from '@/core/charts/spec';

const spec = (value: unknown) => readChart(JSON.stringify(value));

describe('charts Claude writes', () => {
  it('reads a chart and lines the values up with the labels', () => {
    expect(spec({ type: 'bar', title: 'Errors', unit: '%', labels: ['a', 2, 'c'], series: [{ name: 'api', values: [1, '2.5'] }, { values: [null, 3, 4, 5] }] })).toEqual({
      type: 'bar',
      title: 'Errors',
      unit: '%',
      stacked: false,
      labels: ['a', '2', 'c'],
      series: [
        { name: 'api', values: [1, 2.5, null] },
        { name: '2', values: [null, 3, 4] },
      ],
    });
  });

  it('refuses what is not a chart instead of drawing something else', () => {
    expect(readChart('{')).toBeNull();
    expect(spec({ labels: [], series: [] })).toBeNull();
    expect(spec({ labels: ['a'], series: [{ name: 'x', values: ['many'] }] })).toBeNull();
    expect(spec({ labels: ['a'], series: [{ name: 'x', values: [null] }] })).toBeNull();
    expect(spec({ labels: ['a'], series: Array.from({ length: 9 }, () => ({ name: 'x', values: [1] })) })).toBeNull();
  });

  it('keeps zero on the axis with round steps', () => {
    expect(niceScale(12, 87)).toEqual({ min: 0, max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale(-4, 9)).toEqual({ min: -5, max: 10, ticks: [-5, 0, 5, 10] });
    expect(niceScale(0, 0.3).ticks).toEqual([0, 0.1, 0.2, 0.3]);
    expect(niceScale(0, 0)).toEqual({ min: 0, max: 1, ticks: [0, 1] });
  });

  it('measures stacked bars by their sum', () => {
    const chart = spec({ type: 'bar', stacked: true, labels: ['a', 'b'], series: [{ name: 'x', values: [3, -1] }, { name: 'y', values: [4, -2] }] })!;
    expect(chartRange(chart)).toEqual({ low: -3, high: 7 });
    expect(chartRange({ ...chart, stacked: false })).toEqual({ low: -2, high: 4 });
  });

  it('breaks a line where a value is missing', () => {
    expect(lineSegments([1, 2, null, 4], (index, value) => [index, value])).toEqual([[[0, 1], [1, 2]], [[3, 4]]]);
  });

  it('folds the small parts of a pie into one', () => {
    const parts = pieParts(spec({ type: 'pie', labels: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], series: [{ name: 'n', values: [10, 1, 20, 2, 30, 3, 4, 5, 0] }] })!);
    expect(parts).toHaveLength(7);
    expect(parts[6]).toEqual({ label: '', value: 3, share: 3 / 75, rest: true });
    expect(parts.reduce((sum, part) => sum + part.share, 0)).toBeCloseTo(1);
  });
});
