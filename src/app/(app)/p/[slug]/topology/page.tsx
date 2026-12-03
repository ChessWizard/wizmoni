import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { natsDerivedOf } from '@/services/collectors/collect';
import { projectLive } from '@/services/live/views';
import { listResources } from '@/services/resources/repo';
import { loadProject } from '@/features/projects/load';
import { TopologyScreen } from '@/features/topology/components/topology-screen';

export default async function TopologyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, project] = await Promise.all([requireUser(), loadProject(slug)]);
  const [live, resources] = await Promise.all([projectLive(project.id), listResources(project.id)]);
  const nats = await Promise.all(
    resources
      .filter((resource) => resource.kind === 'nats')
      .map(async (resource) => ({ id: resource.id, name: resource.name, derived: (await natsDerivedOf(resource.id)) ?? null })),
  );
  return (
    <TopologyScreen
      project={{ id: project.id, slug: project.slug }}
      initial={live}
      resources={resources.map((resource) => ({ id: resource.id, name: resource.name, kind: resource.kind }))}
      nats={nats}
      canConfigure={can(user.role, 'configure')}
    />
  );
}
