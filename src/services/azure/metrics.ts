import type { TrafficPoint } from '@/core/apis/cloud-traffic';
import { AZURE_API } from '@/core/azure/places';
import { azureCall } from './client';

export interface AzureMetric {
  name: string;
  stat: 'average' | 'total' | 'maximum' | 'minimum';
  /** One line per value of a dimension, or only the values that are asked for: `podName eq '*'`. */
  filter?: string;
}

export interface AzureLine {
  labels: Record<string, string>;
  points: TrafficPoint[];
}

export interface AzureRange {
  from: number;
  to: number;
  interval: 'PT1M' | 'PT5M' | 'PT15M' | 'PT1H';
}

interface MetricAnswer {
  value?: {
    name?: { value?: string };
    timeseries?: { metadatavalues?: { name?: { value?: string }; value?: string }[]; data?: ({ timeStamp?: string } & Partial<Record<AzureMetric['stat'], number>>)[] }[];
  }[];
}

export const AZURE_METRICS_TTL_MS = 55_000;
const PER_REQUEST = 20;

const iso = (at: number): string => new Date(Math.floor(at / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** Measurements of one Azure resource. Those that are summed up and split alike go into one request. */
export async function azureSeries<K extends string>(credentialId: string | null, id: string, metrics: Record<K, AzureMetric>, range: AzureRange): Promise<Record<K, AzureLine[]>> {
  const out = Object.fromEntries(Object.keys(metrics).map((key) => [key, [] as AzureLine[]])) as Record<K, AzureLine[]>;
  const groups = new Map<string, [K, AzureMetric][]>();
  for (const entry of Object.entries(metrics) as [K, AzureMetric][]) {
    const key = `${entry[1].stat}|${entry[1].filter ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  const requests = [...groups.values()].flatMap((entries) => Array.from({ length: Math.ceil(entries.length / PER_REQUEST) }, (_, index) => entries.slice(index * PER_REQUEST, (index + 1) * PER_REQUEST)));
  await Promise.all(
    requests.map(async (entries) => {
      const [, { stat, filter }] = entries[0];
      const answer = await azureCall<MetricAnswer>(credentialId, `${id}/providers/Microsoft.Insights/metrics`, {
        version: AZURE_API.metrics,
        query: { metricnames: entries.map(([, metric]) => metric.name).join(','), aggregation: stat, interval: range.interval, timespan: `${iso(range.from)}/${iso(range.to)}`, $filter: filter },
      });
      for (const [key, metric] of entries) {
        const found = answer.value?.find((item) => item.name?.value?.toLowerCase() === metric.name.toLowerCase());
        out[key] = (found?.timeseries ?? []).map((line) => ({
          labels: Object.fromEntries((line.metadatavalues ?? []).map((item) => [(item.name?.value ?? '').toLowerCase(), item.value ?? ''])),
          points: (line.data ?? []).flatMap((point) => {
            const value = point[stat];
            const at = Date.parse(point.timeStamp ?? '');
            return typeof value === 'number' && Number.isFinite(at) ? [{ at, value }] : [];
          }),
        }));
      }
    }),
  );
  return out;
}

/** The newest value of each measurement in the last minutes, or null where there is none. */
export async function azureLatest<K extends string>(credentialId: string | null, id: string, metrics: Record<K, AzureMetric>, minutes = 10): Promise<Record<K, number | null>> {
  const to = Date.now();
  const found = await azureSeries(credentialId, id, metrics, { from: to - minutes * 60_000, to, interval: 'PT1M' });
  return Object.fromEntries(Object.entries<AzureLine[]>(found).map(([key, lines]) => [key, lines[0]?.points.at(-1)?.value ?? null])) as Record<K, number | null>;
}

/** The newest value of a measurement per value of one dimension. */
export function newestBy(lines: readonly AzureLine[], dimension: string): Map<string, number> {
  return new Map(
    lines.flatMap((line) => {
      const name = line.labels[dimension.toLowerCase()];
      const last = line.points.at(-1);
      return name && last ? [[name, last.value] as const] : [];
    }),
  );
}
