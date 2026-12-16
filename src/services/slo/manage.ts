import { Prisma } from '@prisma/client';
import type { Slo } from '@prisma/client';
import type { Indicator, SloAlerting, SloInput, SloWindows } from '@/core/slo/model';
import { allowedBadMinutes, budgetRemaining, burnRate, hoursToExhaustion, readAlerting, readIndicator, sliOf } from '@/core/slo/model';
import { logMetricSeries } from '@/core/observe/rules';
import { prisma } from '@/services/db/client';
import { clearSloFindings, evaluateSlo, sloWindows } from './evaluate';

export class SloError extends Error {}

const DAY_MS = 86_400_000;

async function sourceExists(projectId: string, sourceId: string): Promise<void> {
  if (sourceId.startsWith('logm:')) {
    const found = await prisma.logMetric.findFirst({ where: { id: sourceId.slice(5), projectId }, select: { id: true } });
    if (found) return;
  } else {
    const found = await prisma.resource.findFirst({ where: { id: sourceId, projectId }, select: { id: true } });
    if (found) return;
  }
  throw new SloError('slo.error.source');
}

async function validate(projectId: string, input: SloInput): Promise<void> {
  if (input.resourceId) {
    const found = await prisma.resource.findFirst({ where: { id: input.resourceId, projectId }, select: { id: true } });
    if (!found) throw new SloError('slo.error.resource');
  }
  const indicator = input.indicator;
  if (indicator.kind === 'threshold') await sourceExists(projectId, indicator.sourceId);
  else if (indicator.kind === 'ratio') {
    await sourceExists(projectId, indicator.total.sourceId);
    await sourceExists(projectId, indicator.bad.sourceId);
  } else if (indicator.kind === 'check') {
    const found = await prisma.syntheticCheck.findFirst({ where: { id: indicator.checkId, projectId }, select: { id: true } });
    if (!found) throw new SloError('slo.error.check');
  }
}

function log(message: string, error: unknown): void {
  console.error(`[wizmoni] ${message}`, error instanceof Error ? error.message : error);
}

export async function saveSlo(projectId: string, id: string | null, input: SloInput): Promise<Slo> {
  await validate(projectId, input);
  const current = id ? await prisma.slo.findFirst({ where: { id, projectId } }) : null;
  if (id && !current) throw new SloError('slo.error.missing');
  const data = {
    name: input.name,
    description: input.description,
    resourceId: input.resourceId,
    objective: input.objective,
    windowDays: input.windowDays,
    indicator: input.indicator as Prisma.InputJsonValue,
    alerting: input.alerting as Prisma.InputJsonValue,
    enabled: input.enabled,
  };
  let saved: Slo;
  if (!current) saved = await prisma.slo.create({ data: { ...data, projectId } });
  else {
    const reshaped = JSON.stringify(readIndicator(current.indicator)) !== JSON.stringify(input.indicator);
    if (reshaped) await prisma.sloSample.deleteMany({ where: { sloId: current.id } });
    saved = await prisma.slo.update({ where: { id: current.id }, data: { ...data, ...(reshaped ? { evaluatedUntil: null } : {}) } });
    if (!input.enabled || reshaped || current.resourceId !== input.resourceId) await clearSloFindings(current);
  }
  if (saved.enabled) void evaluateSlo(saved).catch((error) => log(`slo ${saved.name} was not evaluated`, error));
  return saved;
}

export async function setSloLimit(projectId: string, id: string, value: number): Promise<{ previous: number; next: number }> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId } });
  if (!slo) throw new SloError('slo.error.missing');
  const indicator = readIndicator(slo.indicator);
  if (indicator?.kind !== 'threshold') throw new SloError('slo.error.notThreshold');
  await prisma.slo.update({ where: { id: slo.id }, data: { indicator: { ...indicator, value } as Prisma.InputJsonValue } });
  return { previous: indicator.value, next: value };
}

export async function sloBudget(projectId: string, id: string, now = Date.now()): Promise<{ name: string; remaining: number | null } | null> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId } });
  if (!slo) return null;
  const windows = await sloWindows(slo.id, slo.evaluatedUntil?.getTime() ?? now, slo.windowDays);
  return { name: slo.name, remaining: budgetRemaining(windows.window, slo.objective) };
}

export async function setSloEnabled(projectId: string, id: string, enabled: boolean): Promise<Slo> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId } });
  if (!slo) throw new SloError('slo.error.missing');
  const saved = await prisma.slo.update({ where: { id }, data: { enabled } });
  if (!enabled) await clearSloFindings(slo);
  else void evaluateSlo(saved).catch((error) => log(`slo ${saved.name} was not evaluated`, error));
  return saved;
}

export async function deleteSlo(projectId: string, id: string): Promise<Slo> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId } });
  if (!slo) throw new SloError('slo.error.missing');
  await clearSloFindings(slo);
  await prisma.slo.delete({ where: { id } });
  return slo;
}

export interface SloRow {
  id: string;
  name: string;
  description: string;
  resourceId: string | null;
  resourceName: string | null;
  objective: number;
  windowDays: number;
  indicator: Indicator | null;
  alerting: SloAlerting;
  enabled: boolean;
  timeSliced: boolean;
  sli: number | null;
  remaining: number | null;
  burn: { h1: number | null; h6: number | null; m5: number | null; m30: number | null };
  good: number;
  total: number;
  allowedBadMinutes: number | null;
  badMinutes: number | null;
  hoursLeft: number | null;
  evaluatedUntil: number | null;
  firing: string[];
}

function rowOf(slo: Slo & { resource: { name: string } | null }, windows: SloWindows, firing: string[]): SloRow {
  const indicator = readIndicator(slo.indicator);
  const timeSliced = indicator?.kind === 'threshold' || indicator?.kind === 'check';
  const remaining = budgetRemaining(windows.window, slo.objective);
  const h1 = burnRate(windows.h1, slo.objective);
  return {
    id: slo.id,
    name: slo.name,
    description: slo.description,
    resourceId: slo.resourceId,
    resourceName: slo.resource?.name ?? null,
    objective: slo.objective,
    windowDays: slo.windowDays,
    indicator,
    alerting: readAlerting(slo.alerting),
    enabled: slo.enabled,
    timeSliced,
    sli: sliOf(windows.window),
    remaining,
    burn: { h1, h6: burnRate(windows.h6, slo.objective), m5: burnRate(windows.m5, slo.objective), m30: burnRate(windows.m30, slo.objective) },
    good: windows.window.good,
    total: windows.window.total,
    allowedBadMinutes: timeSliced ? allowedBadMinutes(slo.objective, slo.windowDays) : null,
    badMinutes: timeSliced ? Math.max(0, windows.window.total - windows.window.good) : null,
    hoursLeft: hoursToExhaustion(remaining, h1, slo.windowDays),
    evaluatedUntil: slo.evaluatedUntil?.getTime() ?? null,
    firing,
  };
}

async function firingRules(projectId: string, ids: string[]): Promise<Map<string, string[]>> {
  const findings = await prisma.finding.findMany({
    where: { projectId, source: 'slo', scopeKey: { in: ids.map((id) => `slo:${id}`) }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
    select: { scopeKey: true, ruleKey: true },
  });
  const out = new Map<string, string[]>();
  for (const finding of findings) {
    const id = (finding.scopeKey ?? '').slice(4);
    out.set(id, [...(out.get(id) ?? []), finding.ruleKey]);
  }
  return out;
}

export async function sloRows(projectId: string, now = Date.now()): Promise<SloRow[]> {
  const rows = await prisma.slo.findMany({ where: { projectId }, include: { resource: { select: { name: true } } }, orderBy: { name: 'asc' } });
  const firing = await firingRules(projectId, rows.map((row) => row.id));
  return Promise.all(rows.map(async (slo) => rowOf(slo, await sloWindows(slo.id, slo.evaluatedUntil?.getTime() ?? now, slo.windowDays), firing.get(slo.id) ?? [])));
}

export async function sloAt(projectId: string, id: string, window: { from: number; to: number }): Promise<(SloRow & { periodSli: number | null }) | null> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId }, include: { resource: { select: { name: true } } } });
  if (!slo) return null;
  const end = Math.min(window.to, slo.evaluatedUntil?.getTime() ?? window.to);
  const [windows, period] = await Promise.all([sloWindows(slo.id, end, slo.windowDays), sloWindows(slo.id, end, Math.max(0, end - window.from) / DAY_MS)]);
  return { ...rowOf(slo, windows, []), periodSli: end > window.from ? sliOf(period.window) : null };
}

export interface SloDetail extends SloRow {
  daily: { at: number; good: number; total: number; sli: number | null; remaining: number | null }[];
  hourly: { at: number; sli: number | null; total: number }[];
  range: { from: number; to: number };
}

export async function sloDetail(projectId: string, id: string, now = Date.now()): Promise<SloDetail | null> {
  const slo = await prisma.slo.findFirst({ where: { id, projectId }, include: { resource: { select: { name: true } } } });
  if (!slo) return null;
  const end = slo.evaluatedUntil?.getTime() ?? now;
  const [windows, firing] = await Promise.all([sloWindows(slo.id, end, slo.windowDays), firingRules(projectId, [slo.id])]);
  const from = new Date(end - slo.windowDays * DAY_MS);
  const dailyRows = await prisma.$queryRaw<{ day: Date; good: number; total: number }[]>(Prisma.sql`
    SELECT date_trunc('day', at) AS day, sum(good) AS good, sum(total) AS total
    FROM "SloSample" WHERE "sloId" = ${slo.id} AND at >= ${from} AND at < ${new Date(end)}
    GROUP BY 1 ORDER BY 1
  `);
  let cumulativeGood = 0;
  let cumulativeTotal = 0;
  const daily = dailyRows.map((row) => {
    const good = Number(row.good);
    const total = Number(row.total);
    cumulativeGood += good;
    cumulativeTotal += total;
    return { at: row.day.getTime(), good, total, sli: sliOf({ good, total }), remaining: budgetRemaining({ good: cumulativeGood, total: cumulativeTotal }, slo.objective) };
  });
  const hourlyRows = await prisma.$queryRaw<{ hour: Date; good: number; total: number }[]>(Prisma.sql`
    SELECT date_trunc('hour', at) AS hour, sum(good) AS good, sum(total) AS total
    FROM "SloSample" WHERE "sloId" = ${slo.id} AND at >= ${new Date(end - 7 * DAY_MS)} AND at < ${new Date(end)}
    GROUP BY 1 ORDER BY 1
  `);
  const hourly = hourlyRows.map((row) => ({ at: row.hour.getTime(), sli: sliOf({ good: Number(row.good), total: Number(row.total) }), total: Number(row.total) }));
  return { ...rowOf(slo, windows, firing.get(slo.id) ?? []), daily, hourly, range: { from: from.getTime(), to: end } };
}

export interface SloSources {
  resources: { id: string; name: string; kind: string }[];
  checks: { id: string; name: string }[];
  logMetrics: { id: string; series: string; name: string; resourceName: string }[];
}

export async function sloSources(projectId: string): Promise<SloSources> {
  const [resources, checks, logMetrics] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.syntheticCheck.findMany({ where: { projectId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.logMetric.findMany({ where: { projectId }, select: { id: true, name: true, resource: { select: { name: true } } }, orderBy: { name: 'asc' } }),
  ]);
  return { resources, checks, logMetrics: logMetrics.map((item) => ({ id: item.id, series: logMetricSeries(item.id), name: item.name, resourceName: item.resource.name })) };
}
