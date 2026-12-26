import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import type { DashboardRange, QueryDefinition } from '@/core/dashboards/model';
import type { ComputedError, KeySuggestion, PartNote } from '@/core/dashboards/combine';
import { PRIMARY_ALIAS, checkSources, combineTables, suggestKeys } from '@/core/dashboards/combine';
import type { QueryTable, QueryWindow } from '@/core/dashboards/query';
import { REFRESH_SECONDS, fillWindow, queryWindow, tableOf } from '@/core/dashboards/query';
import { explorerFeature, explorerQuery } from '@/core/explorer/catalog';
import { RANGES } from '@/core/metrics/tiers';
import { audit } from '@/services/audit/log';
import { runExplorer } from '@/services/explorer/run';
import { getResource } from '@/services/resources/repo';

export interface QueryRun {
  table: QueryTable;
  ms: number;
  ranAt: number;
  ranOn: string[];
  failures: { member: string; error: string }[];
  cached: boolean;
  window: QueryWindow;
  parts?: PartInfo[];
  computedErrors?: ComputedError[];
}

export interface PartInfo {
  alias: string;
  columns: string[];
  rows: number;
  ms: number;
  note: PartNote | null;
  suggestions: KeySuggestion[];
}

const CACHE_LIMIT = 300;
const AUDIT_LIMIT = 5_000;
const MIN_CACHE_MS = 60_000;
const AUDIT_EVERY_MS = 3_600_000;
const results = new Map<string, { at: number; run: Omit<SourceRun, 'cached'> }>();
const audited = new Map<string, number>();

function remember<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next();
    if (oldest.done) break;
    map.delete(oldest.value);
  }
}

export function forgetQueryRuns(): void {
  results.clear();
  audited.clear();
}

interface SourceSpec {
  alias: string;
  resourceId: string;
  query: string;
  params: Record<string, string>;
  member: string | null;
}

type SourceRun = { table: QueryTable; ms: number; ranOn: string[]; failures: { member: string; error: string }[]; cached: boolean };

async function runSource(input: {
  projectId: string;
  source: SourceSpec;
  refresh: QueryDefinition['refresh'];
  window: QueryWindow;
  fresh: boolean;
  user: { id: string; access: Access };
  now: number;
}): Promise<SourceRun | { error: string; status: number }> {
  const { source, user, now, window } = input;
  const resource = await getResource(source.resourceId);
  if (!resource || resource.projectId !== input.projectId) return { error: 'explorer.error.missing', status: 404 };
  const query = explorerQuery(source.query);
  if (!query) return { error: 'explorer.error.unknown', status: 400 };
  if (!allows(user.access, explorerFeature(query))) return { error: 'explorer.error.permission', status: 403 };
  const params = fillWindow(source.params, window);
  const key = JSON.stringify([resource.id, query.id, params, source.member]);
  const note = async () => {
    if (!query.audit) return;
    const mark = JSON.stringify([user.id, resource.id, query.id, source.params, source.member]);
    const last = audited.get(mark);
    if (last !== undefined && now - last < AUDIT_EVERY_MS) return;
    remember(audited, mark, now, AUDIT_LIMIT);
    await audit('explorer.read', { resource: resource.name, query: query.id, params: source.params, member: source.member, via: 'dashboard' }, { projectId: resource.projectId, userId: user.id });
  };
  const hit = results.get(key);
  if (hit && !input.fresh && now - hit.at < Math.max(MIN_CACHE_MS, REFRESH_SECONDS[input.refresh] * 1000)) {
    await note();
    return { ...hit.run, cached: true };
  }
  const outcome = await runExplorer({ resourceId: resource.id, query: query.id, params, member: source.member, user, audit: false });
  if ('error' in outcome) return outcome;
  await note();
  const run = { table: tableOf(outcome.result), ms: outcome.ms, ranOn: outcome.ranOn, failures: outcome.failures };
  remember(results, key, { at: now, run }, CACHE_LIMIT);
  return { ...run, cached: false };
}

export async function runWidgetQuery(input: {
  projectId: string;
  definition: QueryDefinition;
  range: DashboardRange;
  window?: QueryWindow | null;
  fresh: boolean;
  user: { id: string; access: Access };
  now?: number;
}): Promise<QueryRun | { error: string; status: number; source?: string }> {
  const { definition, user } = input;
  const extra = definition.sources ?? [];
  const primaryAlias = definition.alias ?? PRIMARY_ALIAS;
  const problem = checkSources(extra, primaryAlias);
  if (problem) return { error: problem, status: 400 };
  const now = input.now ?? Date.now();
  const window = input.window ?? queryWindow(RANGES[input.range].seconds, now);
  const specs: SourceSpec[] = [{ alias: primaryAlias, resourceId: definition.resourceId, query: definition.query, params: definition.params, member: definition.member }, ...extra];
  const runs = await Promise.all(specs.map((source) => runSource({ projectId: input.projectId, source, refresh: definition.refresh, window, fresh: input.fresh, user, now })));
  const failed = runs.findIndex((run) => 'error' in run);
  if (failed >= 0) {
    const run = runs[failed] as { error: string; status: number };
    return extra.length ? { ...run, source: specs[failed].alias } : run;
  }
  const done = runs as SourceRun[];
  const ranOn = [...new Set(done.flatMap((run) => run.ranOn))];
  const failures = done.flatMap((run, index) => run.failures.map((failure) => (extra.length ? { ...failure, member: `${specs[index].alias} · ${failure.member}` } : failure)));
  const cached = done.every((run) => run.cached);
  if (!extra.length && !(definition.computed ?? []).length) {
    return { table: done[0].table, ms: done[0].ms, ranAt: now, ranOn, failures, cached, window, parts: [], computedErrors: [] };
  }
  const parts = done.map((run, index) => ({ alias: specs[index].alias, table: run.table, source: index === 0 ? null : extra[index - 1] }));
  const combined = combineTables(parts, definition.combine ?? 'join', definition.computed ?? []);
  const infos: PartInfo[] = parts.map((part, index) => {
    const note = combined.notes.find((item) => item.alias === part.alias) ?? null;
    const wantsKeys = index > 0 && (definition.combine ?? 'join') === 'join' && Boolean(note?.needsKeys || note?.missingKeys.length);
    return {
      alias: part.alias,
      columns: part.table.columns.map((column) => column.key),
      rows: part.table.rows.length,
      ms: done[index].ms,
      note,
      suggestions: wantsKeys ? suggestKeys(parts[0].table, part.table) : [],
    };
  });
  return { table: combined.table, ms: Math.max(...done.map((run) => run.ms)), ranAt: now, ranOn, failures, cached, window, parts: infos, computedErrors: combined.computedErrors };
}
