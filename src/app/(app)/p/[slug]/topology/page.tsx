import { permits } from '@/core/auth/claims';
import { parsePositions } from '@/core/topology/layout';
import { requireUser } from '@/services/auth/guard';
import { natsDerivedOf } from '@/services/collectors/collect';
import { projectLive } from '@/services/live/views';
import { listResources } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { TopologyScreen } from '@/features/topology/components/topology-screen';

export default async function TopologyPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources')]);
  const [live, resources] = await Promise.all([projectLive(project.id), listResources(project.id)]);
  const memberKindOf = (config: unknown) => ((config as { memberKind?: string }).memberKind ?? null);
  const nats = await Promise.all(
    resources
      .filter((resource) => resource.kind === 'nats' || (resource.kind === 'cluster' && memberKindOf(resource.config) === 'nats'))
      .map(async (resource) => {
        if (resource.kind === 'nats') return { id: resource.id, name: resource.name, derived: (await natsDerivedOf(resource.id)) ?? null };
        const members = resources.filter((item) => item.clusterId === resource.id);
        for (const member of members) {
          const derived = await natsDerivedOf(member.id);
          if (derived) return { id: resource.id, name: resource.name, derived };
        }
        return { id: resource.id, name: resource.name, derived: null };
      }),
  );
  return (
    <TopologyScreen
      project={{ id: project.id, slug: project.slug }}
      initial={live}
      resources={resources.map((resource) => ({ id: resource.id, name: resource.name, kind: resource.kind, memberKind: resource.kind === 'cluster' ? memberKindOf(resource.config) : null, clusterId: resource.clusterId }))}
      layout={parsePositions(project.topologyLayout, new Set(resources.map((resource) => resource.id)))}
      nats={nats}
      canConfigure={permits(project.access, 'resources', 'configure')}
    />
  );
}
