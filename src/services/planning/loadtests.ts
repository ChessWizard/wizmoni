import type { LoadTest, Prisma } from '@prisma/client';
import type { Tier } from '@/core/metrics/tiers';
import { retentionCutoff } from '@/core/metrics/tiers';
import type { Sample } from '@/core/planning/forecast';
import type { LoadAnalysis, LoadImport, LoadSummary, ServerWindow } from '@/core/planning/loadtest';
import { LoadTestError, analyseLoad, loadWindow, parseK6, roundRate } from '@/core/planning/loadtest';
import { apiConfigSchema, workerConfigSchema } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { readWindow } from '@/services/metrics/store';
import { retentionSettings } from '@/services/settings/settings';

export { LoadTestError };

const MAX_DURATION_MS = 24 * 3_600_000;
const FUTURE_SLACK_MS = 5 * 60_000;
const SERVER_KEYS = {
  api: { rate: 'api.request_rate', instances: 'api.instances', latency: 'api.latency_mean', errors: 'api.error_pct', backlog: null },
  worker: { rate: 'worker.ack_rate', instances: 'worker.instances', latency: null, errors: null, backlog: 'worker.backlog' },
} as const;

export interface LoadTestRow {
  id: string;
  name: string;
  source: string;
  format: string;
  resourceId: string | null;
  resourceName: string | null;
  resourceKind: string | null;
  startedAt: number;
  endedAt: number;
  summary: LoadSummary;
  analysis: LoadAnalysis;
  instances: number | null;
  appliedAt: number | null;
  appliedRate: number | null;
  createdAt: number;
}

export interface LoadSeries {
  bucketSec: number;
  rate: Sample[];
  instances: Sample[];
  latency: Sample[];
  errors: Sample[];
  backlog: Sample[];
}

function rowOf(test: LoadTest & { resource: { name: string; kind: string } | null }): LoadTestRow {
  return {
    id: test.id,
    name: test.name,
    source: test.source,
    format: test.format,
    resourceId: test.resourceId,
    resourceName: test.resource?.name ?? null,
    resourceKind: test.resource?.kind ?? null,
    startedAt: test.startedAt.getTime(),
    endedAt: test.endedAt.getTime(),
    summary: test.summary as unknown as LoadSummary,
    analysis: test.analysis as unknown as LoadAnalysis,
    instances: test.instances,
    appliedAt: test.appliedAt?.getTime() ?? null,
    appliedRate: test.appliedRate,
    createdAt: test.createdAt.getTime(),
  };
}

async function resolution(startedAt: number, endedAt: number, now: number): Promise<{ tier: Tier; bucketSec: number }> {
  const retention = await retentionSettings();
  const rawCutoff = retentionCutoff(retention, 'raw', now);
  const minuteCutoff = retentionCutoff(retention, '1m', now);
  const span = Math.max(1, (endedAt - startedAt) / 1000);
  if (rawCutoff === null || startedAt >= rawCutoff) return { tier: 'raw', bucketSec: Math.min(300, Math.max(10, Math.round(span / 90 / 10) * 10 || 10)) };
  if (minuteCutoff === null || startedAt >= minuteCutoff) return { tier: '1m', bucketSec: Math.max(60, Math.round(span / 90 / 60) * 60 || 60) };
  return { tier: '1h', bucketSec: 3600 };
}

export async function loadSeries(resourceId: string, kind: 'api' | 'worker', startedAt: number, endedAt: number, now = Date.now()): Promise<LoadSeries> {
  const keys = SERVER_KEYS[kind];
  const wanted = [keys.rate, keys.instances, keys.latency, keys.errors, keys.backlog].filter((key): key is NonNullable<typeof key> => Boolean(key));
  const { tier, bucketSec } = await resolution(startedAt, endedAt, now);
  const read = await readWindow(resourceId, wanted, { from: startedAt, to: endedAt, tier, bucketSec });
  const pick = (key: string | null, stat: 'avg' | 'max' = 'avg'): Sample[] => (key ? (read.series[key] ?? []).map((point) => ({ at: point.at, value: stat === 'max' ? point.max : point.avg })) : []);
  return { bucketSec, rate: pick(keys.rate), instances: pick(keys.instances), latency: pick(keys.latency), errors: pick(keys.errors, 'max'), backlog: pick(keys.backlog) };
}

async function analysisFor(resource: { id: string; kind: string; config: Prisma.JsonValue } | null, summary: LoadSummary, window: { startedAt: number; endedAt: number }, instances: number | null): Promise<LoadAnalysis> {
  if (!resource || (resource.kind !== 'api' && resource.kind !== 'worker')) return analyseLoad(summary, null, { latencyMs: null, errorPct: null }, instances);
  const series = await loadSeries(resource.id, resource.kind, window.startedAt, window.endedAt);
  const server: ServerWindow = { kind: resource.kind, rate: series.rate, instances: series.instances, latency: series.latency, errors: series.errors, backlog: series.backlog };
  const config = resource.kind === 'api' ? apiConfigSchema.safeParse(resource.config) : null;
  const limits = config?.success ? { latencyMs: config.data.latencyMs, errorPct: config.data.errorPct } : { latencyMs: null, errorPct: null };
  return analyseLoad(summary, server, limits, instances);
}

async function loadResource(projectId: string, resourceId: string | null) {
  if (!resourceId) return null;
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true, kind: true, config: true, name: true } });
  if (!resource) throw new LoadTestError('loadtest.error.resource');
  if (resource.kind !== 'api' && resource.kind !== 'worker') throw new LoadTestError('loadtest.error.kind');
  return resource;
}

export async function importLoadTest(projectId: string, input: LoadImport, body: unknown, source: 'upload' | 'api', userId: string | null, received = Date.now()): Promise<LoadTestRow> {
  const summary = parseK6(body);
  const resource = await loadResource(projectId, input.resourceId);
  const window = loadWindow(summary, { startedAt: input.startedAt, endedAt: input.endedAt }, received);
  if (window.endedAt - window.startedAt > MAX_DURATION_MS || window.endedAt > received + FUTURE_SLACK_MS || window.endedAt <= window.startedAt) throw new LoadTestError('loadtest.error.window');
  const analysis = await analysisFor(resource, summary, window, input.instances);
  const created = await prisma.loadTest.create({
    data: {
      projectId,
      resourceId: resource?.id ?? null,
      name: input.name,
      source,
      format: summary.format,
      startedAt: new Date(window.startedAt),
      endedAt: new Date(window.endedAt),
      summary: summary as unknown as Prisma.InputJsonValue,
      instances: input.instances,
      analysis: analysis as unknown as Prisma.InputJsonValue,
      createdById: userId,
    },
    include: { resource: { select: { name: true, kind: true } } },
  });
  return rowOf(created);
}

export async function recordLoadTest(projectId: string, input: { name: string; resourceId: string | null; startedAt: number; endedAt: number; summary: LoadSummary; userId: string | null }): Promise<string> {
  const resource = input.resourceId ? await prisma.resource.findFirst({ where: { id: input.resourceId, projectId }, select: { id: true, kind: true, config: true } }) : null;
  const usable = resource && (resource.kind === 'api' || resource.kind === 'worker') ? resource : null;
  const window = { startedAt: input.startedAt, endedAt: Math.max(input.endedAt, input.startedAt + 1000) };
  const analysis = await analysisFor(usable, input.summary, window, null);
  const created = await prisma.loadTest.create({
    data: {
      projectId,
      resourceId: usable?.id ?? null,
      name: input.name.slice(0, 120),
      source: 'scenario',
      format: input.summary.format,
      startedAt: new Date(window.startedAt),
      endedAt: new Date(window.endedAt),
      summary: input.summary as unknown as Prisma.InputJsonValue,
      analysis: analysis as unknown as Prisma.InputJsonValue,
      createdById: input.userId,
    },
  });
  return created.id;
}

export async function reanalyseLoadTest(projectId: string, id: string): Promise<LoadTestRow | null> {
  const test = await prisma.loadTest.findFirst({ where: { id, projectId }, include: { resource: { select: { id: true, name: true, kind: true, config: true } } } });
  if (!test) return null;
  const analysis = await analysisFor(test.resource, test.summary as unknown as LoadSummary, { startedAt: test.startedAt.getTime(), endedAt: test.endedAt.getTime() }, test.instances);
  const saved = await prisma.loadTest.update({ where: { id }, data: { analysis: analysis as unknown as Prisma.InputJsonValue }, include: { resource: { select: { name: true, kind: true } } } });
  return rowOf(saved);
}

export async function loadTestRows(projectId: string, take = 100): Promise<LoadTestRow[]> {
  const tests = await prisma.loadTest.findMany({ where: { projectId }, orderBy: { endedAt: 'desc' }, take, include: { resource: { select: { name: true, kind: true } } } });
  return tests.map(rowOf);
}

export async function loadTestDetail(projectId: string, id: string): Promise<{ row: LoadTestRow; series: LoadSeries | null; configured: number | null } | null> {
  const test = await prisma.loadTest.findFirst({ where: { id, projectId }, include: { resource: { select: { name: true, kind: true, config: true } } } });
  if (!test) return null;
  const row = rowOf(test);
  const kind = test.resource?.kind;
  const series = test.resourceId && (kind === 'api' || kind === 'worker') ? await loadSeries(test.resourceId, kind, row.startedAt, row.endedAt) : null;
  const config = test.resource ? (test.resource.config as { perInstanceRate?: unknown }) : null;
  return { row, series, configured: typeof config?.perInstanceRate === 'number' ? config.perInstanceRate : null };
}

export async function applyLoadTest(projectId: string, id: string): Promise<{ resourceId: string; name: string; previous: number | null; next: number }> {
  const test = await prisma.loadTest.findFirst({ where: { id, projectId }, include: { resource: { select: { id: true, name: true, kind: true, config: true } } } });
  if (!test) throw new LoadTestError('loadtest.error.missing');
  const analysis = test.analysis as unknown as LoadAnalysis;
  if (!test.resource) throw new LoadTestError('loadtest.error.noResource');
  if (!analysis.perInstanceRate || analysis.perInstanceRate <= 0) throw new LoadTestError('loadtest.error.noRate');
  const next = roundRate(analysis.perInstanceRate);
  const schema = test.resource.kind === 'api' ? apiConfigSchema : test.resource.kind === 'worker' ? workerConfigSchema : null;
  if (!schema) throw new LoadTestError('loadtest.error.kind');
  const parsed = schema.safeParse(test.resource.config);
  if (!parsed.success) throw new LoadTestError('loadtest.error.config');
  const previous = parsed.data.perInstanceRate ?? null;
  await prisma.$transaction([
    prisma.resource.update({ where: { id: test.resource.id }, data: { config: { ...parsed.data, perInstanceRate: next } as unknown as Prisma.InputJsonValue } }),
    prisma.loadTest.update({ where: { id }, data: { appliedAt: new Date(), appliedRate: next } }),
  ]);
  return { resourceId: test.resource.id, name: test.resource.name, previous, next };
}

export async function deleteLoadTest(projectId: string, id: string): Promise<boolean> {
  const result = await prisma.loadTest.deleteMany({ where: { id, projectId } });
  return result.count > 0;
}

export async function resolveLoadResource(projectId: string, reference: string | null): Promise<string | null | 'missing'> {
  if (!reference) return null;
  const resource = await prisma.resource.findFirst({ where: { projectId, OR: [{ id: reference }, { name: reference }] }, select: { id: true } });
  return resource?.id ?? 'missing';
}
