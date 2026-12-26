import { notFound } from 'next/navigation';
import { hostAbilities } from '@/core/hosts/target';
import { isGroup } from '@/core/resources/kinds';
import { requireUser } from '@/services/auth/guard';
import { reachable } from '@/services/hosts/access';
import { revisionsOf } from '@/services/revisions/read';
import { getResource } from '@/services/resources/repo';
import { loadProjectFeature } from '@/features/projects/load';
import { RevisionsScreen } from '@/features/revisions/components/revisions-screen';

export default async function RevisionsPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, resource] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.revisions'), getResource(id)]);
  if (!resource || resource.projectId !== project.id || isGroup(resource.kind)) notFound();
  const target = await reachable(resource);
  if (!hostAbilities(target.host).revisions) notFound();
  const view = await revisionsOf(target);
  return <RevisionsScreen slug={project.slug} resource={{ id: resource.id, name: resource.name }} view={view} />;
}
