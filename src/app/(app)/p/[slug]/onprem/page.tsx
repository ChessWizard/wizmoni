import { notFound } from 'next/navigation';
import { allows, permits } from '@/core/auth/claims';
import { openTabs, tabOf } from '@/core/auth/tabs';
import { projectHas } from '@/core/projects/traits';
import { accessFor } from '@/services/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { onpremView } from '@/services/onprem/view';
import { remoteView } from '@/services/remote/view';
import { OnpremScreen } from '@/features/onprem/components/onprem-screen';
import { ONPREM_TABS, ONPREM_TAB_FEATURE } from '@/features/onprem/tabs';
import { loadProjectArea } from '@/features/projects/load';

export default async function OnpremPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [user, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'onprem')]);
  if (!projectHas(project.environment, 'installation')) notFound();
  const [data, own] = await Promise.all([onpremView({ id: project.id, slug: project.slug, name: project.name }), accessFor(user, user.role)]);
  const tab = tabOf(query.tab, openTabs(project.access, ONPREM_TABS, ONPREM_TAB_FEATURE)) ?? 'overview';
  const rights = { products: permits(own, 'products', 'view'), productSetup: allows(own, 'products.manage') };
  const remote = tab === 'remote' && data.installation ? await remoteView(data.installation.id, project.id) : [];
  return <OnpremScreen data={data} remote={remote} tab={tab} rights={rights} />;
}
