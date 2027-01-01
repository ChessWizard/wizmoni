import type { Access } from '@/core/auth/claims';
import { allows } from '@/core/auth/claims';
import type { ExplorerContext, ExplorerResult, QueryDef } from '@/core/explorer/catalog';
import { checkParams, contextOf, explorerFeature, explorerQuery, queriesFor, queryHost } from '@/core/explorer/catalog';
import { hostReady } from '@/core/hosts/target';
import type { RedisConfig } from '@/core/resources/kinds';
import { effectiveKind } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import type { Reachable } from '@/services/hosts/access';
import { reachableTargets } from '@/services/hosts/access';
import type { PlatformInfo } from '@/core/workers/derive';
import { peekLive } from '@/services/live/cache';
import { inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource } from '@/services/resources/repo';
import { clickhouseQuery } from './clickhouse';
import { postgresQuery } from './postgres';
import { natsMemberQuery, natsSharedQuery } from './nats';
import { platformQuery } from './platform';
import { proxyQuery } from './proxies';
import { redisQuery } from './redis';
import { requestQuery } from './requests';
import { webQuery } from './web';
import { zitadelQuery } from './zitadel';

/**
 * Run one explorer query: check that it applies to the resource and that the person may ask
 * it, fill and bound its parameters, run it on the resource — or on a cluster's members, one
 * or all of them, merged — and write reads of contents to the audit log.
 */
export function explorerContext(resource: ResourceRecord, targets: Reachable[]): ExplorerContext {
  return contextOf(effectiveKind(resource.kind, (resource.config as { memberKind?: string }).memberKind), resource.kind === 'cluster', targets);
}

/** A query definition without its test, as the browser gets it. */
export type QueryOffer = Omit<QueryDef, 'when'>;

export function offers(context: ExplorerContext): QueryOffer[] {
  return queriesFor(context).map(({ when: _when, ...rest }) => rest);
}

export interface ExplorerRun {
  result: ExplorerResult;
  ms: number;
  ranOn: string[];
  failures: { member: string; error: string }[];
}

function canRun(query: QueryDef, target: Reachable): boolean {
  const hosts = queryHost(query.id);
  if (hosts) return hosts.includes(target.host.type) && hostReady(target.host);
  if (query.id.startsWith('redis.')) return Boolean((target.config as RedisConfig).address);
  return true;
}

function runOn(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  if (id.startsWith('nats.')) return natsMemberQuery(id, target, params);
  if (id.startsWith('redis.')) return redisQuery(id, target, params);
  if (id.startsWith('ch.')) return clickhouseQuery(id, target, params);
  if (id.startsWith('pg.')) return postgresQuery(id, target, params);
  if (id.startsWith('zt.')) return zitadelQuery(id, target, params);
  if (id.startsWith('px.')) return proxyQuery(id, target, params);
  if (id.startsWith('web.')) return webQuery(id, target, params);
  if (id.startsWith('req.')) return requestQuery(id, target, params);
  return platformQuery(id, target, params);
}

function merge(results: { member: string; result: ExplorerResult }[]): ExplorerResult {
  if (results.length === 1) return results[0].result;
  const tables = results.filter((item) => item.result.type === 'table');
  if (tables.length === results.length) {
    const first = tables[0].result as Extract<ExplorerResult, { type: 'table' }>;
    const keys = new Set<string>();
    const columns = [{ key: 'member', unit: 'code' as const }];
    for (const { result } of tables) {
      for (const column of (result as typeof first).columns) {
        if (keys.has(column.key)) continue;
        keys.add(column.key);
        columns.push(column as (typeof columns)[number]);
      }
    }
    return {
      type: 'table',
      columns,
      rows: tables.flatMap(({ member, result }) => (result as typeof first).rows.map((row) => ({ member, ...row }))),
      truncated: tables.some(({ result }) => (result as typeof first).truncated),
      note: first.note,
    };
  }
  return { type: 'json', value: Object.fromEntries(results.map(({ member, result }) => [member, result.type === 'json' ? result.value : result.type === 'text' ? result.text : result])) };
}

function errorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /^(explorer|zitadel|weblog|proxy|web)\.error\.[a-z.]+$/i.test(message) ? message : describeError(error);
}

export async function runExplorer(input: {
  resourceId: string;
  query: string;
  params: Record<string, unknown>;
  member: string | null;
  user: { id: string; access: Access | null };
  audit?: boolean;
  allow?: (query: QueryDef) => boolean;
  via?: string;
}): Promise<ExplorerRun | { error: string; status: number }> {
  const resource = await getResource(input.resourceId);
  if (!resource) return { error: 'explorer.error.missing', status: 404 };
  const query = explorerQuery(input.query);
  if (!query) return { error: 'explorer.error.unknown', status: 400 };
  if (!(input.allow ? input.allow(query) : Boolean(input.user.access && allows(input.user.access, explorerFeature(query))))) return { error: 'explorer.error.permission', status: 403 };
  const targets = await reachableTargets(resource);
  if (!query.when(explorerContext(resource, targets))) return { error: 'explorer.error.unavailable', status: 400 };
  const checked = checkParams(query, input.params);
  if (!checked.ok) return { error: checked.error, status: 400 };
  const started = Date.now();
  if (query.audit && input.audit !== false) {
    await audit('explorer.read', { resource: resource.name, query: query.id, params: checked.params, member: input.member, ...(input.via ? { via: input.via } : {}) }, { projectId: resource.projectId, userId: input.user.id });
  }
  try {
    if (query.scope === 'shared') {
      const result = await inProject(resource.projectId, () => natsSharedQuery(query.id, targets, checked.params));
      return { result, ms: Date.now() - started, ranOn: targets.map((target) => target.name), failures: [] };
    }
    const runnable = targets.filter((target) => canRun(query, target) && (!input.member || target.id === input.member || target.name === input.member));
    if (!runnable.length) return { error: 'explorer.error.noMember', status: 400 };
    const settled = await Promise.allSettled(runnable.map((target) => inProject(resource.projectId, () => runOn(query.id, target, checked.params))));
    const results: { member: string; result: ExplorerResult }[] = [];
    const failures: { member: string; error: string }[] = [];
    settled.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') results.push({ member: runnable[index].name, result: outcome.value });
      else failures.push({ member: runnable[index].name, error: errorKey(outcome.reason) });
    });
    if (!results.length) return { error: failures[0]?.error ?? 'explorer.error.failed', status: 502 };
    return { result: merge(results), ms: Date.now() - started, ranOn: results.map((item) => item.member), failures };
  } catch (error) {
    return { error: errorKey(error), status: 502 };
  }
}

export interface ExplorerOffer {
  queries: QueryOffer[];
  members: { id: string; name: string; host: string }[];
  /** The containers or pods each of them runs as, by its id. */
  instances: Record<string, string[]>;
}

function instanceNames(id: string): string[] {
  const live = peekLive(id);
  const info = (live?.derived as { platformInfo?: PlatformInfo | null } | null | undefined)?.platformInfo ?? live?.place;
  return (info?.instanceList ?? []).map((instance) => instance.name);
}

/** The queries a resource offers and its members, for the explorer page. */
export async function explorerOffer(resourceId: string): Promise<ExplorerOffer | null> {
  const resource = await getResource(resourceId);
  if (!resource) return null;
  const targets = await reachableTargets(resource);
  return {
    queries: offers(explorerContext(resource, targets)),
    members: resource.kind === 'cluster' ? targets.map((target) => ({ id: target.id, name: target.name, host: target.host.type })) : [],
    instances: Object.fromEntries(targets.map((target) => [target.id, instanceNames(target.id)])),
  };
}
