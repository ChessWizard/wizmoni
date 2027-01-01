import type { Access } from '@/core/auth/claims';
import type { DashboardRange, DashboardSources, Widget } from '@/core/dashboards/model';
import { needsAccess, queryDefinitionSchema, seriesRequestOf, widgetAllowed, widgetKeys, widgetQueryOf, widgetRefs } from '@/core/dashboards/model';
import { describeError } from '@/core/format/errors';
import { relationName } from '@/core/metrics/catalog';
import type { PeriodRead, WidgetSeries } from '@/services/dashboards/measures';
import { widgetSeries } from '@/services/dashboards/measures';
import type { QueryRun } from '@/services/dashboards/query';
import { runWidgetQuery } from '@/services/dashboards/query';
import type { WidgetData } from '@/services/dashboards/widgets';
import { widgetData } from '@/services/dashboards/widgets';
import { prisma } from '@/services/db/client';

export type { PeriodRead } from '@/services/dashboards/measures';

export type WidgetPayload = { kind: 'series'; series: WidgetSeries } | { kind: 'data'; data: WidgetData } | { kind: 'query'; run: QueryRun } | { kind: 'text' } | { kind: 'error'; error: string };

async function ownResource(projectId: string, resourceId: string): Promise<boolean> {
  const row = await prisma.resource.findFirst({ where: { id: resourceId, projectId }, select: { id: true } });
  return row !== null;
}

export async function widgetPayload(projectId: string, widget: Widget, range: DashboardRange, actor: { id: string; access: Access } | null, now = Date.now(), period: PeriodRead | null = null): Promise<WidgetPayload> {
  try {
    if (needsAccess(widget.kind) && !actor) return { kind: 'error', error: 'dashboards.share.error.owner' };
    if (actor && !widgetAllowed(actor.access, widget.kind)) return { kind: 'error', error: 'dashboards.widget.noAccess' };
    const request = seriesRequestOf(widget);
    if (request) {
      if (!(await ownResource(projectId, request.resourceId))) return { kind: 'error', error: 'explorer.error.missing' };
      return { kind: 'series', series: await widgetSeries(request, range, period, now) };
    }
    switch (widget.kind) {
      case 'text':
        return { kind: 'text' };
      case 'query': {
        if (!actor) return { kind: 'error', error: 'dashboards.share.error.owner' };
        const window = period ? { from: Math.floor(period.from / 1000), to: Math.floor(period.to / 1000) } : null;
        const run = await runWidgetQuery({ projectId, definition: queryDefinitionSchema.parse(widget), range, window, fresh: false, user: actor, now });
        return 'error' in run ? { kind: 'error', error: run.error } : { kind: 'query', run };
      }
      default: {
        const query = widgetQueryOf(widget);
        if (!query) return { kind: 'error', error: 'dashboards.error.widget' };
        return { kind: 'data', data: await widgetData(projectId, query, { range, period, now, access: actor?.access ?? null }) };
      }
    }
  } catch (error) {
    return { kind: 'error', error: describeError(error) };
  }
}

/** What someone outside the project gets: the same rows without the addresses of repositories, runs and releases. */
export function withoutLinks(data: WidgetData): WidgetData {
  if (data.kind === 'deploys') return { ...data, items: data.items.map((item) => ({ ...item, link: null })) };
  if (data.kind === 'pipelines') return { ...data, items: data.items.map((item) => ({ ...item, url: null })) };
  return data;
}

export async function dashboardSources(projectId: string, widgets?: readonly Widget[]): Promise<DashboardSources> {
  const refs = widgets ? widgetRefs([...widgets]) : null;
  const keys = widgets ? widgets.flatMap(widgetKeys) : [];
  const mentions = (id: string) => keys.some((key) => key.includes(id));
  const [resources, links, slos, checks, budgets, schedules] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.relation.findMany({ where: { projectId }, select: { id: true, fromId: true, toId: true, config: true } }),
    prisma.slo.findMany({ where: { projectId, ...(refs ? { id: { in: refs.slos } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.syntheticCheck.findMany({ where: { projectId, ...(refs ? { id: { in: refs.checks } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.costBudget.findMany({ where: { projectId, ...(refs ? { id: { in: refs.budgets } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.onCallSchedule.findMany({ where: { projectId, ...(refs ? { id: { in: refs.schedules } } : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  const keepResource = (id: string) => !refs || refs.resources.includes(id) || mentions(id);
  return {
    resources: resources.filter((resource) => keepResource(resource.id)),
    relations: links.filter((link) => !refs || mentions(link.id)).map((link) => ({ id: link.id, label: relationName(link, names) })),
    slos,
    checks,
    budgets,
    schedules,
  };
}
