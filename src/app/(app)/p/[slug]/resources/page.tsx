import { requireUser } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';
import { loadProjectArea } from '@/features/projects/load';
import { ResourcesScreen } from '@/features/resources/components/resources-screen';
import { allows } from '@/core/auth/claims';
import { lookingConnections } from '@/services/discovery';
import { kindSuggestions } from '@/services/resources/recognition';

export default async function ResourcesPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ discover?: string }> }) {
  const [{ slug }, { discover }] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources')]);
  const manages = allows(project.access, 'resources.manage');
  const [initial, suggestions, connections] = await Promise.all([projectLive(project.id), manages ? kindSuggestions(project.id) : [], manages ? lookingConnections(project.id) : []]);
  return <ResourcesScreen key={discover ?? ''} project={{ id: project.id, slug: project.slug }} initial={initial} suggestions={suggestions} connections={connections} discover={discover ?? null} />;
}
