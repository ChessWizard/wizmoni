import Link from 'next/link';
import { notFound } from 'next/navigation';
import { deployLabel } from '@/core/deploys/model';
import { requireUser } from '@/services/auth/guard';
import { deploysBetween } from '@/services/deploys/record';
import { serverTranslator } from '@/services/panel/translator';
import { sloDetail } from '@/services/slo/manage';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { SloDetailView } from '@/features/reliability/components/slo-detail';
import { loadProjectArea } from '@/features/projects/load';

export default async function SloPage({ params }: { params: Promise<{ slug: string; id: string }> }) {
  const { slug, id } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'reliability'), serverTranslator()]);
  const detail = await sloDetail(project.id, id);
  if (!detail) notFound();
  const deploys = await deploysBetween(project.id, new Date(detail.range.from), new Date(detail.range.to), detail.resourceId ? [detail.resourceId] : undefined);
  const markers = deploys.map((deploy) => ({ at: deploy.at, label: `${deploy.resourceName ?? t('deploy.field.wholeProject')} · ${deployLabel(deploy)}` }));
  return (
    <div className="page">
      <AutoRefresh when everyMs={60000} />
      <PageHead
        eyebrow={t('reliability.tab.slos')}
        title={detail.name}
        lede={detail.resourceName ? t('slo.ledeFor', { resource: detail.resourceName }) : t('slo.lede')}
        actions={
          <Link className="btn btn-ghost" href={`/p/${project.slug}/reliability`}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
            {t('reliability.back')}
          </Link>
        }
      />
      <SloDetailView detail={detail} markers={markers} />
    </div>
  );
}
