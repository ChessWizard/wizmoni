import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { explorerOffer } from '@/services/explorer/run';
import { getResource } from '@/services/resources/repo';
import { loadProjectFeature } from '@/features/projects/load';
import { ExplorerScreen } from '@/features/explorer/components/explorer-screen';

export default async function ExplorerPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug, id }, query] = await Promise.all([params, searchParams]);
  const [, project, resource] = await Promise.all([requireUser(), loadProjectFeature(slug, 'resources.explorer'), getResource(id)]);
  if (!resource || resource.projectId !== project.id) notFound();
  const offer = await explorerOffer(id);
  if (!offer) notFound();
  const text = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null);
  const initial = {
    query: text(query.q),
    params: Object.fromEntries(Object.entries(query).flatMap(([key, value]) => (key.startsWith('p.') && typeof value === 'string' ? [[key.slice(2), value]] : []))),
    member: text(query.member),
  };
  return <ExplorerScreen resource={{ id: resource.id, name: resource.name, kind: resource.kind }} slug={project.slug} queries={offer.queries} members={offer.members} instances={offer.instances} initial={initial} />;
}
