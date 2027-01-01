import { Prisma } from '@prisma/client';
import type { Dashboard } from '@prisma/client';
import type { DashboardInput, DashboardRange, Widget } from '@/core/dashboards/model';
import { isDashboardRange, readWidgets, starterWidgets, widgetRefs } from '@/core/dashboards/model';
import type { ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';

export class DashboardError extends Error {}

export interface DashboardSummary {
  id: string;
  name: string;
  description: string | null;
  widgets: number;
  kinds: string[];
  range: DashboardRange;
  createdById: string | null;
  createdBy: string | null;
  updatedAt: number;
}

export interface DashboardView {
  id: string;
  name: string;
  description: string | null;
  range: DashboardRange;
  widgets: Widget[];
  createdById: string | null;
  createdBy: string | null;
  updatedAt: number;
}

type Row = Dashboard & { createdBy: { name: string } | null };

function viewOf(row: Row): DashboardView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    range: isDashboardRange(row.range) ? row.range : '6h',
    widgets: readWidgets(row.widgets),
    createdById: row.createdById,
    createdBy: row.createdBy?.name ?? null,
    updatedAt: row.updatedAt.getTime(),
  };
}

export async function dashboardList(projectId: string): Promise<DashboardSummary[]> {
  const rows = await prisma.dashboard.findMany({ where: { projectId }, include: { createdBy: { select: { name: true } } }, orderBy: { name: 'asc' } });
  return rows.map((row) => {
    const view = viewOf(row);
    return {
      id: view.id,
      name: view.name,
      description: view.description,
      widgets: view.widgets.length,
      kinds: [...new Set(view.widgets.map((widget) => widget.kind))],
      range: view.range,
      createdById: view.createdById,
      createdBy: view.createdBy,
      updatedAt: view.updatedAt,
    };
  });
}

export async function dashboardOf(projectId: string, id: string): Promise<DashboardView | null> {
  const row = await prisma.dashboard.findFirst({ where: { id, projectId }, include: { createdBy: { select: { name: true } } } });
  return row ? viewOf(row) : null;
}

async function checkRefs(projectId: string, widgets: Widget[]): Promise<void> {
  const refs = widgetRefs(widgets);
  const [resources, slos, checks, budgets, schedules] = await Promise.all([
    refs.resources.length ? prisma.resource.count({ where: { projectId, id: { in: refs.resources } } }) : 0,
    refs.slos.length ? prisma.slo.count({ where: { projectId, id: { in: refs.slos } } }) : 0,
    refs.checks.length ? prisma.syntheticCheck.count({ where: { projectId, id: { in: refs.checks } } }) : 0,
    refs.budgets.length ? prisma.costBudget.count({ where: { projectId, id: { in: refs.budgets } } }) : 0,
    refs.schedules.length ? prisma.onCallSchedule.count({ where: { projectId, id: { in: refs.schedules } } }) : 0,
  ]);
  if (resources !== refs.resources.length || slos !== refs.slos.length || checks !== refs.checks.length || budgets !== refs.budgets.length || schedules !== refs.schedules.length) throw new DashboardError('dashboards.error.source');
}

function taken(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

export async function starterFor(projectId: string): Promise<Widget[]> {
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, kind: true, name: true, clusterId: true } });
  return starterWidgets(resources.map((resource) => ({ id: resource.id, kind: resource.kind as ResourceKind, name: resource.name, clusterId: resource.clusterId })));
}

export async function createDashboard(projectId: string, userId: string, input: DashboardInput): Promise<Dashboard> {
  await checkRefs(projectId, input.widgets);
  try {
    return await prisma.dashboard.create({
      data: { projectId, name: input.name, description: input.description, range: input.range, widgets: input.widgets as Prisma.InputJsonValue, createdById: userId },
    });
  } catch (error) {
    if (taken(error)) throw new DashboardError('dashboards.error.taken');
    throw error;
  }
}

export async function updateDashboard(projectId: string, id: string, input: DashboardInput): Promise<Dashboard> {
  const existing = await prisma.dashboard.findFirst({ where: { id, projectId }, select: { id: true } });
  if (!existing) throw new DashboardError('dashboards.error.missing');
  await checkRefs(projectId, input.widgets);
  try {
    return await prisma.dashboard.update({ where: { id }, data: { name: input.name, description: input.description, range: input.range, widgets: input.widgets as Prisma.InputJsonValue } });
  } catch (error) {
    if (taken(error)) throw new DashboardError('dashboards.error.taken');
    throw error;
  }
}

export async function deleteDashboard(projectId: string, id: string): Promise<{ name: string } | null> {
  const existing = await prisma.dashboard.findFirst({ where: { id, projectId }, select: { name: true } });
  if (!existing) return null;
  await prisma.dashboard.delete({ where: { id } });
  return existing;
}

export async function freeName(projectId: string, wanted: string, suffix: (n: number) => string): Promise<string> {
  const rows = await prisma.dashboard.findMany({ where: { projectId }, select: { name: true } });
  const names = new Set(rows.map((row) => row.name));
  if (!names.has(wanted)) return wanted;
  for (let n = 1; n < 100; n += 1) {
    const name = suffix(n).slice(0, 80);
    if (!names.has(name)) return name;
  }
  throw new DashboardError('dashboards.error.taken');
}

export async function duplicateDashboard(projectId: string, id: string, userId: string, copyName: (name: string, n: number) => string): Promise<Dashboard> {
  const source = await prisma.dashboard.findFirst({ where: { id, projectId } });
  if (!source) throw new DashboardError('dashboards.error.missing');
  const name = await freeName(projectId, copyName(source.name, 1).slice(0, 80), (n) => copyName(source.name, n));
  return prisma.dashboard.create({
    data: { projectId, name, description: source.description, range: source.range, widgets: readWidgets(source.widgets) as Prisma.InputJsonValue, createdById: userId },
  });
}

export async function dashboardOwner(id: string): Promise<string | null | undefined> {
  const row = await prisma.dashboard.findUnique({ where: { id }, select: { createdById: true } });
  return row ? row.createdById : undefined;
}
