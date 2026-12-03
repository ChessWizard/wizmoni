import type { Distribution } from '../metrics/distribution';
import { parseDistribution, percentile } from '../metrics/distribution';
import type { HttpTraffic, StatusClass } from './derive';
import type { MonitoringPoint, MonitoringSeriesList } from '../metrics/monitoring-series';
import { STATUS_CLASSES } from './derive';

export type { MonitoringPoint, MonitoringSeriesList };

function pointTime(point: MonitoringPoint | undefined): number | null {
  const parsed = point?.interval?.endTime ? Date.parse(point.interval.endTime) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function newestPoint(list: MonitoringSeriesList): MonitoringPoint | null {
  let best: MonitoringPoint | null = null;
  for (const series of list.timeSeries ?? []) {
    const point = series.points?.[0];
    if (!point?.value) continue;
    if (!best || (pointTime(point) ?? 0) > (pointTime(best) ?? 0)) best = point;
  }
  return best;
}

/** Requests per second by status class from `request_count` aligned to a rate and summed per class. */
export function classRates(list: MonitoringSeriesList): { rates: Record<StatusClass, number>; at: number | null } {
  const rates = Object.fromEntries(STATUS_CLASSES.map((item) => [item, 0])) as Record<StatusClass, number>;
  let at: number | null = null;
  for (const series of list.timeSeries ?? []) {
    const label = series.metric?.labels?.response_code_class ?? '';
    const point = series.points?.[0];
    const raw = point?.value?.doubleValue ?? (point?.value?.int64Value !== undefined ? Number(point.value.int64Value) : undefined);
    if (raw === undefined || !Number.isFinite(raw)) continue;
    const pointAt = pointTime(point);
    if (pointAt !== null && (at === null || pointAt > at)) at = pointAt;
    if ((STATUS_CLASSES as readonly string[]).includes(label)) rates[label as StatusClass] += raw;
  }
  return { rates, at };
}

/** The newest merged distribution in a list aligned with ALIGN_DELTA and summed across series. */
export function newestDistribution(list: MonitoringSeriesList): Distribution | null {
  return parseDistribution(newestPoint(list)?.value?.distributionValue);
}

/**
 * One minute of a Cloud Run service's traffic: requests by status class, latency
 * percentiles from the merged latency distribution and, per instance, the most requests it
 * served at once. A minute without requests reads as zero requests and unknown latency.
 */
export function trafficFromCloudRun(input: { at: number; counts: MonitoringSeriesList; latencies: MonitoringSeriesList; concurrency: MonitoringSeriesList }): HttpTraffic {
  const { rates, at } = classRates(input.counts);
  const latency = newestDistribution(input.latencies);
  const concurrency = newestDistribution(input.concurrency);
  const total = STATUS_CLASSES.reduce((sum, item) => sum + rates[item], 0);
  return {
    source: 'cloud_run',
    at: at ?? input.at,
    requestRate: total,
    byClass: rates,
    latency: {
      p50: percentile(latency, 0.5),
      p95: percentile(latency, 0.95),
      p99: percentile(latency, 0.99),
      mean: latency?.mean ?? null,
    },
    concurrency: {
      p95: percentile(concurrency, 0.95),
      peak: percentile(concurrency, 1),
    },
  };
}
