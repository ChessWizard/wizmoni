import type { Percentiles } from '../metrics/percentiles';
import { percentilesOf } from '../metrics/percentiles';
import type { AccessHit } from './access-log';
import { routeOf } from './access-log';
import type { AgentKind } from './agents';
import { classifyAgent } from './agents';

export const HIT_CLASSES = ['2xx', '3xx', '4xx', '5xx'] as const;
export type HitClass = (typeof HIT_CLASSES)[number];

export function classOf(status: number): HitClass {
  return status >= 500 ? '5xx' : status >= 400 ? '4xx' : status >= 300 ? '3xx' : '2xx';
}

export interface Tally {
  key: string;
  requests: number;
  errors: number;
  denied: number;
  bytes: number;
  meanMs: number | null;
  lastAt: number;
}

export interface TrafficSummary {
  requests: number;
  byClass: Record<HitClass, number>;
  bytes: number;
  clients: number;
  latency: Percentiles;
  meanMs: number | null;
}

export function summarizeHits(hits: readonly AccessHit[]): TrafficSummary {
  const byClass: Record<HitClass, number> = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  const clients = new Set<string>();
  const times: number[] = [];
  let bytes = 0;
  for (const item of hits) {
    byClass[classOf(item.status)] += 1;
    if (item.ip) clients.add(item.ip);
    if (item.ms !== null) times.push(item.ms);
    bytes += item.bytes ?? 0;
  }
  return { requests: hits.length, byClass, bytes, clients: clients.size, latency: percentilesOf(times), meanMs: times.length ? times.reduce((total, value) => total + value, 0) / times.length : null };
}

export function tallyBy(hits: readonly AccessHit[], keyOf: (hit: AccessHit) => string | null): Tally[] {
  const groups = new Map<string, { requests: number; errors: number; denied: number; bytes: number; ms: number; timed: number; lastAt: number }>();
  for (const item of hits) {
    const key = keyOf(item);
    if (key === null) continue;
    const group = groups.get(key) ?? { requests: 0, errors: 0, denied: 0, bytes: 0, ms: 0, timed: 0, lastAt: 0 };
    group.requests += 1;
    if (item.status >= 500) group.errors += 1;
    else if (item.status >= 400) group.denied += 1;
    group.bytes += item.bytes ?? 0;
    if (item.ms !== null) {
      group.ms += item.ms;
      group.timed += 1;
    }
    group.lastAt = Math.max(group.lastAt, item.at);
    groups.set(key, group);
  }
  return [...groups].map(([key, { ms, timed, ...group }]) => ({ key, ...group, meanMs: timed ? ms / timed : null })).sort((a, b) => b.requests - a.requests || a.key.localeCompare(b.key));
}

export function topRoutes(hits: readonly AccessHit[]): (Tally & { method: string; route: string })[] {
  return tallyBy(hits, (item) => `${item.method || '?'} ${routeOf(item.path)}`).map((row) => ({ ...row, method: row.key.slice(0, row.key.indexOf(' ')), route: row.key.slice(row.key.indexOf(' ') + 1) }));
}

export function topAgents(hits: readonly AccessHit[]): (Tally & { kind: AgentKind; name: string })[] {
  return tallyBy(hits, (item) => {
    const agent = classifyAgent(item.agent);
    return `${agent.kind}\u0000${agent.name}`;
  }).map((row) => {
    const [kind, name] = row.key.split('\u0000');
    return { ...row, kind: kind as AgentKind, name };
  });
}

export function statusTimeline(hits: readonly AccessHit[], from: number, to: number, buckets = 60): { at: number; byClass: Record<HitClass, number> }[] {
  const width = Math.max(1_000, Math.ceil((to - from) / buckets));
  const rows = Array.from({ length: Math.max(1, Math.ceil((to - from) / width)) }, (_item, index) => ({ at: from + index * width, byClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 } as Record<HitClass, number> }));
  for (const item of hits) {
    const row = rows[Math.floor((item.at - from) / width)];
    if (row) row.byClass[classOf(item.status)] += 1;
  }
  return rows;
}
