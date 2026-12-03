import { Prisma } from '@prisma/client';
import type { Retention, Tier } from '@/core/metrics/tiers';
import { MINUTE_GRACE_MS, TIER_SPECS, TIERS, expiredPartitions, partitionStart, periodEnd, retentionCutoff, retentionDays, rollupWindow } from '@/core/metrics/tiers';
import { prisma } from '@/services/db/client';
import type { Engine, StoreInfo } from './schema';
import { SCHEMA, dropPartition, ensurePartitions, importLegacyFrames, iso, listPartitions, metricStore, premakePartitions, readMeta, table, writeMeta } from './schema';
import { watermarks } from './store';

const ORIGIN = '2000-01-01T00:00:00Z';
const ROLLUP_BUDGET_MS = 20_000;

export interface JobRecord {
  at: string;
  ms: number;
  error: string | null;
  [detail: string]: unknown;
}

async function record(name: string, started: number, detail: Record<string, unknown>, error: unknown): Promise<void> {
  const message = error === null ? null : error instanceof Error ? error.message.split('\n').filter(Boolean).pop() ?? error.message : String(error);
  await writeMeta(`job:${name}`, { at: new Date().toISOString(), ms: Date.now() - started, error: message, ...detail }).catch(() => undefined);
}

/** The oldest and newest time a tier holds, read from its oldest and newest partition or chunk only. */
async function bounds(engine: Engine, tier: Tier): Promise<{ oldest: number | null; newest: number | null }> {
  const { table: name, timeColumn, period } = TIER_SPECS[tier];
  const column = Prisma.raw(timeColumn);
  const ranges: { from: number; to: number }[] = [];
  if (engine === 'postgres') {
    for (const partition of await listPartitions(tier)) {
      const start = partitionStart(tier, partition);
      if (start !== null) ranges.push({ from: start, to: periodEnd(period, start) });
    }
  } else {
    const chunks = await prisma.$queryRaw<{ range_start: Date; range_end: Date }[]>(Prisma.sql`
      SELECT range_start, range_end FROM timescaledb_information.chunks
      WHERE hypertable_schema = ${SCHEMA} AND hypertable_name = ${name}
    `);
    for (const chunk of chunks) ranges.push({ from: chunk.range_start.getTime(), to: chunk.range_end.getTime() });
  }
  ranges.sort((a, b) => a.from - b.from);
  const edge = async (order: 'min' | 'max'): Promise<number | null> => {
    const list = order === 'min' ? ranges : [...ranges].reverse();
    for (const range of list) {
      const [row] = await prisma.$queryRaw<{ value: Date | null }[]>(Prisma.sql`
        SELECT ${Prisma.raw(order)}(${column}) AS value FROM ${table(name)}
        WHERE ${column} >= ${iso(range.from)}::timestamptz AND ${column} < ${iso(range.to)}::timestamptz
      `);
      if (row?.value) return row.value.getTime();
    }
    return null;
  };
  return { oldest: await edge('min'), newest: await edge('max') };
}

async function rollMinutes(engine: Engine, from: number, to: number): Promise<number> {
  if (engine === 'postgres') await ensurePartitions('1m', from, to);
  return prisma.$executeRaw(Prisma.sql`
    WITH src AS (
      SELECT f.resource_id, date_bin('1 minute'::interval, f.at, ${ORIGIN}::timestamptz) AS bucket, e.key, (e.value)::float8 AS v
      FROM ${table('frames_raw')} f, jsonb_each(f.values) e
      WHERE f.at >= ${iso(from)}::timestamptz AND f.at < ${iso(to)}::timestamptz AND jsonb_typeof(e.value) = 'number'
    ), frames AS (
      SELECT resource_id, date_bin('1 minute'::interval, at, ${ORIGIN}::timestamptz) AS bucket, count(*)::int AS samples
      FROM ${table('frames_raw')}
      WHERE at >= ${iso(from)}::timestamptz AND at < ${iso(to)}::timestamptz
      GROUP BY 1, 2
    ), agg AS (
      SELECT resource_id, bucket, key, avg(v) AS avg, min(v) AS mn, max(v) AS mx
      FROM src GROUP BY resource_id, bucket, key
    )
    INSERT INTO ${table('frames_1m')} (resource_id, bucket, samples, values)
    SELECT a.resource_id, a.bucket, f.samples, jsonb_object_agg(a.key, jsonb_build_array(trim_scale(round(a.avg::numeric, 3)), a.mn, a.mx))
    FROM agg a JOIN frames f USING (resource_id, bucket)
    GROUP BY a.resource_id, a.bucket, f.samples
    ON CONFLICT (resource_id, bucket) DO UPDATE SET samples = EXCLUDED.samples, values = EXCLUDED.values
  `);
}

async function rollHours(engine: Engine, from: number, to: number): Promise<number> {
  if (engine === 'postgres') await ensurePartitions('1h', from, to);
  return prisma.$executeRaw(Prisma.sql`
    WITH src AS (
      SELECT m.resource_id, date_bin('1 hour'::interval, m.bucket, ${ORIGIN}::timestamptz) AS bucket, e.key,
             (e.value->>0)::float8 AS avg, (e.value->>1)::float8 AS mn, (e.value->>2)::float8 AS mx, m.samples
      FROM ${table('frames_1m')} m, jsonb_each(m.values) e
      WHERE m.bucket >= ${iso(from)}::timestamptz AND m.bucket < ${iso(to)}::timestamptz
    ), frames AS (
      SELECT resource_id, date_bin('1 hour'::interval, bucket, ${ORIGIN}::timestamptz) AS bucket, sum(samples)::int AS samples
      FROM ${table('frames_1m')}
      WHERE bucket >= ${iso(from)}::timestamptz AND bucket < ${iso(to)}::timestamptz
      GROUP BY 1, 2
    ), agg AS (
      SELECT resource_id, bucket, key, sum(avg * samples) / nullif(sum(samples), 0) AS avg, min(mn) AS mn, max(mx) AS mx
      FROM src GROUP BY resource_id, bucket, key
    )
    INSERT INTO ${table('frames_1h')} (resource_id, bucket, samples, values)
    SELECT a.resource_id, a.bucket, f.samples, jsonb_object_agg(a.key, jsonb_build_array(trim_scale(round(a.avg::numeric, 3)), a.mn, a.mx))
    FROM agg a JOIN frames f USING (resource_id, bucket)
    GROUP BY a.resource_id, a.bucket, f.samples
    ON CONFLICT (resource_id, bucket) DO UPDATE SET samples = EXCLUDED.samples, values = EXCLUDED.values
  `);
}

/**
 * Minute rollups from raw frames once a minute is safely past, hourly rollups from minutes
 * once an hour is complete. Watermarks make it resumable: a console that was down catches up
 * in bounded windows, the oldest first.
 */
export async function runRollups(now = Date.now(), budgetMs = ROLLUP_BUDGET_MS): Promise<{ minutes: number; hours: number }> {
  const started = Date.now();
  const done = { minutes: 0, hours: 0 };
  let failure: unknown = null;
  try {
    const info = await metricStore();
    if (info.engine === 'postgres') await premakePartitions(now);
    await importLegacyFrames();
    const marks = await watermarks();
    let minuteMark = marks['1m'];
    let oldestRaw: number | null | undefined;
    while (Date.now() - started < budgetMs) {
      if (minuteMark === null && oldestRaw === undefined) oldestRaw = (await bounds(info.engine, 'raw')).oldest;
      const window = rollupWindow({ granularitySec: 60, watermark: minuteMark, oldest: oldestRaw ?? null, newest: now - MINUTE_GRACE_MS, maxBuckets: 360 });
      if (!window) break;
      done.minutes += await rollMinutes(info.engine, window.from, window.to);
      minuteMark = window.to;
      await writeMeta('watermark:1m', { at: iso(minuteMark) });
    }
    let hourMark = marks['1h'];
    let oldestMinute: number | null | undefined;
    while (minuteMark !== null && Date.now() - started < budgetMs) {
      if (hourMark === null && oldestMinute === undefined) oldestMinute = (await bounds(info.engine, '1m')).oldest;
      const window = rollupWindow({ granularitySec: 3600, watermark: hourMark, oldest: oldestMinute ?? null, newest: minuteMark, maxBuckets: 168 });
      if (!window) break;
      done.hours += await rollHours(info.engine, window.from, window.to);
      hourMark = window.to;
      await writeMeta('watermark:1h', { at: iso(hourMark) });
    }
  } catch (error) {
    failure = error;
  }
  await record('rollup', started, done, failure);
  if (failure) throw failure;
  return done;
}

/**
 * Drops what is past each tier's retention. Natively partitioned tiers lose whole partitions,
 * so a tier keeps up to one extra period; TimescaleDB drops whole chunks the same way. A tier
 * is never cut past what the next tier has already rolled up from it.
 */
export async function enforceRetention(retention: Retention, now = Date.now()): Promise<{ dropped: number }> {
  const started = Date.now();
  let dropped = 0;
  let failure: unknown = null;
  try {
    const info = await metricStore();
    const marks = await watermarks();
    for (const tier of TIERS) {
      let cutoff = retentionCutoff(retention, tier, now);
      if (cutoff === null) continue;
      if (tier !== '1h') {
        const guard = tier === 'raw' ? marks['1m'] : marks['1h'];
        if (guard === null) continue;
        cutoff = Math.min(cutoff, guard);
      }
      if (info.engine === 'postgres') {
        for (const name of expiredPartitions(tier, await listPartitions(tier), cutoff)) {
          await dropPartition(tier, name);
          dropped += 1;
        }
      } else {
        const rows = await prisma.$queryRaw<{ chunk: string }[]>(Prisma.sql`
          SELECT drop_chunks(${`"${SCHEMA}"."${TIER_SPECS[tier].table}"`}::regclass, older_than => ${iso(cutoff)}::timestamptz)::text AS chunk
        `);
        dropped += rows.length;
      }
    }
    if (info.engine === 'postgres') await premakePartitions(now);
  } catch (error) {
    failure = error;
  }
  await record('retention', started, { dropped }, failure);
  if (failure) throw failure;
  return { dropped };
}

export interface TierStatus {
  tier: Tier;
  retentionDays: number;
  rows: number;
  bytes: number;
  parts: number;
  oldest: number | null;
  newest: number | null;
}

export interface StorageStatus {
  engine: Engine;
  requested: StoreInfo['requested'];
  notice: string | null;
  version: number;
  tiers: TierStatus[];
  watermarks: { '1m': number | null; '1h': number | null };
  jobs: { rollup: JobRecord | null; retention: JobRecord | null };
  legacy: { copied: number; finishedAt?: string } | null;
  error: string | null;
}

async function tierSize(engine: Engine, tier: Tier): Promise<{ rows: number; bytes: number; parts: number }> {
  const name = TIER_SPECS[tier].table;
  if (engine === 'timescaledb') {
    const [row] = await prisma.$queryRaw<{ bytes: bigint | null; parts: bigint; rows: number | null }[]>(Prisma.sql`
      SELECT hypertable_size(${`"${SCHEMA}"."${name}"`}::regclass) AS bytes,
             (SELECT count(*) FROM timescaledb_information.chunks WHERE hypertable_schema = ${SCHEMA} AND hypertable_name = ${name}) AS parts,
             (SELECT approximate_row_count(${`"${SCHEMA}"."${name}"`}::regclass))::float8 AS rows
    `);
    let rows = Number(row?.rows ?? 0);
    if (rows <= 0 && Number(row?.bytes ?? 0) > 0) {
      rows = await prisma
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '3s'");
          const [exact] = await tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM ${table(name)}`);
          return Number(exact?.n ?? 0);
        })
        .catch(() => rows);
    }
    return { rows, bytes: Number(row?.bytes ?? 0), parts: Number(row?.parts ?? 0) };
  }
  const parts = await prisma.$queryRaw<{ relname: string; reltuples: number; bytes: bigint }[]>(Prisma.sql`
    SELECT c.relname, c.reltuples::float8 AS reltuples, pg_total_relation_size(c.oid) AS bytes
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = ${SCHEMA} AND p.relname = ${name}
  `);
  let rows = 0;
  for (const part of parts) {
    if (part.reltuples >= 0) rows += part.reltuples;
    else {
      const [count] = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`SELECT count(*) AS n FROM ${table(part.relname)}`);
      rows += Number(count?.n ?? 0);
    }
  }
  return { rows: Math.round(rows), bytes: parts.reduce((sum, part) => sum + Number(part.bytes), 0), parts: parts.length };
}

/** What the store holds and how its jobs are doing, for the settings screen. */
export async function storageStatus(retention: Retention): Promise<StorageStatus> {
  try {
    const info = await metricStore();
    const tiers: TierStatus[] = [];
    for (const tier of TIERS) {
      const size = await tierSize(info.engine, tier);
      const edges = await bounds(info.engine, tier);
      tiers.push({ tier, retentionDays: retentionDays(retention, tier), ...size, ...edges });
    }
    const [marks, rollup, retentionJob, legacy] = await Promise.all([
      watermarks(),
      readMeta<JobRecord>('job:rollup'),
      readMeta<JobRecord>('job:retention'),
      readMeta<{ copied: number; finishedAt?: string }>('legacy_import'),
    ]);
    return { engine: info.engine, requested: info.requested, notice: info.notice, version: info.version, tiers, watermarks: marks, jobs: { rollup, retention: retentionJob }, legacy, error: null };
  } catch (error) {
    return {
      engine: 'postgres',
      requested: 'auto',
      notice: null,
      version: 0,
      tiers: [],
      watermarks: { '1m': null, '1h': null },
      jobs: { rollup: null, retention: null },
      legacy: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
