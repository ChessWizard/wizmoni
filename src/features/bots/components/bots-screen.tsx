'use client';

import Link from 'next/link';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS } from '@/core/bots/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { BotSummary } from '@/services/bots/repo';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ButtonLink, Chip, Empty, Notice, PageHead } from '@/shared/ui/primitives';
import { PROVIDER_ICON, channelStatus, channelTone } from './bot-bits';

export interface BotsScreenData {
  bots: BotSummary[];
  usedToday: Record<string, number>;
  keyReady: boolean;
  jobsOn: boolean;
}

function providerOf(value: string): BotProvider {
  return (BOT_PROVIDERS as readonly string[]).includes(value) ? (value as BotProvider) : 'slack';
}

export function BotsScreen({ data }: { data: BotsScreenData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const ask = allowed('bots.claude') ? (
    <ButtonLink href="/bots/advisor" icon="assistant">
      {t('bots.advisor.open')}
    </ButtonLink>
  ) : null;
  const create = allowed('bots.manage') ? (
    <ButtonLink href="/bots/new" variant="primary" icon="plus">
      {t('bots.new')}
    </ButtonLink>
  ) : null;
  const bring = allowed('bots.manage') && allowed('bots.transfer') ? (
    <ButtonLink href="/bots/new?from=file" icon="upload">
      {t('bots.transfer.import')}
    </ButtonLink>
  ) : null;
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.console')} title={t('bots.title')} lede={t('bots.lede')} actions={ask || create ? <>{ask}{bring}{create}</> : null} />
      {!data.keyReady ? <Notice tone="warn">{t('bots.noKey')}</Notice> : null}
      {!data.jobsOn ? <Notice tone="warn">{t('bots.jobsOff')}</Notice> : null}
      {data.bots.length === 0 ? (
        <div className="panel">
          <Empty title={t('bots.empty.title')} body={t('bots.empty.body')} action={create ? <div className="row wrap" style={{ justifyContent: 'center' }}>{create}{bring}</div> : null} />
        </div>
      ) : (
        <div className="grid cols-3">
          {data.bots.map((bot) => (
            <Link key={bot.id} href={`/bots/${bot.id}`} className="panel pad stack bot-tile">
              <div className="row spread">
                <div className="row" style={{ minWidth: 0 }}>
                  <Icon name="bot" />
                  <h3 className="trunc">{bot.name}</h3>
                </div>
                <Chip tone={bot.enabled ? 'ok' : 'muted'}>{bot.enabled ? t('bots.on') : t('bots.off')}</Chip>
              </div>
              <div className="row wrap">
                <Chip tone="accent">{t(`bots.purpose.${bot.purpose}`)}</Chip>
                <Chip tone={bot.audience === 'external' ? 'warn' : 'info'}>{t(`bots.audience.${bot.audience}`)}</Chip>
              </div>
              {bot.description ? <p className="small bot-clamp">{bot.description}</p> : null}
              <div className="row wrap">
                {bot.channels.length ? (
                  bot.channels.map((channel) => {
                    const provider = providerOf(channel.provider);
                    return (
                      <Chip key={channel.id} tone={channelTone(channel.enabled && bot.enabled, channel.status)} title={t(`bots.channel.status.${channel.enabled ? channelStatus(channel.status) : 'off'}`)}>
                        <Icon name={PROVIDER_ICON[provider]} size={12} />
                        {t(`bots.provider.${provider}`)}
                      </Chip>
                    );
                  })
                ) : (
                  <span className="xs muted">{t('bots.noChannels')}</span>
                )}
              </div>
              <div className="row wrap xs muted">
                <span>{t('bots.card.projects', { count: bot.projects })}</span>
                <span>·</span>
                <span>{t('bots.card.knowledge', { count: bot.knowledge })}</span>
                <span>·</span>
                <span>{t('bots.card.conversations', { count: format.amount(bot.conversations) })}</span>
                <span>·</span>
                <span>{t('bots.card.today', { count: data.usedToday[bot.id] ?? 0 })}</span>
              </div>
              <div className="row spread xs muted">
                <span>{bot.lastMessageAt ? t('bots.card.last', { time: format.ago(bot.lastMessageAt) }) : t('bots.card.never')}</span>
                {bot.handoffs.count ? <Chip tone="warn">{t('bots.card.handoffs', { count: format.amount(bot.handoffs) })}</Chip> : null}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
