import { permits } from '@/core/auth/claims';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { loadTestDetail } from '@/services/planning/loadtests';
import type { MessageKey } from '@/shared/i18n/translate';
import { PageHead } from '@/shared/ui/primitives';
import { LoadTestDetail } from '@/features/planning/components/loadtest-detail';
import { loadProjectArea } from '@/features/projects/load';

export default async function LoadTestPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'tests'), serverTranslator()]);
  const detail = await loadTestDetail(project.id, id);
  if (!detail) notFound();
  return (
    <div className="page">
      <PageHead eyebrow={<Link href={`/p/${project.slug}/tests?tab=loadtests`}>{t('tests.tab.loadtests')}</Link>} title={detail.row.name} lede={t(`loadtest.source.${detail.row.source}` as MessageKey)} />
      <LoadTestDetail project={{ id: project.id, slug: project.slug }} row={detail.row} series={detail.series} configured={detail.configured} canOperate={permits(project.access, 'tests', 'operate')} canConfigure={permits(project.access, 'tests', 'configure')} />
    </div>
  );
}
