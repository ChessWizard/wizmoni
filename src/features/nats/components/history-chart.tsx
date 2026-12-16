'use client';

import { useState } from 'react';
import useSWR from 'swr';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import type { ChartMarker, ChartSeries } from '@/shared/ui/charts';
import { AreaChart } from '@/shared/ui/charts';
import { Segmented } from '@/shared/ui/interactive';
import { ChartSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';

export interface ChartPreset {
  id: string;
  label: MessageKey;
  keys: { key: string; label: string }[];
  unit: 'rate' | 'bytes' | 'number' | 'percent';
}

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];
const RANGES = ['15m', '1h', '6h', '24h', '7d', '30d', '90d', '1y'] as const;
type Range = (typeof RANGES)[number];

interface SeriesPayload {
  from: number;
  to: number;
  bucketSec: number;
  tiers: ('raw' | '1m' | '1h')[];
  series: Record<string, { at: number; avg: number; min: number; max: number }[]>;
}

/** Stored metric history over a chosen range, for any preset of keys, read from the tier that fits the range. */
export function HistoryChart({ resourceId, presets }: { resourceId: string; presets: ChartPreset[] }) {
  const t = useTranslator();
  const format = useFormat();
  const [presetId, setPresetId] = useState(presets[0]?.id ?? '');
  const [range, setRange] = useState<Range>('1h');
  const preset = presets.find((item) => item.id === presetId) ?? presets[0];
  const query = preset ? `/api/resources/${resourceId}/series?range=${range}&${preset.keys.map((item) => `key=${encodeURIComponent(item.key)}`).join('&')}` : null;
  const { data } = useSWR<SeriesPayload>(query, fetchJson, { refreshInterval: range === '15m' || range === '1h' ? 15_000 : 60_000 });
  const { data: deploys } = useSWR<{ markers: ChartMarker[] }>(data ? `/api/resources/${resourceId}/deploys?from=${data.from}&to=${data.to}` : null, fetchJson, { refreshInterval: 60_000 });
  const series: ChartSeries[] = preset
    ? preset.keys.map((item, index) => ({
        label: item.label,
        color: COLORS[index % COLORS.length],
        points: (data?.series[item.key] ?? []).map((point) => ({ at: point.at, value: point.avg })),
      }))
    : [];
  const formatter = (value: number) =>
    preset?.unit === 'rate' ? format.rate(value) : preset?.unit === 'bytes' ? format.bytes(value) : preset?.unit === 'percent' ? `${format.number(value, 1)}%` : format.compact(value);

  return (
    <div className="stack">
      <div className="row spread wrap">
        <SelectBox className="select" style={{ maxWidth: 320 }} value={presetId} onChange={(event) => setPresetId(event.target.value)}>
          {presets.map((item) => (
            <option key={item.id} value={item.id}>
              {t(item.label)}
              {item.keys.length === 1 && item.keys[0].label ? ` · ${item.keys[0].label}` : ''}
            </option>
          ))}
        </SelectBox>
        <Segmented value={range} onChange={setRange} options={RANGES.map((value) => ({ value, label: value }))} />
      </div>
      {data ? (
        <AreaChart
          series={series}
          format={formatter}
          empty={t('chart.empty')}
          window={{ from: data.from, to: data.to }}
          gapMs={data.bucketSec * 2_500}
          markers={deploys?.markers ?? []}
        />
      ) : (
        <ChartSkeleton height={220} />
      )}
      {data ? (
        <div className="xs faint">
          {data.tiers.length ? t(`chart.resolution.${data.tiers[0]}`, { step: format.duration(data.bucketSec) }) : null}
          {data.tiers.length > 1 ? ` ${t('chart.resolution.recent')}` : null}
        </div>
      ) : null}
    </div>
  );
}
