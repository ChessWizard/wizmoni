import type { ResourceKind } from '@/core/resources/kinds';
import { isResourceKind } from '@/core/resources/kinds';
import { PRIMARY_ALIAS } from './combine';
import type { DashboardSources, Widget, WidgetKind } from './model';
import { DEFAULT_SIZE, PLAIN_CHART, PLAIN_LIST, STARTER_KEYS, STARTER_STATS } from './model';
import { RANK_ROWS } from './query';
import { NO_TOOLS } from './table';

/** The query a resource of this kind is asked until another one is chosen. */
export const DEFAULT_QUERY: Record<string, string> = { postgres: 'pg.sql', clickhouse: 'ch.sql', nats: 'nats.streams', redis: 'redis.info' };

function queriedFirst({ resources }: Pick<DashboardSources, 'resources'>): { id: string; kind: string } | null {
  return resources.find((item) => item.kind === 'postgres' || item.kind === 'clickhouse') ?? resources[0] ?? null;
}

function mostCommonKind({ resources }: Pick<DashboardSources, 'resources'>): ResourceKind {
  const counts = new Map<ResourceKind, number>();
  for (const { kind } of resources) if (isResourceKind(kind)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'api';
}

/** The metrics a chart about a resource of this kind starts with. */
export function starterKeys(kind: string): string[] {
  return isResourceKind(kind) ? STARTER_KEYS[kind] : [];
}

/** The metric a single value of a resource of this kind starts with, and its limits. */
export function starterValue(kind: string): { key: string; warn: number | null; crit: number | null; direction: 'above' } {
  const stat = isResourceKind(kind) ? STARTER_STATS[kind] : undefined;
  return { ...(stat ?? { key: starterKeys(kind)[0] ?? '', warn: null, crit: null }), direction: 'above' };
}

/** What changes when a widget turns to another resource: its metric stays as long as both are of the same kind. */
export function forResource<T extends object>({ resources }: Pick<DashboardSources, 'resources'>, from: string, to: string, starter: (kind: string) => T): { resourceId: string } | ({ resourceId: string } & T) {
  const kindOf = (id: string) => resources.find((resource) => resource.id === id)?.kind ?? '';
  const kind = kindOf(to);
  return kind && kind === kindOf(from) ? { resourceId: to } : { resourceId: to, ...starter(kind) };
}

/** The settings a new widget of a kind starts with; some still need a choice before they are valid. */
export function blankWidget(kind: WidgetKind, id: string, sources: DashboardSources): Widget {
  const base = { id, title: '', ...DEFAULT_SIZE[kind] };
  const { id: resourceId = '', kind: resourceKind = '' } = sources.resources[0] ?? {};
  const free = { warn: null, crit: null, direction: 'above' } as const;
  switch (kind) {
    case 'metric':
      return { ...base, kind, resourceId, keys: starterKeys(resourceKind), ...PLAIN_CHART };
    case 'stat':
      return { ...base, kind, resourceId, aggregate: 'last', compare: false, ...starterValue(resourceKind) };
    case 'gauge':
      return { ...base, kind, resourceId, aggregate: 'last', min: 0, max: null, ...starterValue(resourceKind) };
    case 'ranking': {
      const ranked = mostCommonKind(sources);
      return { ...base, kind, resourceKind: ranked, key: starterValue(ranked).key, resourceIds: [], aggregate: 'avg', order: 'desc', limit: RANK_ROWS.default };
    }
    case 'heatmap':
      return { ...base, kind, resourceId, key: starterKeys(resourceKind)[0] ?? '', aggregate: 'avg', days: 28, layout: 'week' };
    case 'resources':
      return { ...base, kind, resourceIds: [], search: false };
    case 'states':
      return { ...base, kind, scope: 'all', resourceIds: [], checkIds: [] };
    case 'check':
      return { ...base, kind, checkId: sources.checks[0]?.id ?? '' };
    case 'slo':
      return { ...base, kind, sloId: sources.slos[0]?.id ?? '' };
    case 'findings':
      return { ...base, kind, resourceId: null, severity: 'all', ...PLAIN_LIST };
    case 'incidents':
      return { ...base, kind, scope: 'active', ...PLAIN_LIST };
    case 'oncall':
      return { ...base, kind, scheduleIds: [] };
    case 'deploys':
      return { ...base, kind, resourceId: null, ...PLAIN_LIST };
    case 'pipelines':
      return { ...base, kind, filter: 'all', ...PLAIN_LIST };
    case 'security':
      return { ...base, kind, resourceId: null };
    case 'certificates':
      return { ...base, kind, days: 60, ...PLAIN_LIST };
    case 'costs':
      return { ...base, kind, period: '30d', groupBy: 'resource', metric: 'net' };
    case 'budget':
      return { ...base, kind, budgetId: sources.budgets[0]?.id ?? '' };
    case 'text':
      return { ...base, kind, markdown: '' };
    case 'query': {
      const first = queriedFirst(sources);
      return {
        ...base,
        kind,
        resourceId: first?.id ?? '',
        query: DEFAULT_QUERY[first?.kind ?? ''] ?? '',
        params: {},
        member: null,
        alias: PRIMARY_ALIAS,
        sources: [],
        combine: 'join',
        computed: [],
        refresh: '5m',
        view: 'table',
        columns: [],
        wrap: false,
        x: null,
        y: [],
        split: null,
        aggregate: 'first',
        unit: 'auto',
        min: 0,
        max: null,
        ...free,
        top: RANK_ROWS.default,
        order: 'desc',
        tools: NO_TOOLS,
      };
    }
  }
}
