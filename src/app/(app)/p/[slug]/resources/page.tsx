import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';
import { loadProject } from '@/features/projects/load';
import { ResourcesScreen } from '@/features/resources/components/resources-screen';

export default async function ResourcesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  return <ResourcesScreen project={{ id: project.id, slug: project.slug }} initial={await projectLive(project.id)} canConfigure={can(user.role, 'configure')} />;
}
