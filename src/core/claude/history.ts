import { z } from 'zod';
import type { RangeKey } from '../metrics/tiers';
import { RANGE_KEYS, RANGES } from '../metrics/tiers';
import type { ResourceKind } from '../resources/kinds';

/**
 * What the assistant reads of the history wizmoni has collected. Every question carries a
 * digest: for the metrics that describe each kind of resource, their average, lowest,
 * highest and latest values and when the peak was, over the last day, week, month and
 * everything stored. In a conversation on the API engine Claude can also read any stored
 * metric of any resource over any window, through the tools defined here.
 */
export const DIGEST_KEYS: Record<ResourceKind, string[]> = {
  nats: ['total.pub_rate', 'total.processed_rate', 'server.client_in_rate', 'server.client_out_rate', 'server.route_in_rate', 'total.backlog', 'js.storage', 'server.cpu', 'server.mem'],
  postgres: ['pg.tps', 'pg.cache_hit_pct', 'pg.connections_pct', 'pg.lock_waits', 'pg.longest_query_sec', 'pg.replication_lag_bytes', 'pg.wraparound_pct'],
  clickhouse: ['ch.query_rate', 'ch.inserted_rows_rate', 'ch.failed_pct', 'ch.memory_pct', 'ch.max_parts', 'ch.replica_delay', 'ch.cpu'],
  cluster: ['cluster.entry_rate', 'total.pub_rate', 'total.processed_rate', 'cluster.load_in', 'cluster.load_out', 'cluster.internal_in', 'cluster.up', 'total.backlog'],
  worker: ['worker.arrival_rate', 'worker.ack_rate', 'worker.backlog', 'worker.instances', 'platform.cpu'],
  api: ['api.request_rate', 'api.error_pct', 'api.latency_p95', 'api.instances', 'platform.cpu'],
  webapp: ['web.latency_ms', 'web.pages_down', 'web.assets_bytes', 'api.request_rate', 'api.error_pct', 'api.latency_p95', 'platform.cpu'],
  proxy: ['px.request_rate', 'px.error_pct', 'px.client_error_pct', 'px.latency_p95', 'px.connections', 'px.backends_down', 'px.sites_down'],
  zitadel: ['zt.latency_ms', 'zt.request_rate', 'zt.error_pct', 'zt.projection_lag_sec', 'zt.failed_events', 'zt.logins', 'zt.logins_failed', 'zt.pool_pct'],
  stack: ['stack.ok', 'stack.up', 'stack.down'],
  redis: ['redis.ops_rate', 'redis.mem_pct', 'redis.hit_ratio', 'redis.latency_ms', 'redis.clients', 'redis.evicted_rate'],
  endpoint: ['endpoint.latency_ms', 'endpoint.up'],
  machine: ['machine.cpu_pct', 'machine.mem_pct', 'machine.disk_pct', 'machine.load', 'machine.containers_down'],
};

/** How to read a metric name, for Claude. */
export const METRIC_NAMING =
  'Metric names are <scope>.<measure>. *_rate is per second; total.pub_rate is messages the streams stored and total.processed_rate messages the consumers acknowledged (the real work); server.client_* is everything on client connections, acks, pull requests and heartbeats included, and server.route_*/link_* what the servers of a cluster tell each other; cluster.load_* is the client connection traffic of all members; px.* is a web server or reverse proxy, web.* the pages of a web application, zt.* a ZITADEL (logins, logins_failed and the other event counts are per collection, not per second) and stack.* the members of a product group; *_pct is percent (0-100); *_ratio is 0-1; *_ms is milliseconds; mem, storage and bytes are bytes; cpu is percent of one core for servers and 0-1 utilisation for platforms; up is 1 or 0; backlog counts messages waiting or unacknowledged; instances counts running instances.';

export const DIGEST_WINDOWS = ['24h', '7d', '30d', 'all'] as const;
export type DigestWindow = (typeof DIGEST_WINDOWS)[number];

/** Buckets read per window for the digest: enough to place a peak, few enough to stay quick. */
export const DIGEST_POINTS = 240;

export interface Point {
  at: number;
  avg: number;
  min: number;
  max: number;
}

/** avg, min, max, last, and the time of the peak. */
export type WindowStats = [number, number, number, number, string];

/** Significant figures enough to read, short enough to keep the context small. */
export function compact(value: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  return Number(value.toPrecision(4));
}

/** The minute a time falls in, as UTC ISO: what the peak time is reported as. */
export function minuteOf(at: number): string {
  return new Date(Math.floor(at / 60_000) * 60_000).toISOString().slice(0, 16) + 'Z';
}

/** One window summarised; buckets are of equal length, so their averages weigh the same. */
export function windowStats(points: Point[]): WindowStats | null {
  if (!points.length) return null;
  let sum = 0;
  let low = points[0] as Point;
  let high = points[0] as Point;
  for (const point of points) {
    sum += point.avg;
    if (point.min < low.min) low = point;
    if (point.max > high.max) high = point;
  }
  const last = points[points.length - 1] as Point;
  return [compact(sum / points.length), compact(low.min), compact(high.max), compact(last.avg), minuteOf(high.at)];
}

export function windowSpanMs(window: DigestWindow, firstAt: number | null, now: number): number | null {
  if (window !== 'all') return RANGES[window].seconds * 1000;
  return firstAt === null ? null : Math.max(now - firstAt, 60_000);
}

export const HISTORY_RANGES = [...RANGE_KEYS, 'all'] as const satisfies readonly (RangeKey | 'all')[];

const isoTime = z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'an ISO 8601 time');

/** What Claude may ask of the metric_history tool; validated before anything is read. */
export const historyQuerySchema = z.object({
  resource: z.string().trim().min(1).max(200),
  metrics: z.array(z.string().trim().min(1).max(200)).min(1).max(8),
  range: z.enum(HISTORY_RANGES).optional(),
  from: isoTime.optional(),
  to: isoTime.optional(),
  points: z.number().int().min(10).max(500).optional(),
});
export type HistoryQuery = z.infer<typeof historyQuerySchema>;

export const listMetricsSchema = z.object({ resource: z.string().trim().min(1).max(200) });

/** The window a query reads: explicit times win, then a range, then the last 24 hours; never past now, never before the first record. */
export function queryWindow(query: Pick<HistoryQuery, 'range' | 'from' | 'to'>, now: number, firstAt: number | null): { from: number; to: number } | null {
  const to = Math.min(query.to ? Date.parse(query.to) : now, now);
  let from: number;
  if (query.from) from = Date.parse(query.from);
  else if (query.range === 'all') {
    if (firstAt === null) return null;
    from = firstAt;
  } else from = to - RANGES[query.range ?? '24h'].seconds * 1000;
  if (firstAt !== null) from = Math.max(from, firstAt);
  return to > from ? { from, to } : null;
}

export const HISTORY_TOOLS = [
  {
    name: 'list_metrics',
    description: `List the metrics wizmoni stores for one resource of this project, with how far back its history goes. Call it before metric_history when you do not know a metric's exact name. ${METRIC_NAMING}`,
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: { resource: { type: 'string', description: 'The resource name as the context shows it.' } },
      required: ['resource'],
    },
  },
  {
    name: 'metric_history',
    description:
      'Read the stored history of up to 8 metrics of one resource: one row per time bucket with the average, lowest and highest value, plus a summary. Use it to compare now with the past, find when something started, locate peaks, or check a trend the digest in the context only summarises. Give either a range or a from/to window (ISO 8601). Buckets are chosen to give about `points` rows (default 120); long windows read hourly rollups, so short spikes inside them show in the highest value, not the average.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object' as const,
      properties: {
        resource: { type: 'string', description: 'The resource name as the context shows it.' },
        metrics: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 8, description: 'Metric names, as list_metrics or the digest shows them.' },
        range: { type: 'string', enum: [...HISTORY_RANGES], description: 'A window ending now; "all" is everything stored. Ignored when from is given.' },
        from: { type: 'string', description: 'Window start, ISO 8601.' },
        to: { type: 'string', description: 'Window end, ISO 8601; now when omitted.' },
        points: { type: 'integer', minimum: 10, maximum: 500, description: 'About how many buckets to return.' },
      },
      required: ['resource', 'metrics'],
    },
  },
];
