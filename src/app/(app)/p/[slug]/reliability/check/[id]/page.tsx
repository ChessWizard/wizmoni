import { permits } from '@/core/auth/claims';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { deployLabel } from '@/core/deploys/model';
import { requireUser } from '@/services/auth/guard';
import { checkDetail } from '@/services/checks/manage';
import { prisma } from '@/services/db/client';
import { deploysBetween } from '@/services/deploys/record';
import { serverTranslator } from '@/services/panel/translator';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { Icon } from '@/shared/ui/icons';
import { PageHead } from '@/shared/ui/primitives';
import { CheckDetailView } from '@/features/reliability/components/check-detail';
import { loadProjectArea } from '@/features/projects/load';

const RANGES = [6, 24, 72, 168] as const;

export default async function CheckPage({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ hours?: string }> }) {
  const { slug, id } = await params;
  const query = await searchParams;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'reliability'), serverTranslator()]);
  const hours = RANGES.find((value) => String(value) === query.hours) ?? 24;
  const [detail, resources] = await Promise.all([checkDetail(project.id, id, hours), prisma.resource.findMany({ where: { projectId: project.id }, select: { id: true, name: true }, orderBy: { name: 'asc' } })]);
  if (!detail) notFound();
  const deploys = await deploysBetween(project.id, new Date(detail.range.from), new Date(detail.range.to), detail.resourceId ? [detail.resourceId] : undefined);
  const markers = deploys.map((deploy) => ({ at: deploy.at, label: `${deploy.resourceName ?? t('deploy.field.wholeProject')} · ${deployLabel(deploy)}` }));
  const base = `/p/${project.slug}/reliability/check/${detail.id}`;
  return (
    <div className="page">
      <AutoRefresh when everyMs={30000} />
      <PageHead
        eyebrow={t('reliability.tab.checks')}
        title={detail.name}
        lede={t('check.detailLede')}
        actions={
          <div className="row" style={{ gap: 6 }}>
            <div className="segmented" role="group" aria-label={t('check.range')}>
              {RANGES.map((value) => (
                <Link key={value} href={`${base}?hours=${value}`} className={value === hours ? 'is-on' : undefined} aria-current={value === hours ? 'page' : undefined}>
                  {value < 24 ? `${value}h` : `${value / 24}d`}
                </Link>
              ))}
            </div>
            <Link className="btn btn-ghost" href={`/p/${project.slug}/reliability?tab=checks`}>
              <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
              {t('reliability.back')}
            </Link>
          </div>
        }
      />
      <CheckDetailView project={{ id: project.id }} detail={detail} resources={resources} markers={markers} canOperate={permits(project.access, 'reliability', 'operate')} canConfigure={permits(project.access, 'reliability', 'configure')} />
    </div>
  );
}
