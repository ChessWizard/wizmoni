import type { Role } from '@/core/auth/roles';
import { can } from '@/core/auth/roles';
import type { DashboardRange, QueryDefinition } from '@/core/dashboards/model';
import type { QueryTable, QueryWindow } from '@/core/dashboards/query';
import { REFRESH_SECONDS, fillWindow, queryWindow, tableOf } from '@/core/dashboards/query';
import { explorerQuery } from '@/core/explorer/catalog';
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
}

const CACHE_LIMIT = 300;
const AUDIT_LIMIT = 5_000;
const MIN_CACHE_MS = 60_000;
const AUDIT_EVERY_MS = 3_600_000;
const results = new Map<string, { at: number; run: Omit<QueryRun, 'cached'> }>();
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

export async function runWidgetQuery(input: {
  projectId: string;
  definition: QueryDefinition;
  range: DashboardRange;
  window?: QueryWindow | null;
  fresh: boolean;
  user: { id: string; role: Role };
  now?: number;
}): Promise<QueryRun | { error: string; status: number }> {
  const { definition, user } = input;
  const resource = await getResource(definition.resourceId);
  if (!resource || resource.projectId !== input.projectId) return { error: 'explorer.error.missing', status: 404 };
  const query = explorerQuery(definition.query);
  if (!query) return { error: 'explorer.error.unknown', status: 400 };
  if (!can(user.role, query.permission)) return { error: 'explorer.error.permission', status: 403 };
  const now = input.now ?? Date.now();
  const window = input.window ?? queryWindow(RANGES[input.range].seconds, now);
  const params = fillWindow(definition.params, window);
  const key = JSON.stringify([resource.id, query.id, params, definition.member]);
  const note = async () => {
    if (!query.audit) return;
    const mark = JSON.stringify([user.id, resource.id, query.id, definition.params, definition.member]);
    const last = audited.get(mark);
    if (last !== undefined && now - last < AUDIT_EVERY_MS) return;
    remember(audited, mark, now, AUDIT_LIMIT);
    await audit('explorer.read', { resource: resource.name, query: query.id, params: definition.params, member: definition.member, via: 'dashboard' }, { projectId: resource.projectId, userId: user.id });
  };
  const hit = results.get(key);
  if (hit && !input.fresh && now - hit.at < Math.max(MIN_CACHE_MS, REFRESH_SECONDS[definition.refresh] * 1000)) {
    await note();
    return { ...hit.run, cached: true };
  }
  const outcome = await runExplorer({ resourceId: resource.id, query: query.id, params, member: definition.member, user, audit: false });
  if ('error' in outcome) return outcome;
  await note();
  const run = { table: tableOf(outcome.result), ms: outcome.ms, ranAt: now, ranOn: outcome.ranOn, failures: outcome.failures, window };
  remember(results, key, { at: now, run }, CACHE_LIMIT);
  return { ...run, cached: false };
}
