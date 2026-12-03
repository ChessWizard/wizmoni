import type { DigestWindow, HistoryQuery, Point, WindowStats } from '@/core/claude/history';
import { DIGEST_KEYS, DIGEST_POINTS, DIGEST_WINDOWS, HISTORY_TOOLS, METRIC_NAMING, compact, historyQuerySchema, listMetricsSchema, minuteOf, queryWindow, windowSpanMs, windowStats } from '@/core/claude/history';
import { describeError } from '@/core/format/errors';
import { windowPlan } from '@/core/metrics/tiers';
import { isResourceKind } from '@/core/resources/kinds';
import { listRelations } from '@/services/relations/repo';
import { listResources } from '@/services/resources/repo';
import { firstRecordAt, latestKeys, readWindow } from '@/services/metrics/store';
import type { ChatTools } from './engines';

/**
 * The collected history, read for Claude. `historyDigest` summarises every resource for the
 * context of a question or an analysis; `listMetrics` and `queryHistory` answer the tools
 * Claude may call in a conversation. Everything is read from the metric store's tiers and
 * nothing is copied anywhere.
 */
export interface HistoryDigest {
  note: string;
  columns: ['avg', 'min', 'max', 'last', 'peakAt'];
  resources: {
    name: string;
    kind: string;
    since: string | null;
    metrics: Record<string, Partial<Record<DigestWindow, WindowStats>>>;
  }[];
}

const DIGEST_TTL_MS = 60_000;
const digestCache = new Map<string, { at: number; digest: HistoryDigest }>();

/** The whole project's history in a few numbers per metric; kept for a minute, since a conversation asks several questions in a row. */
export async function historyDigest(projectId: string, now = Date.now()): Promise<HistoryDigest> {
  const cached = digestCache.get(projectId);
  if (cached && now - cached.at < DIGEST_TTL_MS) return cached.digest;
  const resources = (await listResources(projectId)).filter((resource) => resource.enabled && isResourceKind(resource.kind));
  const blocks = await Promise.all(
    resources.map(async (resource) => {
      const keys = DIGEST_KEYS[resource.kind as keyof typeof DIGEST_KEYS] ?? [];
      const firstAt = await firstRecordAt(resource.id);
      const metrics: HistoryDigest['resources'][number]['metrics'] = {};
      if (firstAt !== null && keys.length) {
        for (const window of DIGEST_WINDOWS) {
          const span = windowSpanMs(window, firstAt, now);
          if (span === null) continue;
          const from = Math.max(now - span, firstAt);
          const read = await readWindow(resource.id, keys, { from, to: now, ...windowPlan(now - from, DIGEST_POINTS) });
          for (const key of keys) {
            const stats = windowStats(read.series[key] ?? []);
            if (stats) (metrics[key] ??= {})[window] = stats;
          }
          if (window !== 'all' && now - span <= firstAt) break;
        }
      }
      return { name: resource.name, kind: resource.kind, since: firstAt === null ? null : new Date(firstAt).toISOString(), metrics };
    }),
  );
  const digest: HistoryDigest = {
    note: `Summaries of the history wizmoni has stored for each resource, per window (24h, 7d, 30d, all = since the first record): average, lowest, highest, latest bucket average, and the minute of the peak (UTC). A window is left out where it would repeat a shorter one because the history is not that long yet. ${METRIC_NAMING}`,
    columns: ['avg', 'min', 'max', 'last', 'peakAt'],
    resources: blocks,
  };
  digestCache.set(projectId, { at: now, digest });
  return digest;
}

async function findResource(projectId: string, name: string) {
  const resources = await listResources(projectId);
  const wanted = name.trim().toLowerCase();
  return resources.find((resource) => resource.name.toLowerCase() === wanted || resource.id === name.trim()) ?? null;
}

async function relationLegend(projectId: string): Promise<Record<string, string>> {
  const [resources, relations] = await Promise.all([listResources(projectId), listRelations(projectId)]);
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  return Object.fromEntries(
    relations.map((relation) => {
      const config = (relation.config ?? {}) as { stream?: string; consumer?: string; subject?: string };
      const target = [config.stream, config.consumer ?? config.subject].filter(Boolean).join('/');
      return [relation.id, `${names.get(relation.fromId) ?? '?'} ${relation.kind} ${names.get(relation.toId) ?? '?'}${target ? ` (${target})` : ''}`];
    }),
  );
}

export async function listMetrics(projectId: string, resourceName: string): Promise<{ content: string; isError?: boolean }> {
  const resource = await findResource(projectId, resourceName);
  if (!resource) return { content: `No resource named "${resourceName}" in this project.`, isError: true };
  const [keys, firstAt, legend] = await Promise.all([latestKeys(resource.id), firstRecordAt(resource.id), relationLegend(projectId)]);
  const used = Object.fromEntries(Object.entries(legend).filter(([id]) => keys.some((key) => key.includes(id))));
  return {
    content: JSON.stringify({
      resource: resource.name,
      kind: resource.kind,
      historySince: firstAt === null ? null : new Date(firstAt).toISOString(),
      metrics: keys,
      ...(Object.keys(used).length ? { relationIds: used } : {}),
      naming: METRIC_NAMING,
    }),
  };
}

export async function queryHistory(projectId: string, query: HistoryQuery, now = Date.now()): Promise<{ content: string; isError?: boolean; resource?: string }> {
  const resource = await findResource(projectId, query.resource);
  if (!resource) return { content: `No resource named "${query.resource}" in this project.`, isError: true };
  const firstAt = await firstRecordAt(resource.id);
  if (firstAt === null) return { content: `${resource.name} has no stored history yet.`, isError: true, resource: resource.name };
  const window = queryWindow(query, now, firstAt);
  if (!window) return { content: `Nothing is stored for ${resource.name} in that window; its history starts at ${new Date(firstAt).toISOString()}.`, isError: true, resource: resource.name };
  const plan = windowPlan(window.to - window.from, query.points ?? 120);
  const read = await readWindow(resource.id, query.metrics, { ...window, ...plan });
  const missing = query.metrics.filter((key) => !(read.series[key] ?? []).length);
  const result = {
    resource: resource.name,
    from: new Date(window.from).toISOString(),
    to: new Date(window.to).toISOString(),
    bucketSec: plan.bucketSec,
    tier: plan.tier,
    columns: ['time', 'avg', 'min', 'max'],
    metrics: Object.fromEntries(
      query.metrics
        .filter((key) => (read.series[key] ?? []).length)
        .map((key) => {
          const points = read.series[key] as Point[];
          return [key, { summary: windowStats(points), rows: points.map((point) => [minuteOf(point.at), compact(point.avg), compact(point.min), compact(point.max)]) }];
        }),
    ),
    ...(missing.length ? { notStored: missing, hint: 'Call list_metrics for the names this resource stores.' } : {}),
  };
  return { content: JSON.stringify(result), resource: resource.name };
}

/** The history tools for one project's conversation: inputs validated, answers read from the store, failures returned to Claude as tool errors. */
export function historyTools(projectId: string): ChatTools {
  return {
    definitions: HISTORY_TOOLS,
    status: (name, input) => {
      const resource = typeof (input as { resource?: unknown })?.resource === 'string' ? (input as { resource: string }).resource : '';
      return `${name === 'list_metrics' ? 'history.list' : 'history.read'}:${resource}`;
    },
    run: async (name, input) => {
      try {
        if (name === 'list_metrics') {
          const parsed = listMetricsSchema.safeParse(input);
          if (!parsed.success) return { content: `Invalid input: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`, isError: true };
          return await listMetrics(projectId, parsed.data.resource);
        }
        if (name === 'metric_history') {
          const parsed = historyQuerySchema.safeParse(input);
          if (!parsed.success) return { content: `Invalid input: ${parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`, isError: true };
          return await queryHistory(projectId, parsed.data);
        }
        return { content: `Unknown tool ${name}.`, isError: true };
      } catch (error) {
        return { content: `The history could not be read: ${describeError(error)}`, isError: true };
      }
    },
  };
}
