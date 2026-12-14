import { Prisma } from '@prisma/client';
import type { LogMetric } from '@prisma/client';
import type { LogMetricInput } from '@/core/logmetrics/model';
import { breached, logWindow, nextBreaches, perMinute, readLogAlert } from '@/core/logmetrics/model';
import type { LogLevelFilter } from '@/core/logs/query';
import { LOG_LIMIT_MAX, logsReadable } from '@/core/logs/query';
import { describeError } from '@/core/format/errors';
import { logMetricSeries } from '@/core/observe/rules';
import { prisma } from '@/services/db/client';
import { clearScope, reconcileScope } from '@/services/insights/findings';
import { readLogs } from '@/services/logs/read';
import { deleteResourceMetrics, readWindow, writeFrame } from '@/services/metrics/store';
import { getResource } from '@/services/resources/repo';

const running = new Set<string>();

function log(message: string, error: unknown): void {
  console.error(`[wizmoni] ${message}`, error instanceof Error ? error.message : error);
}

export class LogMetricError extends Error {}

export interface LogCount {
  count: number;
  truncated: boolean;
  error: string | null;
  samples: { at: number; level: string; text: string; source: string }[];
  window: { from: number; to: number };
}

export async function countLogs(input: Pick<LogMetricInput, 'resourceId' | 'text' | 'level' | 'source'>, window: { from: number; to: number }): Promise<LogCount> {
  const resource = await getResource(input.resourceId);
  if (!resource) return { count: 0, truncated: false, error: 'The resource no longer exists.', samples: [], window };
  try {
    const page = await readLogs(resource, { from: window.from, to: window.to, level: input.level as LogLevelFilter, text: input.text, limit: LOG_LIMIT_MAX, source: input.source });
    const failed = page.notes.length && !page.entries.length ? page.notes.map((note) => `${note.source}: ${note.error}`).join('; ') : null;
    return {
      count: page.entries.length,
      truncated: page.truncated,
      error: failed,
      samples: page.entries.slice(0, 5).map((entry) => ({ at: entry.at, level: entry.level, text: entry.text.slice(0, 400), source: entry.source })),
      window,
    };
  } catch (error) {
    return { count: 0, truncated: false, error: describeError(error), samples: [], window };
  }
}

async function scope(row: LogMetric): Promise<{ projectSlug: string; resourceName: string }> {
  const [project, resource] = await Promise.all([prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } }), prisma.resource.findUnique({ where: { id: row.resourceId }, select: { name: true } })]);
  return { projectSlug: project?.slug ?? '', resourceName: resource?.name ?? row.name };
}

export async function runLogMetric(row: LogMetric, now = Date.now()): Promise<LogCount> {
  const window = logWindow(row.lastRunAt?.getTime() ?? null, row.intervalSec, now);
  const result = await countLogs({ resourceId: row.resourceId, text: row.text, level: row.level as LogLevelFilter, source: row.source }, window);
  const alert = readLogAlert(row.alert);
  const failed = result.error !== null;
  if (!failed) await writeFrame(logMetricSeries(row.id), now, { count: result.count, per_min: perMinute(result.count, window) }).catch((error) => log('log metric was not stored', error));
  const breaches = failed ? row.breaches : nextBreaches(alert, result.count, row.breaches);
  await prisma.logMetric.update({ where: { id: row.id }, data: { lastRunAt: new Date(now), lastCount: failed ? row.lastCount : result.count, lastTruncated: result.truncated, lastError: result.error, breaches } });
  if (!failed) {
    const context = await scope(row);
    const hits =
      alert && breaches >= alert.forRuns && breached(alert, result.count)
        ? [
            {
              ruleKey: 'logmetric.threshold',
              subject: row.id,
              severity: alert.severity,
              params: { metric: row.name, count: result.count, op: alert.op, threshold: alert.threshold, minutes: Math.round((window.to - window.from) / 60_000) },
              evidence: { text: row.text, level: row.level, source: row.source, truncated: result.truncated, samples: result.samples },
            },
          ]
        : [];
    await reconcileScope({ projectId: row.projectId, ...context, source: 'logmetric', scopeKey: logMetricSeries(row.id), resourceId: row.resourceId, hits });
  }
  return result;
}

export async function logMetricTick(now = Date.now()): Promise<void> {
  const rows = await prisma.logMetric.findMany({ where: { enabled: true }, orderBy: { lastRunAt: { sort: 'asc', nulls: 'first' } } });
  for (const row of rows) {
    const last = row.lastRunAt?.getTime() ?? null;
    if (running.has(row.id) || (last !== null && now - last < row.intervalSec * 1000 - 500)) continue;
    running.add(row.id);
    try {
      await runLogMetric(row, now);
    } catch (error) {
      log(`log metric ${row.name} failed`, error);
    } finally {
      running.delete(row.id);
    }
  }
}

async function readableResource(projectId: string, resourceId: string): Promise<void> {
  const resource = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { kind: true, config: true } });
  if (!resource) throw new LogMetricError('logMetric.error.resource');
  if (!logsReadable({ kind: resource.kind as Parameters<typeof logsReadable>[0]['kind'], config: resource.config })) throw new LogMetricError('logMetric.error.noLogs');
}

export async function clearLogMetricFindings(row: LogMetric): Promise<void> {
  const context = await scope(row);
  await clearScope({ projectId: row.projectId, ...context, source: 'logmetric', scopeKey: logMetricSeries(row.id), resourceId: row.resourceId });
}

export async function saveLogMetric(projectId: string, id: string | null, input: LogMetricInput): Promise<LogMetric> {
  await readableResource(projectId, input.resourceId);
  const current = id ? await prisma.logMetric.findFirst({ where: { id, projectId } }) : null;
  if (id && !current) throw new LogMetricError('logMetric.error.missing');
  const data = {
    name: input.name,
    resourceId: input.resourceId,
    text: input.text,
    level: input.level,
    source: input.source,
    intervalSec: input.intervalSec,
    alert: input.alert ? (input.alert as Prisma.InputJsonValue) : Prisma.DbNull,
    enabled: input.enabled,
  };
  if (!current) return prisma.logMetric.create({ data: { ...data, projectId } });
  const reshaped = current.resourceId !== input.resourceId || current.text !== input.text || current.level !== input.level || current.source !== input.source || JSON.stringify(current.alert ?? null) !== JSON.stringify(input.alert);
  const saved = await prisma.logMetric.update({ where: { id: current.id }, data: { ...data, ...(reshaped ? { breaches: 0 } : {}) } });
  if (!input.enabled || reshaped) await clearLogMetricFindings(current);
  return saved;
}

export async function setLogMetricEnabled(projectId: string, id: string, enabled: boolean): Promise<LogMetric> {
  const row = await prisma.logMetric.findFirst({ where: { id, projectId } });
  if (!row) throw new LogMetricError('logMetric.error.missing');
  const saved = await prisma.logMetric.update({ where: { id }, data: { enabled, ...(enabled ? {} : { breaches: 0 }) } });
  if (!enabled) await clearLogMetricFindings(row);
  return saved;
}

export async function deleteLogMetric(projectId: string, id: string): Promise<LogMetric> {
  const row = await prisma.logMetric.findFirst({ where: { id, projectId } });
  if (!row) throw new LogMetricError('logMetric.error.missing');
  const series = logMetricSeries(id);
  const slos = await prisma.slo.findMany({ where: { projectId }, select: { indicator: true } });
  if (slos.some((slo) => JSON.stringify(slo.indicator).includes(`"${series}"`))) throw new LogMetricError('logMetric.error.inUse');
  await clearLogMetricFindings(row);
  await prisma.logMetric.delete({ where: { id } });
  await deleteResourceMetrics([series]).catch(() => undefined);
  return row;
}

export async function runLogMetricNow(projectId: string, id: string): Promise<LogCount> {
  const row = await prisma.logMetric.findFirst({ where: { id, projectId } });
  if (!row) throw new LogMetricError('logMetric.error.missing');
  return runLogMetric(row);
}

export async function testLogMetric(projectId: string, input: LogMetricInput, now = Date.now()): Promise<LogCount> {
  await readableResource(projectId, input.resourceId);
  return countLogs(input, { from: now - input.intervalSec * 1000, to: now });
}

export interface LogMetricRow {
  id: string;
  name: string;
  resourceId: string;
  resourceName: string;
  text: string;
  level: string;
  source: string;
  intervalSec: number;
  alert: ReturnType<typeof readLogAlert>;
  enabled: boolean;
  breaches: number;
  lastRunAt: number | null;
  lastCount: number | null;
  lastTruncated: boolean;
  lastError: string | null;
  history: { at: number; value: number }[];
}

export async function logMetricRows(projectId: string, now = Date.now()): Promise<LogMetricRow[]> {
  const rows = await prisma.logMetric.findMany({ where: { projectId }, include: { resource: { select: { name: true } } }, orderBy: { name: 'asc' } });
  return Promise.all(
    rows.map(async (row) => {
      const read = await readWindow(logMetricSeries(row.id), ['count'], { from: now - 86_400_000, to: now, tier: '1m', bucketSec: Math.max(300, row.intervalSec) }).catch(() => null);
      return {
        id: row.id,
        name: row.name,
        resourceId: row.resourceId,
        resourceName: row.resource.name,
        text: row.text,
        level: row.level,
        source: row.source,
        intervalSec: row.intervalSec,
        alert: readLogAlert(row.alert),
        enabled: row.enabled,
        breaches: row.breaches,
        lastRunAt: row.lastRunAt?.getTime() ?? null,
        lastCount: row.lastCount,
        lastTruncated: row.lastTruncated,
        lastError: row.lastError,
        history: (read?.series.count ?? []).map((point) => ({ at: point.at, value: point.avg })),
      };
    }),
  );
}

export async function logReadableResources(projectId: string): Promise<{ id: string; name: string }[]> {
  const rows = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, config: true }, orderBy: { name: 'asc' } });
  return rows.filter((row) => logsReadable({ kind: row.kind as Parameters<typeof logsReadable>[0]['kind'], config: row.config })).map((row) => ({ id: row.id, name: row.name }));
}
