import { notFound } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { projectHas } from '@/core/projects/traits';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { onpremView } from '@/services/onprem/view';
import { remoteView } from '@/services/remote/view';
import { OnpremScreen } from '@/features/onprem/components/onprem-screen';
import type { OnpremTab } from '@/features/onprem/tabs';
import { ONPREM_TABS } from '@/features/onprem/tabs';
import { loadProjectArea } from '@/features/projects/load';

export default async function OnpremPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [user, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'onprem')]);
  if (!projectHas(project.environment, 'installation')) notFound();
  const [data, own] = await Promise.all([onpremView({ id: project.id, slug: project.slug, name: project.name }), accessFor(user, user.role)]);
  const tab: OnpremTab = (ONPREM_TABS as readonly string[]).includes(query.tab ?? '') ? (query.tab as OnpremTab) : 'overview';
  const rights = { configure: permits(project.access, 'onprem', 'configure'), operate: permits(project.access, 'onprem', 'operate'), products: permits(own, 'products', 'view'), productSetup: permits(own, 'products', 'configure'), resources: permits(project.access, 'onprem', 'operate') && permits(project.access, 'resources', 'configure') };
  const remote = tab === 'remote' && data.installation ? await remoteView(data.installation.id, project.id) : [];
  return <OnpremScreen data={data} remote={remote} tab={tab} rights={rights} />;
}
