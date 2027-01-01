'use client';

import Link from 'next/link';
import { useState } from 'react';
import { tellsEnd } from '@/core/notifications/types';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { ActionButton, LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, PageHead, Panel } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { loadNotificationsAction, markReadAction, setChannelEnabledAction, testChannelsAction } from '../actions';
import type { ChannelRow } from './channel-dialog';
import { ChannelDialog, channelLabel } from './channel-dialog';
import { useAllowed } from '@/features/access/components/access-provider';

export interface NotificationRow {
  id: string;
  kind: string;
  severity: 'INFO' | 'WARN' | 'CRIT';
  titleKey: string;
  bodyKey: string | null;
  params: Record<string, string | number>;
  link: string | null;
  findingId: string | null;
  analysisId: string | null;
  actions: {
    source: 'playbook' | 'analysis' | 'rule';
    summary?: string;
    risk?: string;
    steps: { title: string; detail?: string; urgency?: string }[];
    watch?: string[];
    model?: string | null;
    reused?: boolean;
  } | null;
  read: boolean;
  at: number;
  deliveries: { channel: string; ok: boolean; error: string | null }[];
}

const URGENCY_TONE = { now: 'crit', soon: 'warn', later: 'info' } as const;

function ActionPlan({ plan }: { plan: NonNullable<NotificationRow['actions']> }) {
  const t = useTranslator();
  return (
    <details className="plan" open={false}>
      <summary className="small" style={{ cursor: 'pointer', marginTop: 6 }}>
        <Icon name="assistant" size={13} /> {t('notifications.plan', { count: plan.steps.length })}
        {' · '}
        <span className="faint">{plan.source === 'playbook' ? t('notifications.planPlaybook') : plan.source === 'analysis' ? t('notifications.planClaude', { model: plan.model ?? 'Claude' }) : t('notifications.planRule')}</span>
      </summary>
      <div className="stack" style={{ gap: 6, marginTop: 6 }}>
        {plan.summary ? <div className="small"><InlineMarkdown text={plan.summary} /></div> : null}
        <ol className="plan-steps">
          {plan.steps.map((step, index) => (
            <li key={index}>
              <b>{step.title}</b>
              {step.urgency && step.urgency in URGENCY_TONE ? (
                <>
                  {' '}
                  <Chip tone={URGENCY_TONE[step.urgency as keyof typeof URGENCY_TONE]}>{t(`analysis.urgency.${step.urgency}` as MessageKey)}</Chip>
                </>
              ) : null}
              {step.detail ? <div>{step.detail}</div> : null}
            </li>
          ))}
        </ol>
        {plan.watch?.length ? (
          <div className="row wrap">
            <span className="eyebrow">{t('analysis.watch')}</span>
            {plan.watch.map((item, index) => (
              <Chip key={index} tone="info">
                {item}
              </Chip>
            ))}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function InboxItem({ item, slug, projectId, onRead }: { item: NotificationRow; slug: string; projectId: string; onRead: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const title = translateDynamic(locale, item.titleKey, item.params, item.titleKey);
  return (
    <div className="finding" style={{ opacity: item.read ? 0.72 : 1 }}>
      <span className={`sev-bar ${tellsEnd(item.kind) ? 'OK' : item.severity}`} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="row spread wrap">
          <span className="row" style={{ gap: 8 }}>
            <span className="xs faint">{translateDynamic(locale, `notif.kind.${item.kind}`, undefined, item.kind)}</span>
            {tellsEnd(item.kind) ? <Chip tone="ok">{t('notifications.resolved')}</Chip> : <SeverityChip severity={item.severity} />}
          </span>
          <span className="xs faint" title={format.dateTime(item.at)}>
            {format.ago(item.at)}
          </span>
        </div>
        <div className="title small" style={{ marginTop: 4 }}>
          {item.link ? <Link href={item.link}>{title}</Link> : title}
        </div>
        {item.bodyKey ? <div className="msg">{translateDynamic(locale, item.bodyKey, item.params)}</div> : null}
        {item.actions?.steps.length ? <ActionPlan plan={item.actions} /> : null}
        <div className="row wrap" style={{ marginTop: 6 }}>
          {item.deliveries.map((delivery, index) => (
            <Chip key={index} tone={delivery.ok ? 'ok' : 'crit'} title={delivery.error ?? undefined}>
              <Icon name={delivery.ok ? 'check' : 'x'} size={11} />
              {delivery.channel}
            </Chip>
          ))}
          {item.findingId && item.kind !== 'finding.resolved' ? (
            <Link className="xs" href={`/p/${slug}/insights?f=${item.findingId}&analyse=1`}>
              <Icon name="assistant" size={12} /> {t('notifications.analyse')}
            </Link>
          ) : null}
          {item.analysisId ? (
            <Link className="xs" href={`/p/${slug}/insights?tab=analyses&a=${item.analysisId}`}>
              <Icon name="external" size={12} /> {t('notifications.openAnalysis')}
            </Link>
          ) : null}
        </div>
      </div>
      {!item.read ? (
        <button
          type="button"
          className="icon-btn"
          title={t('notifications.markRead')}
          onClick={() => {
            onRead();
            void markReadAction(projectId, [item.id]);
          }}
        >
          <Icon name="check" size={16} />
        </button>
      ) : null}
    </div>
  );
}

function ChannelCard({ channel, onOpen }: { channel: ChannelRow; onOpen: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const last = channel.deliveries[0] ?? null;
  const body = (
    <>
      <div className="row spread wrap">
        <span className="row" style={{ minWidth: 0 }}>
          <Icon name="send" size={14} />
          <b style={{ overflowWrap: 'anywhere' }}>{channel.name}</b>
          <Chip tone="accent">{channelLabel(channel.kind, t)}</Chip>
        </span>
        <Chip tone={channel.enabled ? 'ok' : 'muted'}>{channel.enabled ? t('flow.on') : t('flow.off')}</Chip>
      </div>
      <div className="small muted">
        {t('channel.summary', {
          severity: t(`severity.${channel.minSeverity}`),
          kinds: channel.kinds.length ? channel.kinds.map((kind) => translateDynamic(locale, `notif.kind.${kind}`, undefined, kind)).join(', ') : t('channel.allKindsShort'),
        })}
        {' · '}
        {channel.locale === 'tr' ? 'Türkçe' : 'English'}
      </div>
      {channel.target ? <div className="xs faint mono channel-url">{channel.config?.kind === 'slack' || channel.config?.kind === 'webhook' ? channel.config.url : channel.target}</div> : null}
      {last ? (
        <div className={`xs ${last.ok ? 'faint' : 'error-text'}`}>
          {last.ok ? t('channel.lastOk', { ago: format.ago(last.at) }) : t('channel.lastFail', { ago: format.ago(last.at), error: last.error ?? '' })}
        </div>
      ) : null}
    </>
  );
  if (!allowed('notifications.channels')) return <div className="action-card">{body}</div>;
  return (
    <div className="action-card">
      <button type="button" className="channel-card stack" style={{ gap: 6, border: 0, background: 'none', padding: 0 }} onClick={onOpen} aria-label={t('channel.edit', { name: channel.name })}>
        {body}
      </button>
      <div className="row">
        <button type="button" className="btn btn-sm" onClick={onOpen}>
          <Icon name="settings" size={14} />
          {t('channel.details')}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void setChannelEnabledAction(channel.id, !channel.enabled)}>
          {channel.enabled ? t('flow.disable') : t('flow.enable')}
        </button>
      </div>
    </div>
  );
}

export function NotificationsScreen({
  project,
  first,
  unread,
  channels,
  mailReady,
}: {
  project: { id: string; slug: string };
  first: PageOf<NotificationRow>;
  unread: number;
  channels: ChannelRow[];
  mailReady: boolean;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const inbox = usePaged(first, (cursor) => loadNotificationsAction(project.id, cursor) as Promise<PageOf<NotificationRow>>);
  const [dialog, setDialog] = useState<{ channel: ChannelRow | null } | null>(null);
  const [locallyRead, setLocallyRead] = useState<Set<string>>(new Set());
  const items = inbox.items.map((item) => (locallyRead.has(item.id) ? { ...item, read: true } : item));
  const markLocal = (ids: string[] | 'all') => {
    const only = ids === 'all' ? null : new Set(ids);
    inbox.update((item) => (!only || only.has(item.id) ? { ...item, read: true } : item));
    setLocallyRead((current) => new Set([...current, ...(only ? [...only] : items.map((item) => item.id))]));
  };
  const unreadLeft = Math.max(0, unread - inbox.items.filter((item) => !item.read && locallyRead.has(item.id)).length);
  return (
    <div className="page">
      <PageHead
        eyebrow={t('nav.section.respond')}
        title={t('notifications.title')}
        lede={t('notifications.lede')}
        actions={
          unreadLeft ? (
            <ActionButton
              action={async () => {
                markLocal('all');
                await markReadAction(project.id);
              }}
              icon="check"
            >
              {t('notifications.markAll', { count: unreadLeft })}
            </ActionButton>
          ) : null
        }
      />
      <div className="split">
        <Panel title={t('notifications.inbox')} icon="bell">
          {items.length === 0 ? (
            <Empty title={t('notifications.none')} />
          ) : (
            <div className="stack">
              {items.map((item) => (
                <InboxItem key={item.id} item={item} slug={project.slug} projectId={project.id} onRead={() => markLocal([item.id])} />
              ))}
              <LoadMore shown={items.length} next={inbox.next} pending={inbox.pending} error={inbox.error} onMore={inbox.loadMore} />
            </div>
          )}
        </Panel>
        <div className="stack-lg">
          <Panel
            title={t('notifications.channels')}
            icon="send"
            actions={
              allowed('notifications.channels') ? (
                <div className="row">
                  {channels.length ? (
                    <ActionButton action={() => testChannelsAction(project.id)} small icon="zap" variant="ghost" title={t('channel.test')}>
                      {null}
                    </ActionButton>
                  ) : null}
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setDialog({ channel: null })} title={t('channel.add')}>
                    <Icon name="plus" size={14} />
                    {t('channel.addShort')}
                  </button>
                </div>
              ) : null
            }
          >
            {channels.length === 0 ? (
              <div className="muted small">{t('notifications.noChannels')}</div>
            ) : (
              <div className="stack">
                {channels.map((channel) => (
                  <ChannelCard key={channel.id} channel={channel} onOpen={() => setDialog({ channel })} />
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
      {dialog ? <ChannelDialog key={dialog.channel?.id ?? 'new'} projectId={project.id} channel={dialog.channel} open onClose={() => setDialog(null)} mailReady={mailReady} /> : null}
    </div>
  );
}
