import { z } from 'zod';

export const CHART_TYPES = ['line', 'area', 'bar', 'pie'] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const CHART_SERIES_MAX = 8;
export const CHART_LABELS_MAX = 500;
export const PIE_PARTS_MAX = 7;

const value = z.preprocess((input) => (typeof input === 'string' && input.trim() !== '' && Number.isFinite(Number(input)) ? Number(input) : input), z.number().finite().nullable());

export const chartSpecSchema = z
  .object({
    type: z.enum(CHART_TYPES).catch('line'),
    title: z.string().max(200).default('').catch(''),
    unit: z.string().max(24).default('').catch(''),
    stacked: z.boolean().default(false).catch(false),
    labels: z.array(z.union([z.string(), z.number()]).transform(String)).min(1).max(CHART_LABELS_MAX),
    series: z.array(z.object({ name: z.string().max(120).default(''), values: z.array(value).max(CHART_LABELS_MAX) })).min(1).max(CHART_SERIES_MAX),
  })
  .refine((spec) => spec.series.some((item) => item.values.some((entry) => entry !== null)));

export type ChartSpec = z.infer<typeof chartSpecSchema>;

export function readChart(text: string): ChartSpec | null {
  try {
    const spec = chartSpecSchema.safeParse(JSON.parse(text));
    if (!spec.success) return null;
    return { ...spec.data, series: spec.data.series.map((item, index) => ({ name: item.name || `${index + 1}`, values: spec.data.labels.map((_, at) => item.values[at] ?? null) })) };
  } catch {
    return null;
  }
}

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

export function niceScale(low: number, high: number, wanted = 4): Scale {
  const from = Math.min(0, low);
  const to = Math.max(0, high);
  if (from === to) return { min: 0, max: 1, ticks: [0, 1] };
  const rough = (to - from) / wanted;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough * 0.999) ?? 10 * power;
  const start = Math.floor(from / step + 1e-9) * step;
  const end = Math.ceil(to / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let index = 0; index <= Math.round((end - start) / step); index += 1) ticks.push(Number((start + index * step).toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

export function chartRange(spec: ChartSpec): { low: number; high: number } {
  if (spec.type === 'bar' && spec.stacked) {
    const sums = spec.labels.map((_, at) => spec.series.reduce((sum, item) => ({ up: sum.up + Math.max(0, item.values[at] ?? 0), down: sum.down + Math.min(0, item.values[at] ?? 0) }), { up: 0, down: 0 }));
    return { low: Math.min(...sums.map((sum) => sum.down)), high: Math.max(...sums.map((sum) => sum.up)) };
  }
  const values = spec.series.flatMap((item) => item.values.filter((entry): entry is number => entry !== null));
  return { low: Math.min(...values), high: Math.max(...values) };
}

export interface PiePart {
  label: string;
  value: number;
  share: number;
  rest: boolean;
}

export function pieParts(spec: ChartSpec): PiePart[] {
  const values = spec.series[0].values;
  const parts = spec.labels.map((label, at) => ({ label, value: Math.max(0, values[at] ?? 0) })).filter((part) => part.value > 0);
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  const kept = parts.length > PIE_PARTS_MAX ? parts.slice().sort((a, b) => b.value - a.value).slice(0, PIE_PARTS_MAX - 1) : parts;
  const rest = total - kept.reduce((sum, part) => sum + part.value, 0);
  const out = kept.map((part) => ({ ...part, share: part.value / total, rest: false }));
  return parts.length > PIE_PARTS_MAX ? [...out, { label: '', value: rest, share: rest / total, rest: true }] : out;
}

export function lineSegments(values: readonly (number | null)[], at: (index: number, value: number) => [number, number]): [number, number][][] {
  const out: [number, number][][] = [];
  let open: [number, number][] = [];
  values.forEach((entry, index) => {
    if (entry === null) {
      if (open.length) out.push(open);
      open = [];
    } else open.push(at(index, entry));
  });
  if (open.length) out.push(open);
  return out;
}
