import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { runDetail, runRows } from '@/services/tests/runs';
import { PageHead } from '@/shared/ui/primitives';
import { loadProject } from '@/features/projects/load';
import { RunView } from '@/features/tests/components/run-view';

export default async function TestRunPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProject(slug), serverTranslator()]);
  const detail = await runDetail(project.id, id);
  if (!detail) notFound();
  const history = detail.scenarioId ? await runRows(project.id, { scenarioId: detail.scenarioId, limit: 10 }) : [];
  return (
    <div className="page">
      <PageHead eyebrow={<Link href={`/p/${project.slug}/tests?tab=runs`}>{t('tests.tab.runs')}</Link>} title={detail.name} lede={t('tests.run.lede')} />
      <RunView project={{ id: project.id, slug: project.slug }} detail={detail} history={history} canOperate={can(project.role, 'operate')} canConfigure={can(project.role, 'configure')} />
    </div>
  );
}
