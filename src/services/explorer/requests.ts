import type { ExplorerResult } from '@/core/explorer/catalog';
import type { AccessHit } from '@/core/web/access-log';
import { routeOf } from '@/core/web/access-log';
import { classifyAgent } from '@/core/web/agents';
import { classOf, HIT_CLASSES, statusTimeline, tallyBy, topAgents, topRoutes } from '@/core/web/traffic';
import type { Reachable } from '@/services/hosts/access';
import type { WebLog } from '@/services/weblogs/read';
import { readWebLog } from '@/services/weblogs/read';

async function hitsOf(target: Reachable, minutes: number): Promise<WebLog> {
  const to = Date.now();
  const log = await readWebLog(target.resource, { from: to - minutes * 60_000, to });
  if (log.error) throw new Error(log.error);
  return log;
}

function noteOf(log: WebLog): string | undefined {
  if (log.hits.length) return log.truncated ? 'explorer.note.requestsCut' : undefined;
  return log.lines ? 'explorer.note.noRequests' : 'explorer.note.noLines';
}

function only(hits: AccessHit[], status: string | undefined): AccessHit[] {
  return !status || status === 'all' ? hits : hits.filter((hit) => classOf(hit.status) === status);
}

export async function requestQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const minutes = Number(params.minutes ?? 60);
  const limit = Number(params.limit ?? 100);
  const log = await hitsOf(target, minutes);
  const base = { type: 'table' as const, truncated: log.truncated, note: noteOf(log) };
  const hits = only(log.hits, params.status);
  switch (id) {
    case 'req.recent': {
      const path = params.path?.trim() ?? '';
      const client = params.client?.trim() ?? '';
      const found = hits.filter((hit) => (!path || hit.path.includes(path) || routeOf(hit.path) === path || `${hit.method} ${routeOf(hit.path)}` === path) && (!client || hit.ip === client)).sort((a, b) => b.at - a.at);
      return {
        ...base,
        columns: [{ key: 'time', unit: 'time' }, { key: 'method', unit: 'code' }, { key: 'path', unit: 'code' }, { key: 'status', unit: 'code' }, { key: 'duration', unit: 'ms' }, { key: 'size', unit: 'bytes' }, { key: 'client', unit: 'code' }, { key: 'agent' }, { key: 'referer' }, { key: 'host', unit: 'code' }],
        rows: found.slice(0, limit).map((hit) => ({ time: hit.at, method: hit.method, path: hit.path, status: hit.status, duration: hit.ms, size: hit.bytes, client: hit.ip, agent: hit.agent, referer: hit.referer, host: hit.host })),
        truncated: base.truncated || found.length > limit,
      };
    }
    case 'req.paths':
      return {
        ...base,
        columns: [{ key: 'method', unit: 'code' }, { key: 'path', unit: 'code' }, { key: 'requests', unit: 'number' }, { key: '5xx', unit: 'number' }, { key: '4xx', unit: 'number' }, { key: 'mean_ms', unit: 'ms' }, { key: 'size', unit: 'bytes' }, { key: 'last', unit: 'time' }],
        rows: topRoutes(hits)
          .slice(0, limit)
          .map((row) => ({ method: row.method, path: row.route, requests: row.requests, '5xx': row.errors, '4xx': row.denied, mean_ms: row.meanMs, size: row.bytes, last: row.lastAt })),
      };
    case 'req.clients': {
      const agents = new Map<string, Set<string>>();
      for (const hit of hits) if (hit.ip) agents.set(hit.ip, (agents.get(hit.ip) ?? new Set()).add(classifyAgent(hit.agent).name));
      return {
        ...base,
        columns: [{ key: 'client', unit: 'code' }, { key: 'requests', unit: 'number' }, { key: '5xx', unit: 'number' }, { key: '4xx', unit: 'number' }, { key: 'mean_ms', unit: 'ms' }, { key: 'size', unit: 'bytes' }, { key: 'agents' }, { key: 'last', unit: 'time' }],
        rows: tallyBy(hits, (hit) => hit.ip)
          .slice(0, limit)
          .map((row) => ({ client: row.key, requests: row.requests, '5xx': row.errors, '4xx': row.denied, mean_ms: row.meanMs, size: row.bytes, agents: [...(agents.get(row.key) ?? [])].filter(Boolean).slice(0, 5).join(', '), last: row.lastAt })),
      };
    }
    case 'req.agents':
      return {
        ...base,
        columns: [{ key: 'kind' }, { key: 'name' }, { key: 'requests', unit: 'number' }, { key: '5xx', unit: 'number' }, { key: '4xx', unit: 'number' }, { key: 'last', unit: 'time' }],
        rows: topAgents(hits)
          .slice(0, limit)
          .map((row) => ({ kind: row.kind, name: row.name, requests: row.requests, '5xx': row.errors, '4xx': row.denied, last: row.lastAt })),
      };
    case 'req.statuses':
      return {
        ...base,
        columns: [{ key: 'from', unit: 'time' }, ...HIT_CLASSES.map((key) => ({ key, unit: 'number' as const })), { key: 'total', unit: 'number' }],
        rows: statusTimeline(hits, log.from, log.to).map((row) => ({ from: row.at, ...row.byClass, total: HIT_CLASSES.reduce((sum, key) => sum + row.byClass[key], 0) })),
      };
    default:
      throw new Error(`Unknown request query ${id}`);
  }
}
