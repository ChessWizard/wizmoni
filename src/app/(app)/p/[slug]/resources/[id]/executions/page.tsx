import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { hostAbilities } from '@/core/hosts/target';
import { requireUser } from '@/services/auth/guard';
import { executionsOf } from '@/services/executions/read';
import { reachable } from '@/services/hosts/access';
import { getResource } from '@/services/resources/repo';
import { loadProjectArea } from '@/features/projects/load';
import { ExecutionsScreen } from '@/features/executions/components/executions-screen';

export default async function ExecutionsPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectArea(slug, 'resources'), getResource(id)]);
  if (!resource || resource.projectId !== project.id || resource.kind === 'cluster') notFound();
  const target = await reachable(resource);
  if (!hostAbilities(target.host).executions) notFound();
  const view = await executionsOf(target);
  return <ExecutionsScreen slug={project.slug} resource={{ id: resource.id, name: resource.name }} view={view} canOperate={permits(project.access, 'resources', 'operate')} />;
}
