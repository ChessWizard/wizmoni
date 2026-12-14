import { z } from 'zod';
import type { SpanRecord } from './otlp';
import { STATUS_ERROR } from './otlp';

export const traceSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  sampleRate: z.number().min(0).max(1).default(0.1),
  slowMs: z.number().int().min(1).max(600_000).default(1000),
  retentionDays: z.number().int().min(1).max(90).default(7),
  services: z.record(z.string(), z.string()).default({}),
});
export type TraceSettings = z.infer<typeof traceSettingsSchema>;

export const TRACE_DEFAULTS: TraceSettings = { enabled: true, sampleRate: 0.1, slowMs: 1000, retentionDays: 7, services: {} };

export function readTraceSettings(value: unknown): TraceSettings {
  const parsed = traceSettingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : TRACE_DEFAULTS;
}

export function traceBucket(traceId: string): number {
  const tail = traceId.slice(-8);
  const value = Number.parseInt(tail, 16);
  return Number.isFinite(value) ? value / 0xffffffff : 1;
}

export function keepSpan(span: Pick<SpanRecord, 'traceId' | 'status' | 'durationUs'>, settings: Pick<TraceSettings, 'sampleRate' | 'slowMs'>): boolean {
  if (span.status === STATUS_ERROR) return true;
  if (span.durationUs >= settings.slowMs * 1000) return true;
  return traceBucket(span.traceId) < settings.sampleRate;
}

export const FUTURE_SKEW_MS = 3_600_000;

export function timelySpans<T extends Pick<SpanRecord, 'startUs'>>(spans: T[], retentionDays: number, now: number): T[] {
  const oldest = now - retentionDays * 86_400_000;
  const newest = now + FUTURE_SKEW_MS;
  return spans.filter((span) => {
    const at = span.startUs / 1000;
    return Number.isFinite(at) && at >= oldest && at <= newest;
  });
}

export function keptSpans<T extends Pick<SpanRecord, 'traceId' | 'status' | 'durationUs'>>(spans: T[], settings: Pick<TraceSettings, 'sampleRate' | 'slowMs'>): T[] {
  const forced = new Set(spans.filter((span) => span.status === STATUS_ERROR || span.durationUs >= settings.slowMs * 1000).map((span) => span.traceId));
  return spans.filter((span) => forced.has(span.traceId) || keepSpan(span, settings));
}

export function isEntry(span: Pick<SpanRecord, 'kind' | 'parentId'>): boolean {
  return span.kind === 2 || span.kind === 5 || !span.parentId;
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export interface MinuteStats {
  requests: number;
  errors: number;
  slow: number;
  durations: number[];
}

export const RESERVOIR = 20_000;

export function addToStats(stats: MinuteStats, span: Pick<SpanRecord, 'status' | 'durationUs'>, slowMs: number, random: () => number): void {
  stats.requests += 1;
  if (span.status === STATUS_ERROR) stats.errors += 1;
  const ms = span.durationUs / 1000;
  if (ms >= slowMs) stats.slow += 1;
  if (stats.durations.length < RESERVOIR) stats.durations.push(ms);
  else {
    const slot = Math.floor(random() * stats.requests);
    if (slot < RESERVOIR) stats.durations[slot] = ms;
  }
}

export function statsFrame(stats: MinuteStats): Record<string, number> {
  const sorted = [...stats.durations].sort((a, b) => a - b);
  const frame: Record<string, number> = { requests: stats.requests, errors: stats.errors, slow: stats.slow };
  for (const [key, p] of [['p50', 50], ['p95', 95], ['p99', 99]] as const) {
    const value = percentile(sorted, p);
    if (value !== null) frame[key] = Math.round(value * 100) / 100;
  }
  return frame;
}

export interface WaterfallRow<T extends { spanId: string; parentId: string | null; startUs: number; durationUs: number }> {
  span: T;
  depth: number;
  offset: number;
  width: number;
}

export function waterfall<T extends { spanId: string; parentId: string | null; startUs: number; durationUs: number }>(spans: T[]): { rows: WaterfallRow<T>[]; startUs: number; durationUs: number } {
  if (!spans.length) return { rows: [], startUs: 0, durationUs: 0 };
  const startUs = Math.min(...spans.map((span) => span.startUs));
  const endUs = Math.max(...spans.map((span) => span.startUs + span.durationUs));
  const total = Math.max(1, endUs - startUs);
  const ids = new Set(spans.map((span) => span.spanId));
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const span of spans) {
    if (span.parentId && ids.has(span.parentId) && span.parentId !== span.spanId) {
      const list = children.get(span.parentId) ?? [];
      list.push(span);
      children.set(span.parentId, list);
    } else roots.push(span);
  }
  const byStart = (a: T, b: T) => a.startUs - b.startUs;
  const rows: WaterfallRow<T>[] = [];
  const seen = new Set<string>();
  const visit = (span: T, depth: number) => {
    if (seen.has(span.spanId)) return;
    seen.add(span.spanId);
    rows.push({ span, depth, offset: (span.startUs - startUs) / total, width: Math.max(span.durationUs / total, 0.002) });
    for (const child of (children.get(span.spanId) ?? []).sort(byStart)) visit(child, depth + 1);
  };
  for (const root of roots.sort(byStart)) visit(root, 0);
  return { rows, startUs, durationUs: endUs - startUs };
}

export const traceSearchSchema = z.object({
  service: z.string().trim().max(200).default(''),
  operation: z.string().trim().max(200).default(''),
  minMs: z.number().min(0).max(3_600_000).nullable().default(null),
  errorsOnly: z.boolean().default(false),
  attribute: z.string().trim().max(300).default(''),
  traceId: z.string().trim().max(64).default(''),
  windowMin: z.number().int().min(5).max(7 * 1440).default(60),
});
export type TraceSearch = z.infer<typeof traceSearchSchema>;

export function parseAttributeFilter(text: string): { key: string; value: string } | null {
  const index = text.indexOf('=');
  if (index <= 0) return null;
  const key = text.slice(0, index).trim();
  const value = text.slice(index + 1).trim();
  return key ? { key, value } : null;
}
