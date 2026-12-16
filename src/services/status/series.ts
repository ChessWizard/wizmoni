import { Prisma } from '@prisma/client';
import type { Tier, Watermarks } from '@/core/metrics/tiers';
import { TIER_SPECS, planWindow } from '@/core/metrics/tiers';
import type { HourPoint } from '@/core/status/signals';
import { prisma } from '@/services/db/client';
import { keyIds } from '@/services/metrics/keys';
import { iso, metricStore, table } from '@/services/metrics/schema';
import { watermarks } from '@/services/metrics/store';

const ORIGIN = '2000-01-01T00:00:00Z';

function hourSql(tier: Tier, seriesId: string, from: number, to: number): Prisma.Sql {
  if (tier === 'raw') {
    return Prisma.sql`
      SELECT date_bin('1 hour'::interval, r.at, ${ORIGIN}::timestamptz) AS t, k.key, (r.values->>k.key)::float8 AS v, 1::float8 AS w
      FROM ${table('frames_raw')} r CROSS JOIN keys k
      WHERE r.resource_id = ${seriesId} AND r.at >= ${iso(from)}::timestamptz AND r.at < ${iso(to)}::timestamptz AND jsonb_typeof(r.values->k.key) = 'number'
      UNION ALL
      SELECT date_bin('1 hour'::interval, r.at, ${ORIGIN}::timestamptz) AS t, ''::text AS key, 0::float8 AS v, 1::float8 AS w
      FROM ${table('frames_raw')} r
      WHERE r.resource_id = ${seriesId} AND r.at >= ${iso(from)}::timestamptz AND r.at < ${iso(to)}::timestamptz
    `;
  }
  const rollup = table(TIER_SPECS[tier].table);
  return Prisma.sql`
    SELECT date_bin('1 hour'::interval, s.bucket, ${ORIGIN}::timestamptz) AS t, k.key, (s.values->k.key->>0)::float8 * s.samples AS v, s.samples::float8 AS w
    FROM ${rollup} s CROSS JOIN keys k
    WHERE s.resource_id = ${seriesId} AND s.bucket >= ${iso(from)}::timestamptz AND s.bucket < ${iso(to)}::timestamptz AND jsonb_typeof(s.values->k.key->0) = 'number'
    UNION ALL
    SELECT date_bin('1 hour'::interval, s.bucket, ${ORIGIN}::timestamptz) AS t, ''::text AS key, 0::float8 AS v, s.samples::float8 AS w
    FROM ${rollup} s
    WHERE s.resource_id = ${seriesId} AND s.bucket >= ${iso(from)}::timestamptz AND s.bucket < ${iso(to)}::timestamptz
  `;
}

export async function hourlyWeights(seriesId: string, keys: string[], window: { from: number; to: number }, marks?: Watermarks): Promise<HourPoint[]> {
  if (!keys.length || window.to <= window.from) return [];
  await metricStore();
  const segments = planWindow(window.from, window.to, '1h', marks ?? (await watermarks()));
  const ids = await keyIds(keys, false);
  if (!segments.length || !ids.size) return [];
  const names = new Map([...ids].map(([name, id]) => [id, name]));
  const parts = segments.map((segment) => hourSql(segment.tier, seriesId, segment.from, segment.tier === 'raw' ? segment.to + 1000 : segment.to));
  const rows = await prisma.$queryRaw<{ t: Date; key: string; v: number | null; w: number }[]>(Prisma.sql`
    WITH keys AS (SELECT unnest(${[...ids.values()]}::text[]) AS key),
    src AS (${Prisma.join(parts, ' UNION ALL ')})
    SELECT t, key, sum(v) AS v, sum(w) AS w
    FROM src
    GROUP BY t, key
    ORDER BY t
  `);
  const hours = new Map<number, HourPoint>();
  for (const row of rows) {
    const at = new Date(row.t).getTime();
    const hour = hours.get(at) ?? { at, samples: 0, values: {} };
    hours.set(at, hour);
    const weight = Number(row.w);
    if (row.key === '') {
      hour.samples = weight;
      continue;
    }
    const name = names.get(row.key);
    if (name && weight > 0 && row.v !== null) hour.values[name] = { avg: Number(row.v) / weight, weight };
  }
  return [...hours.values()].sort((a, b) => a.at - b.at);
}
