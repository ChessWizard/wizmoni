import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/core/auth/roles';
import { requireUser } from '@/services/auth/guard';
import { serverTranslator } from '@/services/panel/translator';
import { loadTestDetail } from '@/services/planning/loadtests';
import type { MessageKey } from '@/shared/i18n/translate';
import { PageHead } from '@/shared/ui/primitives';
import { LoadTestDetail } from '@/features/planning/components/loadtest-detail';
import { loadProject } from '@/features/projects/load';

export default async function LoadTestPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProject(slug), serverTranslator()]);
  const detail = await loadTestDetail(project.id, id);
  if (!detail) notFound();
  return (
    <div className="page">
      <PageHead eyebrow={<Link href={`/p/${project.slug}/planning?tab=loadtests`}>{t('planning.tab.loadtests')}</Link>} title={detail.row.name} lede={t(`loadtest.source.${detail.row.source}` as MessageKey)} />
      <LoadTestDetail project={{ id: project.id, slug: project.slug }} row={detail.row} series={detail.series} configured={detail.configured} canOperate={can(project.role, 'operate')} canConfigure={can(project.role, 'configure')} />
    </div>
  );
}
