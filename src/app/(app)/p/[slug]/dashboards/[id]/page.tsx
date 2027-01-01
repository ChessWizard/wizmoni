import { allows } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { WIDGET_KINDS, isDashboardRange, widgetAllowed } from '@/core/dashboards/model';
import { isShareAccess } from '@/core/dashboards/share';
import { requireUser } from '@/services/auth/guard';
import { dashboardSources } from '@/services/dashboards/data';
import { dashboardOf } from '@/services/dashboards/manage';
import { prisma } from '@/services/db/client';
import { loadProjectArea } from '@/features/projects/load';
import { DashboardBoard } from '@/features/dashboards/components/dashboard-board';

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ range?: string; edit?: string; startDate?: string; endDate?: string }> }) {
  const { slug, id } = await params;
  const [user, project, query] = await Promise.all([requireUser(), loadProjectArea(slug, 'dashboards'), searchParams]);
  const dashboard = await dashboardOf(project.id, id);
  if (!dashboard) notFound();
  const sources = await dashboardSources(project.id);
  const canCreate = allows(project.access, 'dashboards.edit');
  const canEdit = canCreate && (dashboard.createdById === user.id || allows(project.access, 'dashboards.edit.others'));
  const canShare = allows(project.access, 'dashboards.share');
  const share = canShare ? await prisma.dashboardShare.findUnique({ where: { dashboardId: dashboard.id }, select: { access: true } }) : null;
  return (
    <DashboardBoard
      key={dashboard.id}
      project={{ id: project.id, slug: project.slug, name: project.name }}
      dashboard={{ id: dashboard.id, name: dashboard.name, description: dashboard.description, range: dashboard.range, widgets: dashboard.widgets, createdBy: dashboard.createdBy, updatedAt: dashboard.updatedAt }}
      sources={sources}
      kinds={WIDGET_KINDS.filter((kind) => widgetAllowed(project.access, kind) && (kind !== 'query' || allows(project.access, 'dashboards.edit.query')))}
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
