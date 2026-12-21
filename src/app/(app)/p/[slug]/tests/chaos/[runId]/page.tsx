import { permits } from '@/core/auth/claims';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { runDetail } from '@/services/planning/chaos';
import { PageHead } from '@/shared/ui/primitives';
import { ChaosRunView } from '@/features/planning/components/chaos-run';
import { loadProjectArea } from '@/features/projects/load';

export default async function ChaosRunPage({ params }: { params: Promise<{ slug: string; runId: string }> }) {
  const { slug, runId } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const detail = await runDetail(project.id, runId);
  if (!detail) notFound();
  return (
    <div className="page">
      <PageHead eyebrow={<Link href={`/p/${project.slug}/tests?tab=chaos`}>{t('tests.tab.chaos')}</Link>} title={detail.plan.experimentName} lede={detail.plan.hypothesis || t('chaos.run.lede', { target: detail.plan.targetName })} />
      <ChaosRunView project={{ id: project.id, slug: project.slug }} detail={detail} canOperate={permits(project.access, 'tests', 'operate')} canConfigure={permits(project.access, 'tests', 'configure')} />
    </div>
  );
}
