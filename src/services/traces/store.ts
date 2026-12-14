import { Prisma } from '@prisma/client';
import type { SpanRecord } from '@/core/traces/otlp';
import { prisma } from '@/services/db/client';
import { SCHEMA } from '@/services/metrics/schema';

const LOCK_KEY = 74_651_009;
const DAY_MS = 86_400_000;
const PREFIX = 'spans_';
const table = Prisma.raw(`"${SCHEMA}"."spans"`);

interface StoreState {
  ready: Promise<void> | null;
  known: Set<string>;
}

const holder = globalThis as typeof globalThis & { __wizmoniSpanStore?: StoreState };

function state(): StoreState {
  holder.__wizmoniSpanStore ??= { ready: null, known: new Set() };
  return holder.__wizmoniSpanStore;
}

function dayStart(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

function partitionName(day: number): string {
  return `${PREFIX}${new Date(day).toISOString().slice(0, 10).replace(/-/g, '')}`;
}

export function partitionDay(name: string): number | null {
  const match = /^spans_(\d{4})(\d{2})(\d{2})$/.exec(name);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

async function bootstrap(): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
      await tx.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${SCHEMA}"`);
      await tx.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "${SCHEMA}"."spans" (
        project_id text NOT NULL,
        trace_id text NOT NULL,
        span_id text NOT NULL,
        parent_id text,
        service text NOT NULL,
        name text NOT NULL,
        kind smallint NOT NULL,
        started_at timestamptz NOT NULL,
        start_us bigint NOT NULL,
        duration_us bigint NOT NULL,
        status smallint NOT NULL,
        status_message text NOT NULL DEFAULT '',
        attributes jsonb NOT NULL DEFAULT '{}',
        resource jsonb NOT NULL DEFAULT '{}',
        events jsonb NOT NULL DEFAULT '[]',
        scope text NOT NULL DEFAULT '',
        UNIQUE (project_id, trace_id, span_id, started_at)
      ) PARTITION BY RANGE (started_at)`);
      await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS spans_trace_idx ON "${SCHEMA}"."spans" (project_id, trace_id)`);
      await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS spans_service_idx ON "${SCHEMA}"."spans" (project_id, service, started_at DESC)`);
      await tx.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS spans_time_idx ON "${SCHEMA}"."spans" (project_id, started_at DESC)`);
    },
    { timeout: 60_000, maxWait: 30_000 },
  );
  await ensureSpanPartitions(Date.now() - DAY_MS, Date.now() + 2 * DAY_MS);
}

export function spanStore(): Promise<void> {
  const current = state();
  if (!current.ready) {
    current.ready = bootstrap().catch((error) => {
      current.ready = null;
      throw error;
    });
  }
  return current.ready;
}

export async function ensureSpanPartitions(from: number, to: number): Promise<void> {
  const current = state();
  for (let day = dayStart(from); day <= dayStart(to); day += DAY_MS) {
    const name = partitionName(day);
    if (current.known.has(name)) continue;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '10s'");
      await tx.$executeRawUnsafe(
        `CREATE TABLE IF NOT EXISTS "${SCHEMA}"."${name}" PARTITION OF "${SCHEMA}"."spans" FOR VALUES FROM ('${new Date(day).toISOString()}') TO ('${new Date(day + DAY_MS).toISOString()}')`,
      );
    });
    current.known.add(name);
  }
}

function isMissingPartition(error: unknown): boolean {
  return error instanceof Error && /no partition of relation/i.test(error.message);
}

function insertSql(projectId: string, spans: SpanRecord[]): Prisma.Sql {
  const rows = spans.map(
    (span) => Prisma.sql`(${projectId}, ${span.traceId}, ${span.spanId}, ${span.parentId}, ${span.service}, ${span.name.slice(0, 500)}, ${span.kind}, to_timestamp(${span.startUs}::float8 / 1000000), ${span.startUs}, ${span.durationUs}, ${span.status}, ${span.statusMessage.slice(0, 2000)}, ${JSON.stringify(span.attributes)}::jsonb, ${JSON.stringify(span.resource)}::jsonb, ${JSON.stringify(span.events)}::jsonb, ${span.scope.slice(0, 300)})`,
  );
  return Prisma.sql`
    INSERT INTO ${table} (project_id, trace_id, span_id, parent_id, service, name, kind, started_at, start_us, duration_us, status, status_message, attributes, resource, events, scope)
    VALUES ${Prisma.join(rows)}
    ON CONFLICT DO NOTHING
  `;
}

export async function insertSpans(projectId: string, spans: SpanRecord[]): Promise<number> {
  if (!spans.length) return 0;
  await spanStore();
  let stored = 0;
  for (let index = 0; index < spans.length; index += 400) {
    const batch = spans.slice(index, index + 400);
    try {
      stored += await prisma.$executeRaw(insertSql(projectId, batch));
    } catch (error) {
      if (!isMissingPartition(error)) throw error;
      for (const day of new Set(batch.map((span) => dayStart(span.startUs / 1000)))) await ensureSpanPartitions(day, day);
      stored += await prisma.$executeRaw(insertSql(projectId, batch));
    }
  }
  return stored;
}

export async function spanPartitions(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ name: string }[]>(Prisma.sql`
    SELECT c.relname AS name FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class p ON p.oid = i.inhparent
    JOIN pg_namespace n ON n.oid = p.relnamespace
    WHERE n.nspname = ${SCHEMA} AND p.relname = 'spans'
    ORDER BY c.relname
  `);
  return rows.map((row) => row.name);
}

export async function enforceSpanRetention(retentionByProject: Map<string, number>, defaultDays: number, now = Date.now()): Promise<{ dropped: number; deleted: number }> {
  await spanStore();
  const longest = Math.max(defaultDays, ...retentionByProject.values());
  const cutoff = dayStart(now - longest * DAY_MS);
  let dropped = 0;
  for (const name of await spanPartitions()) {
    const day = partitionDay(name);
    if (day === null || day >= cutoff) continue;
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '10s'");
      await tx.$executeRawUnsafe(`DROP TABLE IF EXISTS "${SCHEMA}"."${name}"`);
    });
    state().known.delete(name);
    dropped += 1;
  }
  let deleted = 0;
  for (const [projectId, days] of retentionByProject) {
    if (days >= longest) continue;
    deleted += await prisma.$executeRaw(Prisma.sql`DELETE FROM ${table} WHERE project_id = ${projectId} AND started_at < ${new Date(now - days * DAY_MS)}`);
  }
  await ensureSpanPartitions(now, now + 2 * DAY_MS);
  return { dropped, deleted };
}

export async function deleteProjectSpans(projectId: string): Promise<void> {
  await spanStore();
  await prisma.$executeRaw(Prisma.sql`DELETE FROM ${table} WHERE project_id = ${projectId}`);
}

export const spansTable = table;
