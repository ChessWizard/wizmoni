import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as MaintenanceModule from '@/services/metrics/maintenance';
import type * as StoreModule from '@/services/metrics/store';

/**
 * The metric store against a real PostgreSQL. It runs only when WIZMONI_TEST_DATABASE_URL
 * names a database it may wipe: the `wizmoni_metrics` schema there is dropped first.
 * WIZMONI_TEST_METRICS_ENGINE=timescaledb runs it on a server with TimescaleDB.
 */
const url = process.env.WIZMONI_TEST_DATABASE_URL;
const engine = process.env.WIZMONI_TEST_METRICS_ENGINE === 'timescaledb' ? 'timescaledb' : 'postgres';

const T0 = Date.parse('2026-12-08T00:00:00Z');
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

type Prisma = typeof Client;
type Store = typeof StoreModule;
type Maintenance = typeof MaintenanceModule;

describe.skipIf(!url)('metric store on PostgreSQL', () => {
  let prisma: Prisma;
  let store: Store;
  let maintenance: Maintenance;

  const count = async (table: string, resource: string) => {
    const [row] = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM wizmoni_metrics.${table} WHERE resource_id = $1`, resource);
    return Number(row.n);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.WIZMONI_METRICS_ENGINE = engine;
    ({ prisma } = await import('@/services/db/client'));
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS wizmoni_metrics CASCADE');
    await prisma.$executeRawUnsafe('CREATE SCHEMA wizmoni_metrics');
    await prisma.$executeRawUnsafe(
      'CREATE TABLE wizmoni_metrics.legacy_frames (id BIGSERIAL PRIMARY KEY, "resourceId" TEXT NOT NULL, "at" TIMESTAMP(3) NOT NULL, "values" JSONB NOT NULL)',
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO wizmoni_metrics.legacy_frames ("resourceId", "at", "values") VALUES
        ('legacy', '2026-11-20 10:00:00', '{"a": 1}'), ('legacy', '2026-11-20 10:00:10', '{"a": 2}'), ('legacy', '2026-11-20 10:00:20', '{"a": 3}')`,
    );
    store = await import('@/services/metrics/store');
    maintenance = await import('@/services/metrics/maintenance');
  }, 60_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.$executeRawUnsafe('DROP SCHEMA IF EXISTS wizmoni_metrics CASCADE');
    await prisma.$disconnect();
  });

  it('creates the store and moves frames from before it into the raw tier', async () => {
    const { importLegacyFrames, metricStore } = await import('@/services/metrics/schema');
    expect((await metricStore()).engine).toBe(engine);
    expect(await importLegacyFrames()).toEqual({ copied: 3, done: true });
    const frames = await store.recentFrames('legacy', 10, Date.parse('2026-11-20T10:05:00Z'));
    expect(frames).toEqual([
      { at: Date.parse('2026-11-20T10:00:00Z'), values: { a: 1 } },
      { at: Date.parse('2026-11-20T10:00:10Z'), values: { a: 2 } },
      { at: Date.parse('2026-11-20T10:00:20Z'), values: { a: 3 } },
    ]);
    const [left] = await prisma.$queryRawUnsafe<{ present: boolean }[]>("SELECT to_regclass('wizmoni_metrics.legacy_frames') IS NOT NULL AS present");
    expect(left.present).toBe(false);
  });

  it('writes frames into partitions it makes on demand', async () => {
    for (let index = 0; index < 6; index += 1) await store.writeFrame('r1', T0 + index * 10_000, { a: 0, b: 10, c: 1 });
    const ids = Object.fromEntries(
      (await prisma.$queryRawUnsafe<{ id: string; name: string }[]>('SELECT id::text AS id, name FROM wizmoni_metrics.metric_keys')).map((row) => [row.name, row.id]),
    );
    expect(Object.keys(ids).sort()).toEqual(['a', 'b', 'c']);
    await prisma.$executeRawUnsafe(
      `INSERT INTO wizmoni_metrics.frames_raw (resource_id, at, values)
       SELECT 'r1', t, jsonb_build_object($2::text, floor(extract(epoch FROM t - $1::timestamptz) / 60), $3::text, 10) || CASE WHEN t < $1::timestamptz + interval '1 hour' THEN jsonb_build_object($4::text, 1) ELSE '{}'::jsonb END
       FROM generate_series($1::timestamptz + interval '60 seconds', $1::timestamptz + interval '3 hours' - interval '10 seconds', interval '10 seconds') t`,
      new Date(T0).toISOString(),
      ids.a,
      ids.b,
      ids.c,
    );
    const [stored] = await prisma.$queryRawUnsafe<{ values: Record<string, number> }[]>("SELECT values FROM wizmoni_metrics.frames_raw WHERE resource_id = 'r1' ORDER BY at LIMIT 1");
    expect(Object.keys(stored.values).sort()).toEqual([ids.a, ids.b, ids.c].sort());
    await store.writeFrame('r2', T0, { a: 100 });
    expect(await count('frames_raw', 'r1')).toBe(1080);
    expect(await store.latestKeys('r1', T0 + 3 * HOUR)).toEqual(['a', 'b']);
    expect((await store.recentFrames('r1', 2, T0 + 3 * HOUR)).map((frame) => frame.values.a)).toEqual([179, 179]);
  });

  it('rolls minutes and hours up with exact averages, minimums and maximums', async () => {
    await maintenance.runRollups(T0 + HOUR + 30 * MIN, 60_000);
    const marks = await store.watermarks();
    expect(marks).toEqual({ '1m': T0 + HOUR + 28 * MIN, '1h': T0 + HOUR });
    const seam = await store.series('r1', ['a'], '24h', T0 + 3 * HOUR);
    expect(seam.tiers).toEqual(['1m', 'raw']);
    expect(seam.series.a[8]).toEqual({ at: T0 + 80 * MIN, avg: 84.5, min: 80, max: 89 });
    await maintenance.runRollups(T0 + 3 * HOUR + 10 * MIN, 60_000);
    expect(await store.watermarks()).toEqual({ '1m': T0 + 3 * HOUR + 8 * MIN, '1h': T0 + 3 * HOUR });
    expect(await count('frames_1m', 'r1')).toBe(180);
    expect(await count('frames_1h', 'r1')).toBe(3);
    const [minute] = await prisma.$queryRawUnsafe<{ samples: number; values: Record<string, number[]> }[]>(
      "SELECT samples, values FROM wizmoni_metrics.frames_1m_named WHERE resource_id = 'r1' AND bucket = $1::timestamptz",
      new Date(T0 + 5 * MIN).toISOString(),
    );
    expect(minute).toEqual({ samples: 6, values: { a: [5, 5, 5], b: [10, 10, 10], c: [1, 1, 1] } });
    const hours = await prisma.$queryRawUnsafe<{ samples: number; values: Record<string, number[]> }[]>(
      "SELECT samples, values FROM wizmoni_metrics.frames_1h_named WHERE resource_id = 'r1' ORDER BY bucket",
    );
    expect(hours.map((hour) => hour.samples)).toEqual([360, 360, 360]);
    expect(hours.map((hour) => hour.values.a)).toEqual([
      [29.5, 0, 59],
      [89.5, 60, 119],
      [149.5, 120, 179],
    ]);
    expect(hours[0].values.c).toEqual([1, 1, 1]);
    expect(hours[1].values.c).toBeUndefined();
  });

  it('runs again without changing what is already rolled up', async () => {
    await maintenance.runRollups(T0 + 3 * HOUR + 10 * MIN, 60_000);
    expect(await count('frames_1m', 'r1')).toBe(180);
    expect(await count('frames_1h', 'r1')).toBe(3);
  });

  it('answers each range from the right tier, exact across the seams', async () => {
    const now = T0 + 3 * HOUR + 10 * MIN;
    const day = await store.series('r1', ['a', 'missing'], '24h', now);
    expect(day.tiers).toEqual(['1m', 'raw']);
    expect(day.bucketSec).toBe(600);
    expect(day.series.missing).toEqual([]);
    expect(day.series.a).toHaveLength(18);
    expect(day.series.a[0]).toEqual({ at: T0, avg: 4.5, min: 0, max: 9 });
    expect(day.series.a[8]).toEqual({ at: T0 + 80 * MIN, avg: 84.5, min: 80, max: 89 });
    const week = await store.series('r1', ['a', 'b'], '7d', now);
    expect(week.tiers).toEqual(['1h', '1m', 'raw']);
    expect(week.series.a.map((point) => point.avg)).toEqual([29.5, 89.5, 149.5]);
    expect(week.series.b.map((point) => point.avg)).toEqual([10, 10, 10]);
    const hour = await store.series('r1', ['a'], '1h', T0 + HOUR);
    expect(hour.tiers).toEqual(['raw']);
    expect(hour.series.a[0]).toEqual({ at: T0, avg: 0, min: 0, max: 0 });
    expect(hour.series.a[2]).toEqual({ at: T0 + MIN, avg: 1, min: 1, max: 1 });
  });

  it.runIf(engine === 'timescaledb')('keeps reading, rolling up and deleting on compressed chunks', async () => {
    for (const name of ['frames_raw', 'frames_1m', 'frames_1h']) {
      await prisma.$executeRawUnsafe(`SELECT compress_chunk(c, if_not_compressed => true) FROM show_chunks('wizmoni_metrics.${name}') c`);
    }
    const [stats] = await prisma.$queryRawUnsafe<{ before: bigint; after: bigint }[]>(
      "SELECT sum(before_compression_total_bytes) AS before, sum(after_compression_total_bytes) AS after FROM hypertable_compression_stats('wizmoni_metrics.frames_raw')",
    );
    expect(Number(stats.after)).toBeLessThan(Number(stats.before));
    const week = await store.series('r1', ['a'], '7d', T0 + 3 * HOUR + 10 * MIN);
    expect(week.series.a.map((point) => point.avg)).toEqual([29.5, 89.5, 149.5]);
    await prisma.$executeRawUnsafe("DELETE FROM wizmoni_metrics.meta WHERE key IN ('watermark:1m', 'watermark:1h')");
    await maintenance.runRollups(T0 + 3 * HOUR + 10 * MIN, 120_000);
    expect(await count('frames_1m', 'r1')).toBe(180);
    expect(await count('frames_1h', 'r1')).toBe(3);
    await store.writeFrame('r3', T0, { a: 1 });
    await store.deleteResourceMetrics(['r3']);
    expect(await count('frames_raw', 'r3')).toBe(0);
  });

  it('drops whole partitions past retention, never ahead of the rollups', async () => {
    const before = await count('frames_raw', 'r1');
    await maintenance.enforceRetention({ rawDays: 1, minuteDays: 30, hourDays: 0 }, T0 + 5 * DAY);
    expect(await count('frames_raw', 'r1')).toBe(before);
    await maintenance.runRollups(T0 + 5 * DAY, 120_000);
    const { dropped } = await maintenance.enforceRetention({ rawDays: 1, minuteDays: 30, hourDays: 0 }, T0 + 5 * DAY);
    expect(dropped).toBeGreaterThan(0);
    expect(await count('frames_raw', 'r1')).toBe(0);
    expect(await count('frames_raw', 'legacy')).toBe(0);
    expect(await count('frames_1m', 'r1')).toBe(180);
    expect(await count('frames_1h', 'r1')).toBe(3);
    const week = await store.series('r1', ['a'], '7d', T0 + 5 * DAY);
    expect(week.series.a.map((point) => point.avg)).toEqual([29.5, 89.5, 149.5]);
  });

  it('reports what each tier holds', async () => {
    const status = await maintenance.storageStatus({ rawDays: 1, minuteDays: 30, hourDays: 0 });
    expect(status.error).toBeNull();
    expect(status.engine).toBe(engine);
    expect(status.tiers.map((tier) => tier.tier)).toEqual(['raw', '1m', '1h']);
    const hourly = status.tiers[2];
    expect(hourly.rows).toBeGreaterThanOrEqual(3);
    expect(hourly.oldest).toBe(Date.parse('2026-11-20T10:00:00Z'));
    expect(hourly.retentionDays).toBe(0);
    expect(status.jobs.rollup?.error).toBeNull();
    expect(status.legacy?.copied).toBe(3);
  });

  it('forgets a deleted resource in every tier', async () => {
    await store.deleteResourceMetrics(['r1']);
    expect(await count('frames_1m', 'r1')).toBe(0);
    expect(await count('frames_1h', 'r1')).toBe(0);
    expect(await count('frames_1h', 'r2')).toBeGreaterThan(0);
  });
});
