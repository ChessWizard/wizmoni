import { Prisma } from '@prisma/client';
import type { Slo } from '@prisma/client';
import type { Indicator, MinutePoint, SloSampleInput, SloWindows, WindowSums } from '@/core/slo/model';
import { EMPTY_SUMS, WINDOW_SPANS_MS, checkSamples, evaluationRange, ratioSamples, readAlerting, readIndicator, sloAlerts, thresholdSamples, traceSamples } from '@/core/slo/model';
import { checkSeries, traceSeries } from '@/core/observe/rules';
import { prisma } from '@/services/db/client';
import { clearScope, reconcileScope } from '@/services/insights/findings';
import { readWindow } from '@/services/metrics/store';

const DAY_MS = 86_400_000;
let lastPrune = 0;

function log(message: string, error: unknown): void {
  console.error(`[wizmoni] ${message}`, error instanceof Error ? error.message : error);
}

export async function minutePoints(sourceId: string, key: string, from: number, to: number): Promise<MinutePoint[]> {
  const read = await readWindow(sourceId, [key], { from, to, tier: 'raw', bucketSec: 60 });
  return (read.series[key] ?? []).filter((point) => point.at >= from && point.at < to && Number.isFinite(point.avg)).map((point) => ({ at: point.at, value: point.avg }));
}

export async function samplesFor(projectId: string, indicator: Indicator, from: number, to: number): Promise<SloSampleInput[]> {
  switch (indicator.kind) {
    case 'threshold':
      return thresholdSamples(await minutePoints(indicator.sourceId, indicator.key, from, to), indicator.op, indicator.value);
    case 'ratio': {
      const [total, bad] = await Promise.all([minutePoints(indicator.total.sourceId, indicator.total.key, from, to), minutePoints(indicator.bad.sourceId, indicator.bad.key, from, to)]);
      return ratioSamples(total, bad, indicator.badIsPercent);
    }
    case 'check':
      return checkSamples(await minutePoints(checkSeries(indicator.checkId), 'up', from, to));
    case 'traces': {
      const series = traceSeries(projectId, indicator.service);
      const [requests, failed] = await Promise.all([minutePoints(series, 'requests', from, to), minutePoints(series, indicator.mode === 'errors' ? 'errors' : 'slow', from, to)]);
      return traceSamples(requests, failed);
    }
  }
}

interface SumRow {
  wg: number | null;
  wt: number | null;
  h1g: number | null;
  h1t: number | null;
  h6g: number | null;
  h6t: number | null;
  m5g: number | null;
  m5t: number | null;
  m30g: number | null;
  m30t: number | null;
}

function sums(good: number | null, total: number | null): WindowSums {
  return { good: Number(good ?? 0), total: Number(total ?? 0) };
}

export async function sloWindows(sloId: string, end: number, windowDays: number): Promise<SloWindows> {
  const at = (ms: number) => new Date(end - ms);
  const [row] = await prisma.$queryRaw<SumRow[]>(Prisma.sql`
    SELECT
      sum(good) AS wg, sum(total) AS wt,
      sum(good) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.h1)}) AS h1g, sum(total) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.h1)}) AS h1t,
      sum(good) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.h6)}) AS h6g, sum(total) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.h6)}) AS h6t,
      sum(good) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.m5)}) AS m5g, sum(total) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.m5)}) AS m5t,
      sum(good) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.m30)}) AS m30g, sum(total) FILTER (WHERE at >= ${at(WINDOW_SPANS_MS.m30)}) AS m30t
    FROM "SloSample"
    WHERE "sloId" = ${sloId} AND at >= ${at(windowDays * DAY_MS)} AND at < ${new Date(end)}
  `);
  if (!row) return { window: EMPTY_SUMS, h1: EMPTY_SUMS, h6: EMPTY_SUMS, m5: EMPTY_SUMS, m30: EMPTY_SUMS };
  return { window: sums(row.wg, row.wt), h1: sums(row.h1g, row.h1t), h6: sums(row.h6g, row.h6t), m5: sums(row.m5g, row.m5t), m30: sums(row.m30g, row.m30t) };
}

async function scope(slo: Slo): Promise<{ projectSlug: string; resourceName: string }> {
  const [project, resource] = await Promise.all([
    prisma.project.findUnique({ where: { id: slo.projectId }, select: { slug: true } }),
    slo.resourceId ? prisma.resource.findUnique({ where: { id: slo.resourceId }, select: { name: true } }) : Promise.resolve(null),
  ]);
  return { projectSlug: project?.slug ?? '', resourceName: resource?.name ?? slo.name };
}

export async function clearSloFindings(slo: Slo): Promise<void> {
  const context = await scope(slo);
  await clearScope({ projectId: slo.projectId, ...context, source: 'slo', scopeKey: `slo:${slo.id}`, resourceId: slo.resourceId });
}

const evaluating = new Map<string, Promise<SloWindows | null>>();

export function evaluateSlo(slo: Slo, now = Date.now()): Promise<SloWindows | null> {
  const running = evaluating.get(slo.id);
  if (running) return running;
  const job = runEvaluation(slo, now).finally(() => evaluating.delete(slo.id));
  evaluating.set(slo.id, job);
  return job;
}

async function runEvaluation(slo: Slo, now: number): Promise<SloWindows | null> {
  const indicator = readIndicator(slo.indicator);
  if (!indicator) return null;
  const range = evaluationRange(slo.evaluatedUntil?.getTime() ?? null, now);
  if (range) {
    const samples = await samplesFor(slo.projectId, indicator, range.from, range.to);
    if (samples.length) {
      await prisma.sloSample.createMany({ data: samples.map((sample) => ({ sloId: slo.id, at: new Date(sample.at), good: sample.good, total: sample.total })), skipDuplicates: true });
    }
    await prisma.slo.update({ where: { id: slo.id }, data: { evaluatedUntil: new Date(range.to) } });
  }
  const end = range?.to ?? slo.evaluatedUntil?.getTime() ?? now;
  const windows = await sloWindows(slo.id, end, slo.windowDays);
  const hits = sloAlerts(windows, slo.objective, readAlerting(slo.alerting)).map((hit) => ({
    ruleKey: hit.ruleKey,
    subject: slo.id,
    severity: hit.severity,
    params: { slo: slo.name, ...hit.params },
    evidence: { windows, objective: slo.objective, windowDays: slo.windowDays },
  }));
  const context = await scope(slo);
  await reconcileScope({ projectId: slo.projectId, ...context, source: 'slo', scopeKey: `slo:${slo.id}`, resourceId: slo.resourceId, hits });
  return windows;
}

export async function sloTick(now = Date.now()): Promise<void> {
  const rows = await prisma.slo.findMany({ where: { enabled: true } });
  for (const slo of rows) {
    await evaluateSlo(slo, now).catch((error) => log(`slo ${slo.name} was not evaluated`, error));
  }
  if (now - lastPrune > 3_600_000) {
    lastPrune = now;
    await prisma
      .$executeRaw(Prisma.sql`DELETE FROM "SloSample" s USING "Slo" o WHERE s."sloId" = o.id AND s.at < ${new Date(now)} - make_interval(days => o."windowDays" + 1)`)
      .catch((error) => log('slo sample pruning failed', error));
  }
}
