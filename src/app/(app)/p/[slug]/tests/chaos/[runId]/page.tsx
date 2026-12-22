import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { runDetail } from '@/services/planning/chaos';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { ChaosRunView } from '@/features/planning/components/chaos-run';
import { loadProjectArea } from '@/features/projects/load';

export default async function ChaosRunPage({ params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const detail = await runDetail(project.id, runId);
  if (!detail) notFound();
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.tests'), href: `/p/${project.slug}/tests` }, { label: t('tests.tab.chaos'), href: `/p/${project.slug}/tests?tab=chaos` }]} />} title={detail.plan.experimentName} lede={detail.plan.hypothesis || t('chaos.run.lede', { target: detail.plan.targetName })} />
      <ChaosRunView project={{ id: project.id, slug: project.slug }} detail={detail} canOperate={permits(project.access, 'tests', 'operate')} canConfigure={permits(project.access, 'tests', 'configure')} />
    </div>
  );
}
