import { requireUser } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';
import { loadProjectArea } from '@/features/projects/load';
import { ResourcesScreen } from '@/features/resources/components/resources-screen';
import { allows } from '@/core/auth/claims';
import { kindSuggestions } from '@/services/resources/recognition';

export default async function ResourcesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources')]);
  const [initial, suggestions] = await Promise.all([projectLive(project.id), allows(project.access, 'resources.manage') ? kindSuggestions(project.id) : []]);
  return <ResourcesScreen project={{ id: project.id, slug: project.slug }} initial={initial} suggestions={suggestions} />;
}
