export interface StackPoint {
  at: number;
  value: number;
  base: number;
}

export interface StackLayer {
  label: string;
  points: StackPoint[];
}

/** Lays series on top of each other at every moment one of them has a value; a missing value adds nothing. */
export function stackSeries(series: readonly { label: string; points: readonly { at: number; value: number }[] }[]): StackLayer[] {
  const moments = [...new Set(series.flatMap((item) => item.points.map((point) => point.at)))].sort((a, b) => a - b);
  const heights = new Map(moments.map((at) => [at, 0]));
  return series.map((item) => {
    const values = new Map<number, number>();
    for (const point of item.points) values.set(point.at, (values.get(point.at) ?? 0) + Math.max(0, point.value));
    return {
      label: item.label,
      points: moments.map((at) => {
        const base = heights.get(at) ?? 0;
        const value = values.get(at) ?? 0;
        heights.set(at, base + value);
        return { at, value, base };
      }),
    };
  });
}

/** Averages points into steps of the same length, so bars stay wide enough to read; a step without a point is left out. */
export function foldPoints(points: readonly { at: number; value: number }[], from: number, stepMs: number): { at: number; value: number }[] {
  const steps = new Map<number, { sum: number; count: number }>();
  for (const { at, value } of points) {
    const start = from + Math.floor((at - from) / stepMs) * stepMs;
    const step = steps.get(start) ?? { sum: 0, count: 0 };
    step.sum += value;
    step.count += 1;
    steps.set(start, step);
  }
  return [...steps].sort((a, b) => a[0] - b[0]).map(([at, { sum, count }]) => ({ at, value: sum / count }));
}
