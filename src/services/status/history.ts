import { Prisma } from '@prisma/client';
import type { DayUnits } from '@/core/status/signals';
import { closedSloDays, dayKey, mergeSloDays } from '@/core/status/signals';
import { DAY_MS, componentSources, dayStart, readComponents } from '@/core/status/model';
import { prisma } from '@/services/db/client';

const PERSIST_EVERY_MS = 30 * 60_000;
const KEEP_DAYS = 400;

const store = globalThis as typeof globalThis & { __wizmoniStatusRollup?: Map<string, number> };
const persistedAt: Map<string, number> = store.__wizmoniStatusRollup ?? new Map();
store.__wizmoniStatusRollup = persistedAt;

export interface SloDayInput {
  id: string;
  windowDays: number;
  evaluatedUntil: number | null;
}

function log(message: string, error: unknown): void {
  console.error(`[wizmoni] ${message}`, error instanceof Error ? error.message : error);
}

function liveFrom(slo: SloDayInput, now: number): string {
  return dayKey(dayStart(now) - Math.max(0, slo.windowDays - 1) * DAY_MS);
}

async function liveDays(ids: string[], from: number, to: number): Promise<Map<string, Map<string, DayUnits>>> {
  const out = new Map<string, Map<string, DayUnits>>();
  if (!ids.length || from >= to) return out;
  const rows = await prisma.$queryRaw<{ sloId: string; day: Date; good: number; total: number }[]>(Prisma.sql`
    SELECT "sloId", date_trunc('day', at) AS day, sum(good) AS good, sum(total) AS total
    FROM "SloSample" WHERE "sloId" IN (${Prisma.join(ids)}) AND at >= ${new Date(from)} AND at < ${new Date(to)}
    GROUP BY 1, 2
  `);
  for (const row of rows) {
    const total = Number(row.total);
    if (!(total > 0)) continue;
    const days = out.get(row.sloId) ?? new Map<string, DayUnits>();
    days.set(dayKey(row.day.getTime()), { good: Math.max(0, Number(row.good)), total });
    out.set(row.sloId, days);
  }
  return out;
}

async function storedDays(ids: string[], from: number, to: number): Promise<Map<string, Map<string, DayUnits>>> {
  const out = new Map<string, Map<string, DayUnits>>();
  if (!ids.length) return out;
  const rows = await prisma.statusSloDay.findMany({ where: { sloId: { in: ids }, day: { gte: new Date(dayStart(from)), lt: new Date(to) } } });
  for (const row of rows) {
    const days = out.get(row.sloId) ?? new Map<string, DayUnits>();
    days.set(dayKey(row.day.getTime()), { good: row.good, total: row.total });
    out.set(row.sloId, days);
  }
  return out;
}

async function persist(rows: { sloId: string; day: string; units: DayUnits }[]): Promise<void> {
  if (!rows.length) return;
  const at = new Date();
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "StatusSloDay" ("sloId", "day", "good", "total", "updatedAt")
    VALUES ${Prisma.join(rows.map((row) => Prisma.sql`(${row.sloId}, ${row.day}::date, ${row.units.good}, ${row.units.total}, ${at})`))}
    ON CONFLICT ("sloId", "day") DO UPDATE SET "good" = EXCLUDED."good", "total" = EXCLUDED."total", "updatedAt" = EXCLUDED."updatedAt"
  `);
}

export async function sloDayUnits(slos: SloDayInput[], window: { from: number; to: number }, now: number, options: { force?: boolean } = {}): Promise<Map<string, Map<string, DayUnits>>> {
  const out = new Map<string, Map<string, DayUnits>>();
  if (!slos.length) return out;
  const ids = slos.map((slo) => slo.id);
  const widest = Math.max(...slos.map((slo) => slo.windowDays), 1);
  const queryFrom = Math.min(window.from, dayStart(now) - widest * DAY_MS);
  const [live, stored] = await Promise.all([liveDays(ids, queryFrom, window.to), storedDays(ids, window.from, window.to)]);
  const due: { sloId: string; day: string; units: DayUnits }[] = [];
  const today = dayKey(now);
  for (const slo of slos) {
    const from = liveFrom(slo, now);
    const own = live.get(slo.id) ?? new Map<string, DayUnits>();
    out.set(slo.id, mergeSloDays({ live: own, stored: stored.get(slo.id) ?? new Map(), liveFrom: from }));
    const last = persistedAt.get(slo.id) ?? 0;
    if (!options.force && now - last < PERSIST_EVERY_MS) continue;
    const closed = closedSloDays({ live: own, today, liveFrom: from, evaluatedDay: slo.evaluatedUntil === null ? null : dayKey(slo.evaluatedUntil) });
    for (const [day, units] of closed) due.push({ sloId: slo.id, day, units });
    persistedAt.set(slo.id, now);
  }
  await persist(due).catch((error) => log('status page SLO history was not stored', error));
  return out;
}

export async function statusRollup(now = Date.now()): Promise<{ slos: number; pruned: number }> {
  const pages = await prisma.statusPage.findMany({ where: { enabled: true }, select: { projectId: true, components: true } });
  const wanted = new Map<string, Set<string>>();
  for (const page of pages) {
    const ids = wanted.get(page.projectId) ?? new Set<string>();
    for (const component of readComponents(page.components)) for (const source of componentSources(component)) if (source.type === 'slo') ids.add(source.id);
    wanted.set(page.projectId, ids);
  }
  let count = 0;
  for (const [projectId, ids] of wanted) {
    if (!ids.size) continue;
    const slos = await prisma.slo.findMany({ where: { projectId, id: { in: [...ids] } }, select: { id: true, windowDays: true, evaluatedUntil: true } });
    if (!slos.length) continue;
    const input = slos.map((slo) => ({ id: slo.id, windowDays: slo.windowDays, evaluatedUntil: slo.evaluatedUntil?.getTime() ?? null }));
    await sloDayUnits(input, { from: dayStart(now) - Math.max(...input.map((slo) => slo.windowDays)) * DAY_MS, to: now }, now, { force: true });
    count += slos.length;
  }
  const pruned = await prisma.$executeRaw(Prisma.sql`
    DELETE FROM "StatusSloDay" d
    WHERE d."day" < ${new Date(dayStart(now) - KEEP_DAYS * DAY_MS)}::date
       OR NOT EXISTS (SELECT 1 FROM "Slo" s WHERE s.id = d."sloId")
  `);
  return { slos: count, pruned };
}

export async function statusTick(now = Date.now()): Promise<void> {
  await statusRollup(now).catch((error) => log('status page history roll-up failed', error));
}
