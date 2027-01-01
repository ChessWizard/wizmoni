import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsJson } from './client';

/** One measurement of CloudWatch: what it is called there and how a minute of it is summed up. */
export interface AwsMetric {
  namespace: string;
  name: string;
  stat: string;
  dims: Record<string, string>;
}

export interface AwsPoint {
  at: number;
  value: number;
}

/** CloudWatch bills every metric it is asked for, so a reading is kept nearly two minutes. */
export const AWS_METRICS_TTL_MS = 110_000;
const PER_REQUEST = 400;

interface MetricData {
  MetricDataResults?: { Id?: string; Label?: string; Timestamps?: number[]; Values?: number[] }[];
  NextToken?: string;
}

async function read(place: AwsPlace, queries: object[], range: { from: number; to: number }): Promise<Map<string, { label: string; points: AwsPoint[] }[]>> {
  const out = new Map<string, { label: string; points: AwsPoint[] }[]>();
  let token: string | undefined;
  do {
    const page: MetricData = await awsJson<MetricData>(place, 'cloudwatch', 'GetMetricData', { MetricDataQueries: queries, StartTime: Math.floor(range.from / 1000), EndTime: Math.ceil(range.to / 1000), ScanBy: 'TimestampAscending', NextToken: token });
    for (const { Id = '', Label = '', Timestamps = [], Values = [] } of page.MetricDataResults ?? []) {
      const list = out.get(Id) ?? [];
      const points = Timestamps.map((at, index) => ({ at: Math.round(at * 1000), value: Values[index] })).filter((point) => Number.isFinite(point.value));
      const known = list.find((item) => item.label === Label);
      if (known) known.points.push(...points);
      else list.push({ label: Label, points });
      out.set(Id, list);
    }
    token = page.NextToken;
  } while (token);
  return out;
}

/** Several measurements over a time, each as a line of points; one that has no data is an empty line. */
export async function awsSeries<K extends string>(place: AwsPlace, metrics: Record<K, AwsMetric>, range: { from: number; to: number; periodSec: number }): Promise<Record<K, AwsPoint[]>> {
  const keys = Object.keys(metrics) as K[];
  const out = Object.fromEntries(keys.map((key) => [key, []])) as unknown as Record<K, AwsPoint[]>;
  for (let start = 0; start < keys.length; start += PER_REQUEST) {
    const part = keys.slice(start, start + PER_REQUEST);
    const queries = part.map((key, index) => {
      const metric = metrics[key];
      return { Id: `m${index}`, MetricStat: { Metric: { Namespace: metric.namespace, MetricName: metric.name, Dimensions: Object.entries(metric.dims).map(([Name, Value]) => ({ Name, Value })) }, Period: range.periodSec, Stat: metric.stat }, ReturnData: true };
    });
    const found = await read(place, queries, range);
    part.forEach((key, index) => {
      out[key] = (found.get(`m${index}`) ?? []).flatMap((item) => item.points).sort((a, b) => a.at - b.at);
    });
  }
  return out;
}

/** The newest value of each measurement in the last minutes, or null where there is none. */
export async function awsLatest<K extends string>(place: AwsPlace, metrics: Record<K, AwsMetric>, options: { minutes?: number; periodSec?: number } = {}): Promise<Record<K, number | null>> {
  const { minutes = 6, periodSec = 60 } = options;
  const to = Date.now();
  const series = await awsSeries(place, metrics, { from: to - minutes * 60_000, to, periodSec });
  return Object.fromEntries(Object.entries<AwsPoint[]>(series).map(([key, points]) => [key, points.at(-1)?.value ?? null])) as Record<K, number | null>;
}

/** The dimensions a metric is written with, for agents that add their own; looked up once an hour. */
export function awsDimensions(place: AwsPlace, namespace: string, name: string, known: Record<string, string>): Promise<Record<string, string>[]> {
  const key = `aws:dims:${place.credentialId}:${place.region}:${namespace}:${name}:${JSON.stringify(known)}`;
  return cachedFor(key, 60 * 60_000, async () => {
    const found = await awsJson<{ Metrics?: { Dimensions?: { Name: string; Value: string }[] }[] }>(place, 'cloudwatch', 'ListMetrics', { Namespace: namespace, MetricName: name, Dimensions: Object.entries(known).map(([Name, Value]) => ({ Name, Value })), RecentlyActive: 'PT3H' });
    return (found.Metrics ?? []).map((metric) => Object.fromEntries((metric.Dimensions ?? []).map((item) => [item.Name, item.Value])));
  });
}
