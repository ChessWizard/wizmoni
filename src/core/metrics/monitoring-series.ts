/**
 * The shape of a Cloud Monitoring `timeSeries.list` answer and the few ways it is read:
 * the newest value of every series, summed or the largest, or keyed by one of the metric's
 * labels. Each series lists its newest point first.
 */
export interface MonitoringPoint {
  interval?: { endTime?: string };
  value?: { doubleValue?: number; int64Value?: string; boolValue?: boolean; distributionValue?: unknown };
}

export interface MonitoringSeriesList {
  timeSeries?: { metric?: { labels?: Record<string, string> }; resource?: { labels?: Record<string, string> }; points?: MonitoringPoint[] }[];
}

export function pointValue(point: MonitoringPoint | undefined): number | null {
  const value = point?.value;
  if (!value) return null;
  if (typeof value.doubleValue === 'number' && Number.isFinite(value.doubleValue)) return value.doubleValue;
  if (value.int64Value !== undefined && Number.isFinite(Number(value.int64Value))) return Number(value.int64Value);
  if (typeof value.boolValue === 'boolean') return value.boolValue ? 1 : 0;
  return null;
}

function newestValues(list: MonitoringSeriesList): number[] {
  return (list.timeSeries ?? []).map((series) => pointValue(series.points?.[0])).filter((value): value is number => value !== null);
}

/** The newest values of all series added up; null when no series has a value. */
export function sumNewest(list: MonitoringSeriesList): number | null {
  const values = newestValues(list);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

export function maxNewest(list: MonitoringSeriesList): number | null {
  const values = newestValues(list);
  return values.length ? Math.max(...values) : null;
}

/** The newest value of each series, keyed by a metric label (a command, a direction). */
export function newestByLabel(list: MonitoringSeriesList, label: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const series of list.timeSeries ?? []) {
    const key = series.metric?.labels?.[label];
    const value = pointValue(series.points?.[0]);
    if (key === undefined || value === null) continue;
    out[key] = (out[key] ?? 0) + value;
  }
  return out;
}

/** A label of the newest series, such as the message beside a status code. */
export function newestLabel(list: MonitoringSeriesList, label: string): string | null {
  return list.timeSeries?.[0]?.metric?.labels?.[label] ?? null;
}
