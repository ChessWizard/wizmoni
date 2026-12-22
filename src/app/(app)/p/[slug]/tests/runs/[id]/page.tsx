import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { runDetail, runRows } from '@/services/tests/runs';
import { PageHead, Trail } from '@/shared/ui/primitives';
import { loadProjectArea } from '@/features/projects/load';
import { RunView } from '@/features/tests/components/run-view';

export default async function TestRunPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const detail = await runDetail(project.id, id);
  if (!detail) notFound();
  const history = detail.scenarioId ? await runRows(project.id, { scenarioId: detail.scenarioId, limit: 10 }) : [];
  return (
    <div className="page">
      <PageHead eyebrow={<Trail steps={[{ label: t('nav.tests'), href: `/p/${project.slug}/tests` }, { label: t('tests.tab.runs'), href: `/p/${project.slug}/tests?tab=runs` }]} />} title={detail.name} lede={t('tests.run.lede')} />
      <RunView project={{ id: project.id, slug: project.slug }} detail={detail} history={history} canOperate={permits(project.access, 'tests', 'operate')} canConfigure={permits(project.access, 'tests', 'configure')} />
    </div>
  );
}
