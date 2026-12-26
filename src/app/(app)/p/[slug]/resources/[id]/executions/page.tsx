import { notFound } from 'next/navigation';
import { hostAbilities } from '@/core/hosts/target';
import { isGroup } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { executionsOf } from '@/services/executions/read';
import { reachable } from '@/services/hosts/access';
import { getResource } from '@/services/resources/repo';
import { loadProjectFeature } from '@/features/projects/load';
import { ExecutionsScreen } from '@/features/executions/components/executions-screen';

export default async function ExecutionsPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.executions'), getResource(id)]);
  if (!resource || resource.projectId !== project.id || isGroup(resource.kind)) notFound();
  const target = await reachable(resource);
  if (!hostAbilities(target.host).executions) notFound();
  const view = await executionsOf(target);
  return <ExecutionsScreen slug={project.slug} resource={{ id: resource.id, name: resource.name }} view={view} />;
}
