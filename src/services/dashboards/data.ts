import type { Access } from '@/core/auth/claims';
import type { DashboardRange, DashboardSources, Widget } from '@/core/dashboards/model';
import { queryDefinitionSchema, widgetQueryOf, widgetRefs } from '@/core/dashboards/model';
import { describeError } from '@/core/format/errors';
import { relationName } from '@/core/metrics/catalog';
import type { QueryRun } from '@/services/dashboards/query';
import { runWidgetQuery } from '@/services/dashboards/query';
import type { WidgetData } from '@/services/dashboards/widgets';
import { widgetData } from '@/services/dashboards/widgets';
import { prisma } from '@/services/db/client';
import type { Tier } from '@/core/metrics/tiers';
import type { SeriesResult } from '@/services/metrics/store';
import { readWindow, series } from '@/services/metrics/store';

export type WidgetPayload = { kind: 'series'; series: SeriesResult } | { kind: 'data'; data: WidgetData } | { kind: 'query'; run: QueryRun } | { kind: 'text' } | { kind: 'error'; error: string };

async function ownResource(projectId: string, resourceId: string): Promise<boolean> {
  const row = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true } });
  return row !== null;
}

export interface PeriodRead {
  from: number;
  to: number;
  tier: Tier;
  bucketSec: number;
}

export async function widgetPayload(projectId: string, widget: Widget, range: DashboardRange, actor: { id: string; access: Access } | null, now = Date.now(), period: PeriodRead | null = null): Promise<WidgetPayload> {
  try {
    switch (widget.kind) {
      case 'text':
        return { kind: 'text' };
      case 'metric':
      case 'stat': {
        if (!(await ownResource(projectId, widget.resourceId))) return { kind: 'error', error: 'explorer.error.missing' };
        const keys = widget.kind === 'metric' ? widget.keys : [widget.key];
        return { kind: 'series', series: period ? { range, ...(await readWindow(widget.resourceId, keys, period)) } : await series(widget.resourceId, keys, range, now) };
      }
      case 'query': {
        if (!actor) return { kind: 'error', error: 'dashboards.share.error.owner' };
        const window = period ? { from: Math.floor(period.from / 1000), to: Math.floor(period.to / 1000) } : null;
        const run = await runWidgetQuery({ projectId, definition: queryDefinitionSchema.parse(widget), range, window, fresh: false, user: actor, now });
        return 'error' in run ? { kind: 'error', error: run.error } : { kind: 'query', run };
      }
      default: {
        const query = widgetQueryOf(widget);
        if (!query) return { kind: 'error', error: 'dashboards.error.widget' };
        return { kind: 'data', data: await widgetData(projectId, query, now, period) };
      }
    }
  } catch (error) {
    return { kind: 'error', error: describeError(error) };
  }
}

export async function dashboardSources(projectId: string, widgets?: readonly Widget[]): Promise<DashboardSources> {
  const refs = widgets ? widgetRefs([...widgets]) : null;
  const keys = widgets ? widgets.flatMap((widget) => (widget.kind === 'metric' ? widget.keys : widget.kind === 'stat' ? [widget.key] : [])) : [];
  const mentions = (id: string) => keys.some((key) => key.includes(id));
  const [resources, links, slos, checks, budgets] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.relation.findMany({ where: { projectId }, select: { id: true, fromId: true, toId: true, config: true } }),
    prisma.slo.findMany({ where: { projectId, ...(refs ? { id: { in: refs.slos } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.syntheticCheck.findMany({ where: { projectId, ...(refs ? { id: { in: refs.checks } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.costBudget.findMany({ where: { projectId, ...(refs ? { id: { in: refs.budgets } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  const keepResource = (id: string) => !refs || refs.resources.includes(id) || mentions(id);
  return {
    resources: resources.filter((resource) => keepResource(resource.id)),
    relations: links.filter((link) => !refs || mentions(link.id)).map((link) => ({ id: link.id, label: relationName(link, names) })),
    slos,
    checks,
    budgets,
  };
}
