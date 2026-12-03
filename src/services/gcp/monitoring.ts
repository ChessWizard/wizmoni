import type { HttpTraffic } from '@/core/apis/derive';
import type { MonitoringSeriesList } from '@/core/apis/cloud-run';
import { trafficFromCloudRun } from '@/core/apis/cloud-run';
import { gcpFetch } from './auth';
import type { CloudRunTarget } from './run';

interface TimeSeriesList {
  timeSeries?: {
    metric?: { labels?: Record<string, string> };
    points?: { value?: { doubleValue?: number; int64Value?: string } }[];
  }[];
}

function latestValue(list: TimeSeriesList, reduce: 'sum' | 'max'): number | null {
  const values: number[] = [];
  for (const series of list.timeSeries ?? []) {
    const point = series.points?.[0]?.value;
    if (!point) continue;
    const value = point.doubleValue ?? (point.int64Value !== undefined ? Number(point.int64Value) : undefined);
    if (value !== undefined && Number.isFinite(value)) values.push(value);
  }
  if (!values.length) return null;
  return reduce === 'sum' ? values.reduce((total, value) => total + value, 0) : Math.max(...values);
}

/** One `timeSeries.list` read over the last five minutes, aligned per minute. */
export async function query<T = TimeSeriesList>(
  credentialId: string | null,
  project: string,
  filter: string,
  aligner: string,
  reducer?: string,
  groupBy: string[] = [],
): Promise<T> {
  const end = new Date();
  const start = new Date(end.getTime() - 5 * 60_000);
  const params = new URLSearchParams({
    filter,
    'interval.startTime': start.toISOString(),
    'interval.endTime': end.toISOString(),
    'aggregation.alignmentPeriod': '60s',
    'aggregation.perSeriesAligner': aligner,
  });
  if (reducer) params.set('aggregation.crossSeriesReducer', reducer);
  for (const field of groupBy) params.append('aggregation.groupByFields', field);
  return gcpFetch<T>(
    credentialId,
    `https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${params.toString()}`,
    { quotaProject: project },
  );
}

/** Instance count and CPU/memory utilisation of a Cloud Run service or worker pool, last five minutes. */
export async function cloudRunMetrics(
  credentialId: string | null,
  target: CloudRunTarget,
  kind: 'service' | 'workerPool',
): Promise<{ instances: number | null; cpu: number | null; memory: number | null }> {
  const resource =
    kind === 'service'
      ? serviceFilter(target)
      : `resource.type="cloud_run_worker_pool" AND resource.labels.worker_pool_name="${target.name}" AND resource.labels.location="${target.region}"`;

  const [instances, cpu, memory] = await Promise.all([
    query(credentialId, target.project, `metric.type="run.googleapis.com/container/instance_count" AND ${resource}`, 'ALIGN_MAX')
      .then((list) => latestValue(list, 'sum'))
      .catch(() => null),
    query(
      credentialId,
      target.project,
      `metric.type="run.googleapis.com/container/cpu/utilizations" AND ${resource}`,
      'ALIGN_PERCENTILE_95',
    )
      .then((list) => latestValue(list, 'max'))
      .catch(() => null),
    query(
      credentialId,
      target.project,
      `metric.type="run.googleapis.com/container/memory/utilizations" AND ${resource}`,
      'ALIGN_PERCENTILE_95',
    )
      .then((list) => latestValue(list, 'max'))
      .catch(() => null),
  ]);
  return { instances, cpu, memory };
}

function serviceFilter(target: CloudRunTarget): string {
  return `resource.type="cloud_run_revision" AND resource.labels.service_name="${target.name}" AND resource.labels.location="${target.region}"`;
}

/**
 * The last minute of a Cloud Run service's traffic in three reads: request rates per status
 * class, the latency distribution merged across revisions, and the per-instance concurrency
 * distribution. Percentiles come from the merged distributions, not one read each.
 */
export async function cloudRunTraffic(credentialId: string | null, target: CloudRunTarget): Promise<HttpTraffic> {
  const resource = serviceFilter(target);
  const [counts, latencies, concurrency] = await Promise.all([
    query<MonitoringSeriesList>(credentialId, target.project, `metric.type="run.googleapis.com/request_count" AND ${resource}`, 'ALIGN_RATE', 'REDUCE_SUM', ['metric.labels.response_code_class']),
    query<MonitoringSeriesList>(credentialId, target.project, `metric.type="run.googleapis.com/request_latencies" AND ${resource}`, 'ALIGN_DELTA', 'REDUCE_SUM'),
    query<MonitoringSeriesList>(credentialId, target.project, `metric.type="run.googleapis.com/container/max_request_concurrencies" AND ${resource}`, 'ALIGN_DELTA', 'REDUCE_SUM'),
  ]);
  return trafficFromCloudRun({ at: Date.now(), counts, latencies, concurrency });
}
