import { Prisma } from '@prisma/client';
import type { Tier } from '@/core/metrics/tiers';
import { PREMAKE_PERIODS, TIER_SPECS, TIERS, partitionName, partitionStart, periodEnd, periodStart, periodsCovering } from '@/core/metrics/tiers';
import { prisma } from '@/services/db/client';

/**
 * The metric store's own schema, beside the tables Prisma manages: three tiers of frames,
 * the dictionary of metric names they refer to by number, readable views over them, and a
 * meta table for its version, engine, rollup watermarks and job results. It is created and
 * versioned here at startup, so partitions made at runtime never look like drift to Prisma.
 */
export const SCHEMA = 'wizmoni_metrics';
const VERSION = 1;
const LOCK_KEY = 74_651_002;

export type Engine = 'postgres' | 'timescaledb';
export type EngineRequest = 'auto' | Engine;

export interface StoreInfo {
  engine: Engine;
  requested: EngineRequest;
  version: number;
  notice: string | null;
}

type Tx = Prisma.TransactionClient;

export function table(name: string): Prisma.Sql {
  return Prisma.raw(`"${SCHEMA}"."${name}"`);
}

export function iso(at: number): string {
  return new Date(at).toISOString();
}

export function requestedEngine(): EngineRequest {
  const value = (process.env.WIZMONI_METRICS_ENGINE ?? 'auto').trim().toLowerCase();
  return value === 'postgres' || value === 'timescaledb' ? value : 'auto';
}

export async function readMeta<T>(key: string, client: Tx | typeof prisma = prisma): Promise<T | null> {
  const rows = await client.$queryRaw<{ value: T }[]>(Prisma.sql`SELECT value FROM ${table('meta')} WHERE key = ${key}`);
  return rows[0]?.value ?? null;
}

export async function writeMeta(key: string, value: unknown, client: Tx | typeof prisma = prisma): Promise<void> {
  await client.$executeRaw(Prisma.sql`
    INSERT INTO ${table('meta')} (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
  `);
}

async function tryStatement(tx: Tx, statement: string): Promise<string | null> {
  await tx.$executeRawUnsafe('SAVEPOINT wizmoni_try');
  try {
    await tx.$executeRawUnsafe(statement);
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT wizmoni_try');
    return null;
  } catch (error) {
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT wizmoni_try');
    return error instanceof Error ? error.message.split('\n').filter(Boolean).pop() ?? error.message : String(error);
  }
}

async function chooseEngine(tx: Tx, requested: EngineRequest): Promise<{ engine: Engine; notice: string | null }> {
  if (requested === 'postgres') return { engine: 'postgres', notice: null };
  const [state] = await tx.$queryRaw<{ installed: boolean; available: boolean }[]>(Prisma.sql`
    SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb') AS installed,
           EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'timescaledb') AS available
  `);
  if (state.installed) return { engine: 'timescaledb', notice: null };
  if (!state.available) return { engine: 'postgres', notice: requested === 'timescaledb' ? 'timescaledb is not installed on this PostgreSQL server' : null };
  const failure = await tryStatement(tx, 'CREATE EXTENSION IF NOT EXISTS timescaledb');
  if (failure === null) return { engine: 'timescaledb', notice: null };
  return { engine: 'postgres', notice: `timescaledb could not be enabled: ${failure}` };
}

function columns(tier: Tier): string {
  return tier === 'raw'
    ? 'resource_id text NOT NULL, at timestamptz NOT NULL, values jsonb NOT NULL, PRIMARY KEY (resource_id, at)'
    : 'resource_id text NOT NULL, bucket timestamptz NOT NULL, samples integer NOT NULL, values jsonb NOT NULL, PRIMARY KEY (resource_id, bucket)';
}

async function createTables(tx: Tx, engine: Engine): Promise<void> {
  for (const tier of TIERS) {
    const spec = TIER_SPECS[tier];
    const name = `"${SCHEMA}"."${spec.table}"`;
    if (engine === 'postgres') {
      await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${name} (${columns(tier)}) PARTITION BY RANGE (${spec.timeColumn})`);
    } else {
      await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS ${name} (${columns(tier)})`);
      await tx.$executeRawUnsafe(
        `SELECT create_hypertable('${name}', '${spec.timeColumn}', chunk_time_interval => INTERVAL '${spec.chunkDays} days', if_not_exists => TRUE)`,
      );
      await tx.$executeRawUnsafe(
        `ALTER TABLE ${name} SET (timescaledb.compress, timescaledb.compress_segmentby = 'resource_id', timescaledb.compress_orderby = '${spec.timeColumn} DESC')`,
      );
      await tx.$executeRawUnsafe(`SELECT add_compression_policy('${name}', INTERVAL '${spec.compressAfterDays} days', if_not_exists => TRUE)`);
    }
    await tryStatement(tx, `ALTER TABLE ${name} ALTER COLUMN values SET COMPRESSION lz4`);
  }
}

/** The parts every version has, made idempotently on every start: the key dictionary and the named views. */
async function ensureShared(tx: Tx): Promise<void> {
  await tx.$executeRawUnsafe(
    `CREATE TABLE IF NOT EXISTS "${SCHEMA}"."metric_keys" (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE)`,
  );
  for (const tier of TIERS) {
    const { table: name, timeColumn } = TIER_SPECS[tier];
    const extra = tier === 'raw' ? '' : 'f.samples, ';
    await tx.$executeRawUnsafe(
      `CREATE OR REPLACE VIEW "${SCHEMA}"."${name}_named" AS
       SELECT f.resource_id, f.${timeColumn}, ${extra}COALESCE((SELECT jsonb_object_agg(k.name, e.value) FROM jsonb_each(f.values) e JOIN "${SCHEMA}"."metric_keys" k ON k.id::text = e.key), '{}'::jsonb) AS values
       FROM "${SCHEMA}"."${name}" f`,
    );
  }
}

async function bootstrap(): Promise<StoreInfo> {
  const requested = requestedEngine();
  const info = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
      await tx.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
      await tx.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "${SCHEMA}"."meta" (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
      );
      const version = await readMeta<number>('schema_version', tx);
      const stored = await readMeta<{ engine: Engine; notice: string | null }>('engine', tx);
      if (version !== null && stored) {
        await ensureShared(tx);
        const notice = requested !== 'auto' && requested !== stored.engine ? `requested ${requested}, but the store was created on ${stored.engine}` : stored.notice;
        return { engine: stored.engine, requested, version, notice };
      }
      const chosen = await chooseEngine(tx, requested);
      await createTables(tx, chosen.engine);
      await ensureShared(tx);
      await writeMeta('engine', { engine: chosen.engine, notice: chosen.notice }, tx);
      await writeMeta('schema_version', VERSION, tx);
      return { engine: chosen.engine, requested, version: VERSION, notice: chosen.notice };
    },
    { timeout: 120_000, maxWait: 30_000 },
  );
  if (info.engine === 'postgres') await premakePartitions();
  return info;
}

interface StoreState {
  ready: Promise<StoreInfo> | null;
  known: Set<string>;
}

const store = globalThis as typeof globalThis & { __wizmoniMetricStore?: StoreState };

function state(): StoreState {
  store.__wizmoniMetricStore ??= { ready: null, known: new Set() };
  return store.__wizmoniMetricStore;
}

/** The store, created and upgraded once per process; a failed attempt is retried on the next call. */
export function metricStore(): Promise<StoreInfo> {
  const current = state();
  if (!current.ready) {
    current.ready = bootstrap().catch((error) => {
      current.ready = null;
      throw error;
    });
  }
  return current.ready;
}

export async function listPartitions(tier: Tier): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>(Prisma.sql`
    SELECT c.relname AS name
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = ${SCHEMA} AND p.relname = ${TIER_SPECS[tier].table}
    ORDER BY c.relname
  `);
  return rows.map((row) => row.name);
}

/** Makes the partitions that hold [from, to] for a natively partitioned store. */
export async function ensurePartitions(tier: Tier, from: number, to: number): Promise<number> {
  const current = state();
  const { period, table: parent } = TIER_SPECS[tier];
  let made = 0;
  for (const start of periodsCovering(period, from, to)) {
    const name = partitionName(tier, start);
    if (current.known.has(name)) continue;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '10s'");
      await tx.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "${SCHEMA}"."${name}" PARTITION OF "${SCHEMA}"."${parent}" FOR VALUES FROM ('${iso(start)}') TO ('${iso(periodEnd(period, start))}')`,
      );
    });
    current.known.add(name);
    made += 1;
  }
  return made;
}

/** Today's partitions and a few ahead, so collections and rollups never wait for DDL. */
export async function premakePartitions(now = Date.now()): Promise<number> {
  let made = 0;
  for (const tier of TIERS) {
    const { period } = TIER_SPECS[tier];
    let end = periodStart(period, now);
    for (let step = 0; step < PREMAKE_PERIODS[tier]; step += 1) end = periodEnd(period, end);
    made += await ensurePartitions(tier, now, end);
  }
  return made;
}

export async function dropPartition(tier: Tier, name: string): Promise<void> {
  if (partitionStart(tier, name) === null) return;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '10s'");
    await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS "${SCHEMA}"."${name}"`);
  });
  state().known.delete(name);
}

export function isMissingPartition(error: unknown): boolean {
  return error instanceof Error && /no partition of relation/i.test(error.message);
}

/**
 * Frames from before this store (the `MetricFrame` table a migration moved here) are copied
 * into the raw tier a batch at a time, then the old table is dropped. Safe to run again.
 */
export async function importLegacyFrames(maxBatches = 50, batch = 20_000): Promise<{ copied: number; done: boolean } | null> {
  const [exists] = await prisma.$queryRaw<{ present: boolean }[]>(Prisma.sql`SELECT to_regclass(${`"${SCHEMA}"."legacy_frames"`}) IS NOT NULL AS present`);
  if (!exists?.present) return null;
  const info = await metricStore();
  const [bounds] = await prisma.$queryRaw<{ low: bigint | null; high: bigint | null; oldest: Date | null; newest: Date | null }[]>(Prisma.sql`
    SELECT min(id) AS low, max(id) AS high, min("at" AT TIME ZONE 'UTC') AS oldest, max("at" AT TIME ZONE 'UTC') AS newest
    FROM ${table('legacy_frames')}
  `);
  const progress = (await readMeta<{ after: string; copied: number }>('legacy_import')) ?? { after: '0', copied: 0 };
  if (bounds.high !== null && bounds.oldest && bounds.newest) {
    if (info.engine === 'postgres') await ensurePartitions('raw', bounds.oldest.getTime(), bounds.newest.getTime());
    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO ${table('metric_keys')} (name)
      SELECT DISTINCT jsonb_object_keys("values") FROM ${table('legacy_frames')} WHERE id > ${BigInt(progress.after)}
      ON CONFLICT (name) DO NOTHING
    `);
    let after = BigInt(progress.after);
    if (after < (bounds.low ?? 0n) - 1n) after = (bounds.low ?? 1n) - 1n;
    for (let round = 0; round < maxBatches && after < bounds.high; round += 1) {
      const until = after + BigInt(batch);
      const copied = await prisma.$executeRaw(Prisma.sql`
        INSERT INTO ${table('frames_raw')} (resource_id, at, values)
        SELECT l."resourceId", l."at" AT TIME ZONE 'UTC',
               COALESCE((SELECT jsonb_object_agg(k.id::text, e.value) FROM jsonb_each(l."values") e JOIN ${table('metric_keys')} k ON k.name = e.key), '{}'::jsonb)
        FROM ${table('legacy_frames')} l
        WHERE l.id > ${after} AND l.id <= ${until}
        ON CONFLICT DO NOTHING
      `);
      after = until;
      progress.after = after.toString();
      progress.copied += copied;
      await writeMeta('legacy_import', progress);
    }
    if (after < bounds.high) return { copied: progress.copied, done: false };
  }
  await prisma.$executeRawUnsafe(`DROP TABLE IF EXISTS "${SCHEMA}"."legacy_frames"`);
  await writeMeta('legacy_import', { ...progress, finishedAt: new Date().toISOString() });
  return { copied: progress.copied, done: true };
}
