import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';
import { loadProjectArea } from '@/features/projects/load';
import { ResourcesScreen } from '@/features/resources/components/resources-screen';

export default async function ResourcesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources')]);
  return <ResourcesScreen project={{ id: project.id, slug: project.slug }} initial={await projectLive(project.id)} canConfigure={permits(project.access, 'resources', 'configure')} />;
}
