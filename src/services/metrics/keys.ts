import { Prisma } from '@prisma/client';
import type { Frame } from '@/core/metrics/flatten';
import { prisma } from '@/services/db/client';
import { table } from './schema';

/**
 * Metric names are long and repeat in every row, so frames store a short number for each
 * name instead, and this dictionary turns them back. Names get a number the first time they
 * are written; both directions are cached for the life of the process.
 */
interface KeyCache {
  byName: Map<string, string>;
  byId: Map<string, string>;
}

const store = globalThis as typeof globalThis & { __wizmoniMetricKeys?: KeyCache };

function cache(): KeyCache {
  store.__wizmoniMetricKeys ??= { byName: new Map(), byId: new Map() };
  return store.__wizmoniMetricKeys;
}

function remember(rows: { id: number; name: string }[]): void {
  const current = cache();
  for (const row of rows) {
    current.byName.set(row.name, String(row.id));
    current.byId.set(String(row.id), row.name);
  }
}

async function lookup(names: string[]): Promise<void> {
  if (!names.length) return;
  remember(await prisma.$queryRaw<{ id: number; name: string }[]>(Prisma.sql`SELECT id, name FROM ${table('metric_keys')} WHERE name = ANY(${names}::text[])`));
}

/** The numbers for these names; with `create`, names never seen before get one. */
export async function keyIds(names: string[], create: boolean): Promise<Map<string, string>> {
  const current = cache();
  let missing = names.filter((name) => !current.byName.has(name));
  if (missing.length) await lookup(missing);
  missing = names.filter((name) => !current.byName.has(name));
  if (missing.length && create) {
    await prisma.$executeRaw(Prisma.sql`INSERT INTO ${table('metric_keys')} (name) SELECT unnest(${missing}::text[]) ON CONFLICT (name) DO NOTHING`);
    await lookup(missing);
  }
  return new Map(names.filter((name) => current.byName.has(name)).map((name) => [name, current.byName.get(name) as string]));
}

/** The names behind stored numbers; numbers this process has not seen are read once. */
export async function keyNames(ids: string[]): Promise<Map<string, string>> {
  const current = cache();
  const missing = ids.filter((id) => !current.byId.has(id) && /^\d+$/.test(id));
  if (missing.length) {
    remember(await prisma.$queryRaw<{ id: number; name: string }[]>(Prisma.sql`SELECT id, name FROM ${table('metric_keys')} WHERE id = ANY(${missing.map(Number)}::int[])`));
  }
  return new Map(ids.filter((id) => current.byId.has(id)).map((id) => [id, current.byId.get(id) as string]));
}

export async function encodeFrame(frame: Frame): Promise<Record<string, number>> {
  const ids = await keyIds(Object.keys(frame), true);
  const out: Record<string, number> = {};
  for (const [name, value] of Object.entries(frame)) {
    const id = ids.get(name);
    if (id) out[id] = value;
  }
  return out;
}

export async function decodeFrame(stored: Record<string, number>): Promise<Frame> {
  const names = await keyNames(Object.keys(stored));
  const out: Frame = {};
  for (const [id, value] of Object.entries(stored)) {
    const name = names.get(id);
    if (name) out[name] = value;
  }
  return out;
}

export function forgetKeyCache(): void {
  store.__wizmoniMetricKeys = { byName: new Map(), byId: new Map() };
}
