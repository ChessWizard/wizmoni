import { permits } from '@/core/auth/claims';
import { notFound } from 'next/navigation';
import { requireUser } from '@/services/auth/guard';
import type { ConflictView } from '@/services/delivery/conflicts';
import { conflictView } from '@/services/delivery/conflicts';
import { DeliveryError } from '@/services/delivery/repos';
import { serverTranslator } from '@/services/panel/translator';
import type { MessageKey } from '@/shared/i18n/translate';
import { ButtonLink, Notice, PageHead, Trail } from '@/shared/ui/primitives';
import { ConflictResolver } from '@/features/delivery/components/conflict-resolver';
import { loadProjectArea } from '@/features/projects/load';

export default async function ConflictsPage({ params }: { params: Promise<{ slug: string; repositoryId: string; number: string }> }) {
  const { slug, repositoryId, number } = await params;
  const [, project, t] = await Promise.all([requireUser(), loadProjectArea(slug, 'delivery'), serverTranslator()]);
  const parsed = Number(number);
  if (!Number.isInteger(parsed) || parsed <= 0) notFound();
  const pullHref = `/p/${project.slug}/delivery/pull/${repositoryId}/${parsed}`;
  let view: ConflictView | null = null;
  let error: string | null = null;
  try {
    view = await conflictView(project.id, repositoryId, parsed);
  } catch (caught) {
    if (!(caught instanceof DeliveryError)) throw caught;
    error = caught.detail ? `${t(caught.key as MessageKey)} — ${caught.detail}` : t(caught.key as MessageKey);
  }
  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('nav.delivery'), href: `/p/${project.slug}/delivery` }, ...(view ? [{ label: `${view.repository.fullName} #${view.number}`, href: pullHref }] : [])]} />}
        title={view ? t('delivery.conflict.title', { title: view.title }) : t('delivery.pull.title', { number: parsed })}
        lede={t('delivery.conflict.lede')}
        actions={
          <ButtonLink href={pullHref} icon="split">
            {t('delivery.conflict.backToPull')}
          </ButtonLink>
        }
      />
      {view ? (
        view.blocker ? (
          <Notice tone="warn">{t(`delivery.conflict.blocker.${view.blocker}` as MessageKey)}</Notice>
        ) : (
          <ConflictResolver project={{ id: project.id, slug: project.slug }} view={view} canOperate={permits(project.access, 'delivery', 'operate')} />
        )
      ) : (
        <Notice tone="crit">{error ?? t('delivery.error.notFound')}</Notice>
      )}
    </div>
  );
}
