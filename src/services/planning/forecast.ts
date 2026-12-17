import type { Prisma } from '@prisma/client';
import type { Confidence, Crossing, ForecastPoint, ForecastStatus, ForecastUnit, PlanningSettings, Sample, Seasonality } from '@/core/planning/forecast';
import {
  DAY_MS,
  FORECAST_METRICS,
  HISTORY_DAYS,
  HORIZON_DAYS,
  HOUR_MS,
  SHOWN_HISTORY_DAYS,
  backtest,
  boundedStatus,
  confidenceOf,
  crossing,
  downsample,
  fitSeries,
  forecastStatus,
  growthPerWeek,
  project,
  readPlanningSettings,
  seriesStat,
} from '@/core/planning/forecast';
import type { ResourceKind } from '@/core/resources/kinds';
import type { SystemModel } from '@/core/system/model';
import { prisma } from '@/services/db/client';
import { clearScope, reconcileScope } from '@/services/insights/findings';
import { readWindow } from '@/services/metrics/store';
import { consoleSettings } from '@/services/settings/settings';
import { systemModel } from '@/services/system/model';

export interface ForecastRow {
  id: string;
  resourceId: string;
  resourceName: string;
  kind: ResourceKind;
  key: string;
  unit: ForecastUnit;
  current: number | null;
  limit: number | null;
  limitSource: 'const' | 'series' | 'capacity' | null;
  limitLowerBound?: boolean;
  target: number | null;
  seasonality: Seasonality;
  confidence: Confidence;
  error: number | null;
  spanDays: number;
  growthPerWeek: number;
  growthPct: number | null;
  toTarget: Crossing | null;
  toLimit: Crossing | null;
  status: ForecastStatus;
  history: Sample[];
  forecast: ForecastPoint[];
}

export interface ForecastReport {
  at: number;
  settings: PlanningSettings;
  targetUtilization: number;
  rows: ForecastRow[];
  short: { resourceId: string; name: string; key: string; days: number }[];
}

const STATUS_ORDER: ForecastStatus[] = ['crit', 'warn', 'ok', 'none'];

export async function planningSettings(projectId: string): Promise<PlanningSettings> {
  const row = await prisma.project.findUnique({ where: { id: projectId }, select: { planningSettings: true } });
  return readPlanningSettings(row?.planningSettings);
}

export async function savePlanningSettings(projectId: string, patch: Partial<PlanningSettings>): Promise<PlanningSettings> {
  const current = await planningSettings(projectId);
  const next = readPlanningSettings({ ...current, ...patch });
  await prisma.project.update({ where: { id: projectId }, data: { planningSettings: next as unknown as Prisma.InputJsonValue } });
  return next;
}

function latest(points: { at: number; avg: number }[]): number | null {
  for (let index = points.length - 1; index >= 0; index--) if (Number.isFinite(points[index].avg)) return points[index].avg;
  return null;
}

async function pool<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await work(items[index]);
      }
    }),
  );
  return out;
}

export async function forecastReport(projectId: string, now = Date.now(), model?: SystemModel): Promise<ForecastReport> {
  const [settings, general, resources] = await Promise.all([
    planningSettings(projectId),
    consoleSettings(),
    prisma.resource.findMany({ where: { projectId, enabled: true }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
  ]);
  const needsCapacity = resources.some((resource) => (FORECAST_METRICS[resource.kind as ResourceKind] ?? []).some((metric) => metric.limit?.type === 'capacity'));
  const graph = needsCapacity ? (model ?? (await systemModel(projectId).catch(() => null))) : null;
  const capacity = new Map((graph?.nodes ?? []).map((node) => [node.id, node.throughput.capacityMax]));
  const lowerBound = new Set((graph?.nodes ?? []).filter((node) => node.throughput.capacityLowerBound).map((node) => node.id));
  const rows: ForecastRow[] = [];
  const short: ForecastReport['short'] = [];
  const target = general.targetUtilization;
  await pool(resources, 4, async (resource) => {
    const kind = resource.kind as ResourceKind;
    const metrics = FORECAST_METRICS[kind] ?? [];
    if (!metrics.length) return;
    const keys = [...new Set([...metrics.map((metric) => metric.key), ...metrics.flatMap((metric) => (metric.limit?.type === 'series' ? [metric.limit.key] : []))])];
    const read = await readWindow(resource.id, keys, { from: now - HISTORY_DAYS * DAY_MS, to: now, tier: '1h', bucketSec: 3600 });
    for (const metric of metrics) {
      const points = read.series[metric.key] ?? [];
      if (!points.length) continue;
      const stat = seriesStat(metric.unit);
      const samples: Sample[] = points.map((point) => ({ at: point.at, value: stat === 'max' ? point.max : point.avg })).filter((point) => Number.isFinite(point.value));
      const fit = fitSeries(samples);
      if (!fit) {
        const span = samples.length ? (samples[samples.length - 1].at - samples[0].at) / DAY_MS : 0;
        short.push({ resourceId: resource.id, name: resource.name, key: metric.key, days: Math.round(span * 10) / 10 });
        continue;
      }
      let limit: number | null = null;
      if (metric.limit?.type === 'const') limit = metric.limit.value;
      else if (metric.limit?.type === 'series') {
        const value = latest(read.series[metric.limit.key] ?? []);
        limit = value !== null && value > 0 ? value : null;
      } else if (metric.limit?.type === 'capacity') {
        const value = capacity.get(resource.id) ?? null;
        limit = value !== null && value > 0 ? value : null;
      }
      const current = samples[samples.length - 1]?.value ?? null;
      const check = backtest(samples);
      const confidence = confidenceOf(fit, check);
      const growth = growthPerWeek(fit);
      const goal = limit !== null ? limit * target : null;
      const toLimit = limit !== null ? crossing(fit, limit, now, current) : null;
      const toTarget = goal !== null ? crossing(fit, goal, now, current) : null;
      rows.push({
        id: `${resource.id}|${metric.key}`,
        resourceId: resource.id,
        resourceName: resource.name,
        kind,
        key: metric.key,
        unit: metric.unit,
        current,
        limit,
        limitSource: limit === null ? null : (metric.limit?.type ?? null),
        limitLowerBound: limit !== null && metric.limit?.type === 'capacity' && lowerBound.has(resource.id),
        target: goal,
        seasonality: fit.seasonality,
        confidence,
        error: check?.error ?? null,
        spanDays: Math.round((fit.spanHours / 24) * 10) / 10,
        growthPerWeek: growth.absolute,
        growthPct: growth.relative,
        toTarget,
        toLimit,
        status: boundedStatus(forecastStatus(toLimit, now, settings.warnDays, settings.critDays, confidence), limit !== null && metric.limit?.type === 'capacity' && lowerBound.has(resource.id)),
        history: downsample(
          samples.filter((sample) => sample.at >= now - SHOWN_HISTORY_DAYS * DAY_MS),
          3 * HOUR_MS,
        ),
        forecast: project(fit, now, now + HORIZON_DAYS * DAY_MS, 3 * HOUR_MS, 0),
      });
    }
  });
  const soon = (row: ForecastRow) => row.toLimit?.expectedAt ?? Number.POSITIVE_INFINITY;
  rows.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || soon(a) - soon(b) || a.resourceName.localeCompare(b.resourceName) || a.key.localeCompare(b.key));
  return { at: now, settings, targetUtilization: target, rows, short };
}

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export async function forecastTick(now = Date.now()): Promise<void> {
  const projects = await prisma.project.findMany({ select: { id: true, slug: true, planningSettings: true } });
  for (const item of projects) {
    const settings = readPlanningSettings(item.planningSettings);
    const resources = await prisma.resource.findMany({ where: { projectId: item.id }, select: { id: true, name: true } });
    if (!settings.forecastAlerts) {
      const open = await prisma.finding.findMany({ where: { projectId: item.id, source: 'forecast', status: { not: 'RESOLVED' } }, select: { resourceId: true }, distinct: ['resourceId'] });
      const ids = new Set(open.map((row) => row.resourceId));
      for (const resource of resources.filter((candidate) => ids.has(candidate.id))) await clearScope({ projectId: item.id, projectSlug: item.slug, source: 'forecast', scopeKey: `forecast:${resource.id}`, resourceId: resource.id, resourceName: resource.name });
      continue;
    }
    const report = await forecastReport(item.id, now).catch(() => null);
    if (!report) continue;
    for (const resource of resources) {
      const hits = report.rows
        .filter((row) => row.resourceId === resource.id && (row.status === 'warn' || row.status === 'crit') && row.toLimit?.expectedAt !== null && row.toLimit?.expectedAt !== undefined && row.limit !== null)
        .map((row) => {
          const days = Math.max(0, ((row.toLimit?.expectedAt ?? now) - now) / DAY_MS);
          return {
            ruleKey: 'forecast.limit',
            subject: row.key,
            severity: row.limitLowerBound || row.confidence === 'low' ? ('INFO' as const) : row.status === 'crit' ? ('CRIT' as const) : ('WARN' as const),
            params: {
              metric: `msg:forecast.metric.${row.key}`,
              days: round(days),
              share: row.limit && row.current !== null ? round((row.current / row.limit) * 100, 0) : 0,
              growth: row.growthPct === null ? 0 : round(row.growthPct * 100),
            },
            evidence: { key: row.key, current: row.current, limit: row.limit, expectedAt: row.toLimit?.expectedAt ?? null, earliestAt: row.toLimit?.earliestAt ?? null, seasonality: row.seasonality, confidence: row.confidence, error: row.error, limitLowerBound: row.limitLowerBound },
          };
        });
      await reconcileScope({ projectId: item.id, projectSlug: item.slug, source: 'forecast', scopeKey: `forecast:${resource.id}`, resourceId: resource.id, resourceName: resource.name, hits });
    }
  }
}
