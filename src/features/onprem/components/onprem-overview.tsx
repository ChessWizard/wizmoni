'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Attention, AttentionTone } from '@/core/onprem/attention';
import { daysUntil } from '@/core/onprem/dates';
import type { InstallationView, OnpremView } from '@/services/onprem/view';
import type { MessageKey, Translator } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Kv, Panel } from '@/shared/ui/primitives';
import { AbilityList } from './installation-form';
import { AccessMark, LicenceChip, SupportChip, UpgradeChip, useSince } from './onprem-bits';

const TONE_ICON: Record<AttentionTone, IconName> = { crit: 'alert', warn: 'alert', info: 'info' };

export function attentionTitle(t: Translator, item: Attention): string {
  return t(`onprem.attention.${item.key}` as MessageKey, item.params);
}

export function AttentionList({ items, slug }: { items: readonly Attention[]; slug: string }) {
  const t = useTranslator();
  return (
    <ul className="op-attention">
      {items.map((item) => (
        <li key={item.key} data-tone={item.tone}>
          <Icon name={TONE_ICON[item.tone]} size={16} />
          <div className="grow">
            <strong className="break">{attentionTitle(t, item)}</strong>
            <p className="xs muted break">{t(`onprem.attention.${item.key}.body` as MessageKey, item.params)}</p>
          </div>
          <Link className="btn btn-sm btn-ghost" href={`/p/${slug}/onprem?tab=${item.tab}`}>
            {t('common.open')}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function lastSeen(installation: Pick<InstallationView, 'servers'>): number | null {
  const seen = installation.servers.flatMap((server) => (server.connected && server.lastSeenAt !== null ? [server.lastSeenAt] : []));
  return seen.length ? Math.min(...seen) : null;
}

function NextVersion({ installation }: { installation: InstallationView }) {
  const t = useTranslator();
  const format = useFormat();
  const { offer } = installation;
  const shown = offer.next ?? offer.newest;
  const security = offer.security !== null;
  return (
    <div className={`panel tile${security ? ' crit' : ''}`}>
      <span className="tile-label">
        <Icon name="package" size={14} />
        {t('onprem.tile.next')}
      </span>
      <span className="tile-value small">{shown ?? '—'}</span>
      <span className="tile-sub">
        {!offer.newest ? t(installation.version ? 'onprem.tile.upToDate' : 'onprem.tile.noRelease') : offer.blocked && !offer.next ? t(`onprem.blocked.${offer.blocked}`) : security ? t('onprem.tile.security') : t('onprem.tile.behind', { count: offer.behind })}
        {offer.deadline ? ` · ${t('onprem.tile.deadline', { date: format.day(offer.deadline) })}` : ''}
      </span>
    </div>
  );
}

function LicenceTile({ installation }: { installation: InstallationView }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const { licence } = installation;
  const left = licence?.expiresAt ? daysUntil(licence.expiresAt, now) : null;
  const tone = !licence || licence.state === 'expiring' ? ' warn' : licence.state === 'expired' ? ' crit' : '';
  return (
    <div className={`panel tile${tone}`}>
      <span className="tile-label">
        <Icon name="shield" size={14} />
        {t('onprem.tile.licence')}
      </span>
      <span className="tile-value small">{!licence ? t(installation.withdrawnLicence ? 'onprem.licenceState.withdrawn' : 'onprem.tile.none') : left === null ? t('onprem.tile.noEnd') : licence.state === 'expired' ? t('onprem.licenceState.expired') : t('onprem.tile.daysLeft', { count: left })}</span>
      <span className="tile-sub">{!licence ? (installation.withdrawnLicence ?? t('onprem.tile.noLicence')) : licence.expiresAt ? t('onprem.tile.until', { date: format.day(licence.expiresAt) }) : licence.planName || licence.serial}</span>
    </div>
  );
}

export function OnpremOverview({ data, installation }: { data: OnpremView; installation: InstallationView }) {
  const t = useTranslator();
  const format = useFormat();
  const since = useSince();
  const connected = installation.servers.filter((server) => server.connected).length;
  const seen = lastSeen(installation);
  const recent = installation.history.slice(0, 5);
  return (
    <>
      <div className="grid cols-4">
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="layers" size={14} />
            {t('onprem.tile.version')}
          </span>
          <span className="tile-value small">{installation.version ?? t('onprem.tile.unknown')}</span>
          <span className="tile-sub">
            {installation.version && installation.versionAt ? t(`onprem.versionFrom.${installation.versionFrom ?? 'typed'}` as MessageKey, { date: format.date(installation.versionAt) }) : t('onprem.tile.versionUnknown')}
          </span>
        </div>
        <NextVersion installation={installation} />
        <LicenceTile installation={installation} />
        <div className="panel tile">
          <span className="tile-label">
            <Icon name="server" size={14} />
            {t('onprem.tile.servers')}
          </span>
          <span className="tile-value small">{installation.access === 'connected' ? t('onprem.tile.connected', { connected, total: installation.servers.length }) : format.number(installation.servers.length)}</span>
          <span className="tile-sub">{seen ? t('onprem.tile.seen', { time: since(seen) }) : t(installation.access === 'connected' ? 'onprem.tile.neverSeen' : 'onprem.tile.byHand')}</span>
        </div>
      </div>
      <div className="split">
        <div className="stack-lg">
          <Panel title={t('onprem.attention.title')} icon="alert">
            {installation.attention.length ? (
              <AttentionList items={installation.attention} slug={data.project.slug} />
            ) : (
              <p className="row small">
                <Icon name="check" size={16} className="ok-text" />
                {t('onprem.attention.none')}
              </p>
            )}
          </Panel>
          {recent.length ? (
            <Panel title={t('onprem.recent')} icon="clock">
              <ul className="op-rows">
                {recent.map((upgrade) => (
                  <li key={upgrade.id}>
                    <UpgradeChip state={upgrade.state} />
                    <span className="grow small break">{t(upgrade.kind === 'rollback' ? 'onprem.history.back' : upgrade.from ? 'onprem.history.line' : 'onprem.history.first', { from: upgrade.from ?? '', to: upgrade.to })}</span>
                    <span className="xs muted">{since(upgrade.endedAt ?? upgrade.startedAt ?? upgrade.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
        <Panel title={t('onprem.about')} icon="info">
          <div className="stack">
            <Kv
              items={[
                [t('onprem.field.product'), installation.product.name],
                [t('onprem.field.mode'), t(`onprem.mode.${installation.mode}`)],
                [t('onprem.field.channel'), t(`onprem.channel.${installation.channel}`)],
                [t('onprem.support.title'), <SupportChip key="support" state={installation.support} />],
                ...(installation.licence ? ([[t('onprem.tile.licence'), <LicenceChip key="licence" state={installation.licence.state} />]] as [string, ReactNode][]) : []),
                [t('onprem.field.access'), <AccessMark key="access" access={installation.access} />],
              ]}
            />
            <AbilityList access={installation.access} />
            {installation.notes ? <div className="op-notes small">{installation.notes}</div> : null}
          </div>
        </Panel>
      </div>
    </>
  );
}
