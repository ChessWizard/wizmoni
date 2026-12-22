import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { WATCH_HORIZON_MS } from '@/core/delivery/regression';
import { requireUser } from '@/services/auth/guard';
import { deliveryTargets } from '@/services/delivery/pipelines';
import type { PullDetail } from '@/services/delivery/pulls';
import { pullDetail } from '@/services/delivery/pulls';
import { DeliveryError } from '@/services/delivery/repos';
import { serverTranslator } from '@/services/panel/translator';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import { ButtonLink, Notice, PageHead, Trail } from '@/shared/ui/primitives';
import { PullDetailView } from '@/features/delivery/components/pull-detail';
import { loadProjectArea } from '@/features/projects/load';
import type { MessageKey } from '@/shared/i18n/translate';

function renderedAt(): number {
  return Date.now();
}

function live(detail: PullDetail, now: number): boolean {
  const pull = detail.pull;
  if (pull.state === 'open' || pull.state === 'draft') return detail.checksSummary.pending > 0 || detail.analyses.some((item) => item.status === 'RUNNING');
  if (pull.state !== 'merged' || !pull.mergedAt || now - pull.mergedAt > WATCH_HORIZON_MS) return false;
  const trail = detail.trail;
  if (!trail || !trail.runs.length) return now - pull.mergedAt < 3_600_000;
  return trail.runs.some((run) => run.state === 'queued' || run.state === 'running' || run.state === 'waiting') || trail.deploys.some((deploy) => !deploy.check);
}

export default async function PullPage({ params }: { params: Promise<{ slug: string; repositoryId: string; number: string }> }) {
  const { slug, repositoryId, number } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'delivery'), serverTranslator()]);
  const parsed = Number(number);
  if (!Number.isInteger(parsed) || parsed <= 0) notFound();
  const base = `/p/${project.slug}/delivery`;
  let detail: PullDetail | null = null;
  let error: string | null = null;
  try {
    detail = await pullDetail(project.id, repositoryId, parsed);
  } catch (caught) {
    if (!(caught instanceof DeliveryError)) throw caught;
    error = caught.detail ? `${t(caught.key as MessageKey)} — ${caught.detail}` : t(caught.key as MessageKey);
  }
  const targets = detail ? (await deliveryTargets(project.id)).filter((target) => target.repository.id === repositoryId) : [];
  const ref = { id: project.id, slug: project.slug };
  const now = renderedAt();

  return (
    <div className="page">
      <AutoRefresh when={detail ? live(detail, now) : false} everyMs={detail?.pull.state === 'merged' ? 30000 : 60000} />
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.delivery'), href: `/p/${project.slug}/delivery` }, { label: t('delivery.tab.pulls'), href: `/p/${project.slug}/delivery?tab=pulls` }, ...(detail ? [{ label: `${detail.repository.fullName} #${detail.pull.number}` }] : [])]} />}
        title={detail ? detail.pull.title : t('delivery.pull.title', { number: parsed })}
      />
      {detail ? (
        <PullDetailView project={ref} detail={detail} targets={targets} canOperate={permits(project.access, 'delivery', 'operate')} canConfigure={permits(project.access, 'delivery', 'configure')} />
      ) : (
        <div className="stack">
          <Notice tone="crit">{error ?? t('delivery.error.notFound')}</Notice>
          <div>
            <ButtonLink href={`${base}?tab=pulls`} icon="split">
              {t('delivery.pull.back')}
            </ButtonLink>
          </div>
        </div>
      )}
    </div>
  );
}
