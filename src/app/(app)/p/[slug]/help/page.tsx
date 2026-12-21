import { permits } from '@/core/auth/claims';
import { requireUser } from '@/services/auth/guard';
import { helpCentersOf } from '@/services/help/centers';
import { loadProjectArea } from '@/features/projects/load';
import { HelpCenters } from '@/features/help/components/help-centers';

export default async function HelpCentersPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [, project] = await Promise.all([requireUser(), loadProjectArea(slug, 'help')]);
  const centers = await helpCentersOf(project.id);
  return (
    <HelpCenters
      data={{
        project: { id: project.id, slug: project.slug, name: project.name },
        centers,
        canOperate: permits(project.access, 'help', 'operate'),
        canConfigure: permits(project.access, 'help', 'configure'),
      }}
    />
  );
}
