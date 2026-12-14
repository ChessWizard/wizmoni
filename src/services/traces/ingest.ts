import { gunzipSync, inflateSync } from 'node:zlib';
import type { MinuteStats } from '@/core/traces/model';
import { addToStats, isEntry, keptSpans, statsFrame, timelySpans } from '@/core/traces/model';
import type { SpanRecord } from '@/core/traces/otlp';
import { decodeJson, decodeProtobuf } from '@/core/traces/otlp';
import { traceSeries } from '@/core/observe/rules';
import { writeFrame } from '@/services/metrics/store';
import { traceSettings } from './settings';
import { insertSpans } from './store';

export const MAX_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_DECODED_BYTES = 48 * 1024 * 1024;
const MINUTE_MS = 60_000;
const FLUSH_AFTER_MS = 2 * MINUTE_MS;
const LATE_MS = 10 * MINUTE_MS;

interface Aggregates {
  minutes: Map<string, Map<number, MinuteStats>>;
  flushedUntil: Map<string, number>;
}

const holder = globalThis as typeof globalThis & { __wizmoniTraceStats?: Aggregates };

function aggregates(): Aggregates {
  holder.__wizmoniTraceStats ??= { minutes: new Map(), flushedUntil: new Map() };
  return holder.__wizmoniTraceStats;
}

export class IngestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function decodeRequest(body: Buffer, contentType: string, contentEncoding: string): SpanRecord[] {
  let bytes = body;
  const encoding = contentEncoding.toLowerCase();
  try {
    if (encoding.includes('gzip')) bytes = gunzipSync(bytes, { maxOutputLength: MAX_DECODED_BYTES });
    else if (encoding.includes('deflate')) bytes = inflateSync(bytes, { maxOutputLength: MAX_DECODED_BYTES });
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'ERR_BUFFER_TOO_LARGE') throw new IngestError('The export is larger than 48 MB once decompressed; lower the batch size.', 413);
    throw new IngestError('The body could not be decompressed.', 400);
  }
  const type = contentType.toLowerCase();
  try {
    if (type.includes('json')) return decodeJson(JSON.parse(bytes.toString('utf8')));
    if (type.includes('protobuf') || type.includes('octet-stream') || !type) return decodeProtobuf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    throw new IngestError('The body is not a valid OTLP trace export.', 400);
  }
  throw new IngestError(`Unsupported content type ${contentType}. Send application/x-protobuf or application/json.`, 415);
}

function track(projectId: string, span: SpanRecord, slowMs: number, now: number): void {
  const state = aggregates();
  const key = `${projectId}\u0000${span.service}`;
  const ended = (span.startUs + span.durationUs) / 1000;
  const current = Math.floor(now / MINUTE_MS) * MINUTE_MS;
  let minute = Number.isFinite(ended) ? Math.floor(ended / MINUTE_MS) * MINUTE_MS : current;
  const flushed = state.flushedUntil.get(key) ?? 0;
  if (minute < flushed || minute < now - LATE_MS || minute > now + MINUTE_MS) minute = current;
  let byMinute = state.minutes.get(key);
  if (!byMinute) {
    byMinute = new Map();
    state.minutes.set(key, byMinute);
  }
  let stats = byMinute.get(minute);
  if (!stats) {
    stats = { requests: 0, errors: 0, slow: 0, durations: [] };
    byMinute.set(minute, stats);
  }
  addToStats(stats, span, slowMs, Math.random);
}

export async function ingestSpans(projectId: string, spans: SpanRecord[], now = Date.now()): Promise<{ accepted: number; stored: number }> {
  const settings = await traceSettings(projectId);
  if (!settings.enabled) return { accepted: spans.length, stored: 0 };
  for (const span of spans) if (isEntry(span)) track(projectId, span, settings.slowMs, now);
  const kept = keptSpans(timelySpans(spans, settings.retentionDays, now), settings);
  const stored = await insertSpans(projectId, kept);
  return { accepted: spans.length, stored };
}

export async function flushTraceStats(now = Date.now()): Promise<number> {
  const state = aggregates();
  const limit = Math.floor((now - FLUSH_AFTER_MS) / MINUTE_MS) * MINUTE_MS;
  let written = 0;
  for (const [key, byMinute] of state.minutes) {
    const [projectId, service] = key.split('\u0000');
    for (const [minute, stats] of [...byMinute.entries()].sort((a, b) => a[0] - b[0])) {
      if (minute > limit) continue;
      byMinute.delete(minute);
      state.flushedUntil.set(key, Math.max(state.flushedUntil.get(key) ?? 0, minute + MINUTE_MS));
      await writeFrame(traceSeries(projectId, service), minute, statsFrame(stats));
      written += 1;
    }
    if (!byMinute.size) state.minutes.delete(key);
  }
  return written;
}
