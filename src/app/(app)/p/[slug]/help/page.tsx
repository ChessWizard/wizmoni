import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { helpCenterOf } from '@/services/help/centers';
import { helpUrl } from '@/services/help/public';
import { publicUrl } from '@/services/paths';
import { loadProject } from '@/features/projects/load';
import type { HelpTab } from '@/features/help/components/help-screen';
import { HelpScreen } from '@/features/help/components/help-screen';

const TABS: readonly HelpTab[] = ['pages', 'claude', 'settings'];

export default async function HelpPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { slug } = await params;
  const [, project, query] = await Promise.all([requireUser(), loadProject(slug), searchParams]);
  const center = await helpCenterOf(project.id);
  const tab = TABS.find((value) => value === query.tab) ?? 'pages';
  return (
    <HelpScreen
      data={{
        project: { id: project.id, slug: project.slug, name: project.name },
        center,
        siteUrl: center ? helpUrl(center) : null,
        consoleUrl: center ? (publicUrl(`/help/${center.slug}`) ?? null) : null,
        canOperate: can(project.role, 'operate'),
        canConfigure: can(project.role, 'configure'),
      }}
      tab={tab}
    />
  );
}
