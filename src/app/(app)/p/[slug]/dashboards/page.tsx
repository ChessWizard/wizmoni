import { allows } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { dashboardList } from '@/services/dashboards/manage';
import { loadProjectArea } from '@/features/projects/load';
import { DashboardList } from '@/features/dashboards/components/dashboard-list';

export default async function DashboardsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ new?: string }> }) {
  const { slug } = await params;
  const [user, project, query] = await Promise.all([requireUser(), loadProjectArea(slug, 'dashboards'), searchParams]);
  const dashboards = await dashboardList(project.id);
  return (
    <DashboardList
      project={{ id: project.id, slug: project.slug, name: project.name }}
      dashboards={dashboards}
      me={user.id}
      canCreate={allows(project.access, 'dashboards.edit')}
      canChangeOthers={allows(project.access, 'dashboards.edit.others')}
      openNew={query.new === '1'}
    />
  );
}
