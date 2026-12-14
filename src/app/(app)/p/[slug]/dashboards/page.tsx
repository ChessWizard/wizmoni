import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { dashboardList } from '@/services/dashboards/manage';
import { loadProject } from '@/features/projects/load';
import { DashboardList } from '@/features/dashboards/components/dashboard-list';

export default async function DashboardsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ new?: string }> }) {
  const { slug } = await params;
  const [user, project, query] = await Promise.all([requireUser(), loadProject(slug), searchParams]);
  const dashboards = await dashboardList(project.id);
  return (
    <DashboardList
      project={{ id: project.id, slug: project.slug, name: project.name }}
      dashboards={dashboards}
      me={user.id}
      canCreate={can(project.role, 'operate')}
      canConfigure={can(project.role, 'configure')}
      openNew={query.new === '1'}
    />
  );
}
