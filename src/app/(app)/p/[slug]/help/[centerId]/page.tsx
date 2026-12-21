import { notFound, permanentRedirect } from 'next/navigation';
import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { centerOfPage, helpCenterOf } from '@/services/help/centers';
import { helpStudioOf } from '@/services/help/design';
import { helpUrl } from '@/services/help/public';
import { publicUrl } from '@/services/paths';
import { loadProjectArea } from '@/features/projects/load';
import { HelpScreen } from '@/features/help/components/help-screen';
import { pagePath, tabOf } from '@/features/help/tabs';

export default async function HelpCenterPage({ params, searchParams }: { params: Promise<{ slug: string; centerId: string }>; searchParams: Promise<{ tab?: string; lang?: string }> }) {
  const [{ slug, centerId }, query] = await Promise.all([params, searchParams]);
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'help')]);
  const center = await helpCenterOf(centerId);
  if (!center || center.projectId !== project.id) {
    const owner = await centerOfPage(centerId);
    if (owner) {
      const parent = await helpCenterOf(owner);
      if (parent && parent.projectId === project.id) permanentRedirect(pagePath(project.slug, owner, centerId, query.lang ?? null));
    }
    notFound();
  }
  const canConfigure = permits(project.access, 'help', 'configure');
  const tab = tabOf(query.tab, canConfigure);
  const studio = tab === 'design' ? await helpStudioOf(center.id) : null;
  return (
    <HelpScreen
      data={{
        project: { id: project.id, slug: project.slug, name: project.name },
        center,
        siteUrl: helpUrl(center.route),
        consoleUrl: publicUrl(`/help/${center.slug}`) ?? null,
        canOperate: permits(project.access, 'help', 'operate'),
        canConfigure,
        studio,
      }}
      tab={tab}
    />
  );
}
