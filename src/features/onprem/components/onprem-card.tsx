'use client';

import type { InstallationSummary } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { ButtonLink, Panel } from '@/shared/ui/primitives';
import { AccessMark, LicenceChip, SupportChip, useSince } from './onprem-bits';
import { AttentionList } from './onprem-overview';

export function OnpremCard({ slug, summary }: { slug: string; summary: InstallationSummary | null }) {
  const t = useTranslator();
  const format = useFormat();
  const since = useSince();
  const base = `/p/${slug}/onprem`;
  if (!summary)
    return (
      <Panel title={t('onprem.title')} icon="server" actions={<ButtonLink href={base} small variant="primary">{t('onprem.card.setUp')}</ButtonLink>}>
        <p className="small muted op-lede">{t('onprem.card.none')}</p>
      </Panel>
    );
  return (
    <Panel title={t('onprem.card.title', { product: summary.product, customer: summary.customer })} icon="server" actions={<ButtonLink href={base} small variant="ghost">{t('common.open')}</ButtonLink>}>
      <div className="stack">
        <dl className="op-figures">
          <div>
            <dt>{t('onprem.tile.version')}</dt>
            <dd>
              <strong className="mono">{summary.version ?? t('onprem.tile.unknown')}</strong>
              <SupportChip state={summary.support} />
            </dd>
          </div>
          <div>
            <dt>{t('onprem.tile.next')}</dt>
            <dd>
              <strong className="mono">{summary.newest ?? '—'}</strong>
            </dd>
          </div>
          <div>
            <dt>{t('onprem.tile.licence')}</dt>
            <dd>
              {summary.licence ? <LicenceChip state={summary.licence.state} /> : <strong>{t('onprem.tile.none')}</strong>}
              {summary.licence?.expiresAt ? <span className="xs muted">{format.day(summary.licence.expiresAt)}</span> : null}
            </dd>
          </div>
          <div>
            <dt>{t('onprem.tile.servers')}</dt>
            <dd>
              <strong>{summary.access === 'connected' ? t('onprem.tile.connected', { connected: summary.servers.connected, total: summary.servers.total }) : format.number(summary.servers.total)}</strong>
              {summary.lastSeenAt ? <span className="xs muted">{since(summary.lastSeenAt)}</span> : <AccessMark access={summary.access} />}
            </dd>
          </div>
        </dl>
        {summary.attention.length ? <AttentionList items={summary.attention} slug={slug} /> : null}
      </div>
    </Panel>
  );
}
