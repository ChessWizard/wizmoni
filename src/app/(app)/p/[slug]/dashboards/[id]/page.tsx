import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { isDashboardRange } from '@/core/dashboards/model';
import { isShareAccess } from '@/core/dashboards/share';
import { relationName } from '@/core/metrics/catalog';
import { requireUser } from '@/services/auth/guard';
import { dashboardOf } from '@/services/dashboards/manage';
import { prisma } from '@/services/db/client';
import { loadProjectArea } from '@/features/projects/load';
import { DashboardBoard } from '@/features/dashboards/components/dashboard-board';

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ range?: string; edit?: string; startDate?: string; endDate?: string }> }) {
  const { slug, id } = await params;
  const [user, project, query] = await Promise.all([requireUser(), loadProjectArea(slug, 'dashboards'), searchParams]);
  const dashboard = await dashboardOf(project.id, id);
  if (!dashboard) notFound();
  const [resources, links, slos, checks, budgets] = await Promise.all([
    prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } }),
    prisma.relation.findMany({ where: { projectId: project.id }, select: { id: true, fromId: true, toId: true, config: true } }),
    prisma.slo.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.syntheticCheck.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.costBudget.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  const names = new Map(resources.map((resource) => [resource.id, resource.name]));
  const relations = links.map((link) => ({ id: link.id, label: relationName(link, names) }));
  const canCreate = permits(project.access, 'dashboards', 'operate');
  const canEdit = canCreate && (dashboard.createdById === user.id || permits(project.access, 'dashboards', 'configure'));
  const canShare = permits(project.access, 'dashboards', 'configure');
  const share = canShare ? await prisma.dashboardShare.findUnique({ where: { dashboardId: dashboard.id }, select: { access: true } }) : null;
  return (
    <DashboardBoard
      key={dashboard.id}
      project={{ id: project.id, slug: project.slug, name: project.name }}
      dashboard={{ id: dashboard.id, name: dashboard.name, description: dashboard.description, range: dashboard.range, widgets: dashboard.widgets, createdBy: dashboard.createdBy, updatedAt: dashboard.updatedAt }}
      sources={{ resources, relations, slos, checks, budgets }}
      canEdit={canEdit}
      canCreate={canCreate}
      canShare={canShare}
      shared={share && isShareAccess(share.access) ? share.access : null}
      initialRange={isDashboardRange(query.range) ? query.range : dashboard.range}
      initialPeriod={typeof query.startDate === 'string' && typeof query.endDate === 'string' ? { startDate: query.startDate.slice(0, 32), endDate: query.endDate.slice(0, 32) } : null}
      startEditing={query.edit === '1'}
    />
  );
}
