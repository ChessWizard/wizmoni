import { Prisma } from '@prisma/client';
import type { Frame } from '@/core/metrics/flatten';
import type { RangeKey, Tier, Watermarks } from '@/core/metrics/tiers';
import { BUCKET_ORIGIN, RANGES, TIER_SPECS, planWindow } from '@/core/metrics/tiers';
import type { HistoryFrame } from '@/core/rules/types';
import { prisma } from '@/services/db/client';
import { decodeFrame, encodeFrame, keyIds, keyNames } from './keys';
import { ensurePartitions, isMissingPartition, iso, metricStore, readMeta, table } from './schema';

export { RANGE_KEYS, RANGES, isRange } from '@/core/metrics/tiers';
export type { RangeKey } from '@/core/metrics/tiers';

const ORIGIN = BUCKET_ORIGIN;
const RECENT_WINDOW_MS = 7 * 86_400_000;

/** One collection into the raw tier. A missing partition is made and the write retried once. */
export async function writeFrame(resourceId: string, at: number, values: Frame): Promise<void> {
  const info = await metricStore();
  const encoded = await encodeFrame(values);
  const statement = Prisma.sql`
    INSERT INTO ${table('frames_raw')} (resource_id, at, values)
    VALUES (${resourceId}, ${iso(at)}::timestamptz, ${JSON.stringify(encoded)}::jsonb)
    ON CONFLICT DO NOTHING
  `;
  try {
    await prisma.$executeRaw(statement);
  } catch (error) {
    if (info.engine !== 'postgres' || !isMissingPartition(error)) throw error;
    await ensurePartitions('raw', at, at);
    await prisma.$executeRaw(statement);
  }
}

/** The newest raw frames of a resource, oldest first: what the rules look back over after a restart. */
export async function recentFrames(resourceId: string, limit: number, now = Date.now()): Promise<HistoryFrame[]> {
  await metricStore();
  const rows = await prisma.$queryRaw<{ at: Date; values: Frame }[]>(Prisma.sql`
    SELECT at, values FROM ${table('frames_raw')}
    WHERE resource_id = ${resourceId} AND at >= ${iso(now - RECENT_WINDOW_MS)}::timestamptz
    ORDER BY at DESC
    LIMIT ${limit}
  `);
  const frames: HistoryFrame[] = [];
  for (const row of rows.reverse()) frames.push({ at: row.at.getTime(), values: await decodeFrame(row.values) });
  return frames;
}

/** The keys a resource's newest frame carries, for metric pickers; an idle resource falls back to its hourly history. */
export async function latestKeys(resourceId: string, now = Date.now()): Promise<string[]> {
  await metricStore();
  const raw = await prisma.$queryRaw<{ values: Record<string, unknown> }[]>(Prisma.sql`
    SELECT values FROM ${table('frames_raw')}
    WHERE resource_id = ${resourceId} AND at >= ${iso(now - RECENT_WINDOW_MS)}::timestamptz
    ORDER BY at DESC LIMIT 1
  `);
  const row =
    raw[0] ??
    (
      await prisma.$queryRaw<{ values: Record<string, unknown> }[]>(Prisma.sql`
        SELECT values FROM ${table('frames_1h')} WHERE resource_id = ${resourceId} ORDER BY bucket DESC LIMIT 1
      `)
    )[0];
  if (!row) return [];
  return [...(await keyNames(Object.keys(row.values))).values()].sort();
}

export async function watermarks(): Promise<Watermarks> {
  await metricStore();
  const rows = await prisma.$queryRaw<{ key: string; value: { at: string } }[]>(Prisma.sql`
    SELECT key, value FROM ${table('meta')} WHERE key IN ('watermark:1m', 'watermark:1h')
  `);
  const read = (key: string) => {
    const at = rows.find((row) => row.key === key)?.value.at;
    return at ? Date.parse(at) : null;
  };
  return { '1m': read('watermark:1m'), '1h': read('watermark:1h') };
}

export interface SeriesPoint {
  at: number;
  avg: number;
  min: number;
  max: number;
}

export interface SeriesResult {
  range: RangeKey;
  from: number;
  to: number;
  bucketSec: number;
  tiers: Tier[];
  series: Record<string, SeriesPoint[]>;
}

function segmentSql(tier: Tier, resourceId: string, bucket: string, from: number, to: number): Prisma.Sql {
  if (tier === 'raw') {
    return Prisma.sql`
      SELECT date_bin(${bucket}::interval, r.at, ${ORIGIN}::timestamptz) AS t, k.key,
             (r.values->>k.key)::float8 AS avg, (r.values->>k.key)::float8 AS mn, (r.values->>k.key)::float8 AS mx, 1::float8 AS w
      FROM ${table('frames_raw')} r CROSS JOIN keys k
      WHERE r.resource_id = ${resourceId} AND r.at >= ${iso(from)}::timestamptz AND r.at < ${iso(to)}::timestamptz AND r.values ? k.key
    `;
  }
  return Prisma.sql`
    SELECT date_bin(${bucket}::interval, s.bucket, ${ORIGIN}::timestamptz) AS t, k.key,
           (s.values->k.key->>0)::float8 AS avg, (s.values->k.key->>1)::float8 AS mn, (s.values->k.key->>2)::float8 AS mx, s.samples::float8 AS w
    FROM ${table(TIER_SPECS[tier].table)} s CROSS JOIN keys k
    WHERE s.resource_id = ${resourceId} AND s.bucket >= ${iso(from)}::timestamptz AND s.bucket < ${iso(to)}::timestamptz AND s.values ? k.key
  `;
}

/**
 * Several metrics over a range in one query. Long ranges read hourly rollups, the day reads
 * minute rollups, and whatever has not been rolled up yet comes from finer tiers, weighted by
 * the samples behind each row so the averages stay exact across the seams.
 */
export async function series(resourceId: string, keys: string[], range: RangeKey, now = Date.now()): Promise<SeriesResult> {
  const { bucketSec, seconds, tier } = RANGES[range];
  const read = await readWindow(resourceId, keys, { from: now - seconds * 1000, to: now, tier, bucketSec });
  return { range, ...read };
}

export type WindowResult = Omit<SeriesResult, 'range'>;

/** Several metrics over any window, in buckets of `bucketSec`, read from `tier` and the finer tiers past its watermark. */
export async function readWindow(resourceId: string, keys: string[], window: { from: number; to: number; tier: Tier; bucketSec: number }): Promise<WindowResult> {
  const { from, to: now, bucketSec } = window;
  const segments = planWindow(from, now, window.tier, await watermarks());
  const out: Record<string, SeriesPoint[]> = Object.fromEntries(keys.map((key) => [key, []]));
  const ids = await keyIds(keys, false);
  const byId = new Map([...ids].map(([name, id]) => [id, name]));
  if (!segments.length || !ids.size) return { from, to: now, bucketSec, tiers: segments.map((segment) => segment.tier), series: out };
  const bucket = `${bucketSec} seconds`;
  const parts = segments.map((segment) => segmentSql(segment.tier, resourceId, bucket, segment.from, segment.tier === 'raw' ? segment.to + 1000 : segment.to));
  const rows = await prisma.$queryRaw<{ t: Date; key: string; avg: number; min: number; max: number }[]>(Prisma.sql`
    WITH keys AS (SELECT unnest(${[...ids.values()]}::text[]) AS key),
    src AS (${Prisma.join(parts, ' UNION ALL ')})
    SELECT t, key, sum(avg * w) / sum(w) AS avg, min(mn) AS min, max(mx) AS max
    FROM src
    GROUP BY t, key
    ORDER BY key, t
  `);
  for (const row of rows) {
    const name = byId.get(row.key);
    if (name) out[name].push({ at: new Date(row.t).getTime(), avg: Number(row.avg), min: Number(row.min), max: Number(row.max) });
  }
  return { from, to: now, bucketSec, tiers: segments.map((segment) => segment.tier), series: out };
}

export interface ResourceSeries {
  series: Record<string, SeriesPoint[]>;
  /** The buckets anything was read in, whatever it held; empty unless asked for. */
  read: Set<number>;
}

function manySql(tier: Tier, ids: string[], bucket: string, from: number, to: number, presence: boolean): Prisma.Sql {
  const source = table(TIER_SPECS[tier].table);
  const column = Prisma.raw(`s.${TIER_SPECS[tier].timeColumn}`);
  const weight = tier === 'raw' ? Prisma.sql`1::float8` : Prisma.sql`s.samples::float8`;
  const value = (index: number) => (tier === 'raw' ? Prisma.sql`(s.values->>k.key)::float8` : Prisma.sql`(s.values->k.key->>${Prisma.raw(String(index))})::float8`);
  const within = Prisma.sql`s.resource_id = ANY(${ids}::text[]) AND ${column} >= ${iso(from)}::timestamptz AND ${column} < ${iso(to)}::timestamptz`;
  const measured = Prisma.sql`
    SELECT s.resource_id AS id, date_bin(${bucket}::interval, ${column}, ${ORIGIN}::timestamptz) AS t, k.key, ${value(0)} AS avg, ${value(1)} AS mn, ${value(2)} AS mx, ${weight} AS w
    FROM ${source} s CROSS JOIN keys k
    WHERE ${within} AND s.values ? k.key
  `;
  if (!presence) return measured;
  return Prisma.sql`${measured}
    UNION ALL
    SELECT s.resource_id AS id, date_bin(${bucket}::interval, ${column}, ${ORIGIN}::timestamptz) AS t, ''::text AS key, 0::float8 AS avg, 0::float8 AS mn, 0::float8 AS mx, ${weight} AS w
    FROM ${source} s
    WHERE ${within}
  `;
}

/** The same metrics of several resources over one window, read in a single statement. */
export async function readMany(seriesIds: string[], keys: string[], window: { from: number; to: number; tier: Tier; bucketSec: number }, presence = false): Promise<Map<string, ResourceSeries>> {
  const out = new Map<string, ResourceSeries>(seriesIds.map((id) => [id, { series: Object.fromEntries(keys.map((key) => [key, []])), read: new Set<number>() }]));
  const segments = seriesIds.length ? planWindow(window.from, window.to, window.tier, await watermarks()) : [];
  const ids = await keyIds(keys, false);
  if (!segments.length || (!ids.size && !presence)) return out;
  const names = new Map([...ids].map(([name, id]) => [id, name]));
  const bucket = `${window.bucketSec} seconds`;
  const parts = segments.map((segment) => manySql(segment.tier, seriesIds, bucket, segment.from, segment.tier === 'raw' ? segment.to + 1000 : segment.to, presence));
  const rows = await prisma.$queryRaw<{ id: string; t: Date; key: string; avg: number; min: number; max: number }[]>(Prisma.sql`
    WITH keys AS (SELECT unnest(${[...ids.values()]}::text[]) AS key),
    src AS (${Prisma.join(parts, ' UNION ALL ')})
    SELECT id, t, key, sum(avg * w) / sum(w) AS avg, min(mn) AS min, max(mx) AS max
    FROM src
    GROUP BY id, t, key
    ORDER BY id, key, t
  `);
  for (const row of rows) {
    const found = out.get(row.id);
    const at = new Date(row.t).getTime();
    if (row.key === '') found?.read.add(at);
    else found?.series[names.get(row.key) ?? '']?.push({ at, avg: Number(row.avg), min: Number(row.min), max: Number(row.max) });
  }
  return out;
}

/** When a resource's stored history begins: the oldest hourly rollup, else the oldest minute or raw frame. */
export async function firstRecordAt(resourceId: string): Promise<number | null> {
  await metricStore();
  for (const tier of ['1h', '1m', 'raw'] as const) {
    const column = TIER_SPECS[tier].timeColumn;
    const rows = await prisma.$queryRaw<{ first: Date | null }[]>(Prisma.sql`
      SELECT min(${Prisma.raw(column)}) AS first FROM ${table(TIER_SPECS[tier].table)} WHERE resource_id = ${resourceId}
    `);
    const first = rows[0]?.first;
    if (first) return new Date(first).getTime();
  }
  return null;
}

/** Everything stored for a resource, in every tier; part of deleting the resource. */
export async function deleteResourceMetrics(resourceIds: string[]): Promise<void> {
  if (!resourceIds.length) return;
  await metricStore();
  for (const name of ['frames_raw', 'frames_1m', 'frames_1h']) {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM ${table(name)} WHERE resource_id = ANY(${resourceIds}::text[])`);
  }
}

export async function deleteSeriesWithPrefix(prefix: string): Promise<void> {
  if (!prefix) return;
  await metricStore();
  const pattern = `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  for (const name of ['frames_raw', 'frames_1m', 'frames_1h']) {
    await prisma.$executeRaw(Prisma.sql`DELETE FROM ${table(name)} WHERE resource_id LIKE ${pattern}`);
  }
}

export async function lastJob<T>(name: 'rollup' | 'retention' | 'legacy_import'): Promise<T | null> {
  await metricStore();
  return readMeta<T>(name === 'legacy_import' ? name : `job:${name}`);
}
