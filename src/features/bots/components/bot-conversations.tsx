'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { BOT_PROVIDERS, CONVERSATION_STATUSES } from '@/core/bots/model';
import { addCalendarDays, parseDay, zonedInstant } from '@/core/time/zone';
import type { ConversationListItem } from '@/services/bots/conversation-reads';
import type { Unread } from '@/services/bots/stores/read';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { listConversationsAction } from '../actions';
import { deleteConversationsAction, setConversationsStatusAction } from '../storage-actions';
import type { SendingNumber } from '../templates/send-dialog';
import { TemplateSendDialog } from '../templates/send-dialog';
import { CONVERSATION_TONE, PROVIDER_ICON } from './bot-bits';
import type { TalkFilter } from './talk-dialogs';
import { ExportDialog } from './talk-dialogs';

const PICKED_MAX = 200;

function providerOf(value: string): BotProvider {
  return (BOT_PROVIDERS as readonly string[]).includes(value) ? (value as BotProvider) : 'slack';
}

function statusOf(value: string): ConversationStatus {
  return (CONVERSATION_STATUSES as readonly string[]).includes(value) ? (value as ConversationStatus) : 'open';
}

function dayStart(value: string, zone: string, later = 0): number | null {
  const day = parseDay(value);
  if (!day) return null;
  const date = later ? addCalendarDays(day, later) : day;
  return zonedInstant(date.year, date.month, date.day, 0, 0, zone);
}

export function ConversationRows({ botId, items, picked, onPick }: { botId: string; items: ConversationListItem[]; picked?: ReadonlySet<string>; onPick?: (id: string, on: boolean) => void }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack-xs">
      {items.map((item) => {
        const provider = providerOf(item.provider);
        const status = statusOf(item.status);
        const row = (
          <Link key={item.id} href={`/bots/${botId}/conversations/${item.id}`} className="bot-row">
            <span className="stack-xs" style={{ minWidth: 0 }}>
              <span className="row" style={{ minWidth: 0 }}>
                <Icon name={PROVIDER_ICON[provider]} size={14} />
                <span className="trunc small">{item.title}</span>
              </span>
              <span className="xs muted">{[t(`bots.provider.${provider}`), item.contactName, t('bots.conversation.messages', { count: item.messageCount }), format.ago(item.lastMessageAt)].filter(Boolean).join(' · ')}</span>
            </span>
            <Chip tone={CONVERSATION_TONE[status]}>{t(`bots.conversation.status.${status}`)}</Chip>
          </Link>
        );
        if (!picked || !onPick) return row;
        return (
          <div key={item.id} className="bot-row-pick">
            <input type="checkbox" checked={picked.has(item.id)} aria-label={t('bots.conversation.pick', { title: item.title })} onChange={(event) => onPick(item.id, event.target.checked)} />
            {row}
          </div>
        );
      })}
    </div>
  );
}

export interface ConversationsShown {
  items: ConversationListItem[];
  next: string | null;
  unread: Unread | null;
  cut: boolean;
}

export function BotConversations({ botId, initial, person = '', numbers }: { botId: string; initial: ConversationsShown; person?: string; numbers: readonly SendingNumber[] }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const zone = useTimeZone();
  const [template, setTemplate] = useState(false);
  const [exporting, setExporting] = useState<'filter' | 'picked' | null>(null);
  const locale = useLocale();
  const [form, setForm] = useState({ provider: '' as BotProvider | '', status: '' as ConversationStatus | '', query: '', person, from: '', to: '' });
  const [shown, setShown] = useState(initial);
  const [narrowed, setNarrowed] = useState(Boolean(person));
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const { items, next, unread, cut } = shown;

  const filterOf = (values: typeof form): TalkFilter => ({ provider: values.provider, status: values.status, query: values.query, person: values.person, from: dayStart(values.from, zone), to: dayStart(values.to, zone, 1) });

  const load = (values: typeof form, cursor: string | null) =>
    start(async () => {
      const filter = filterOf(values);
      const answer = await listConversationsAction(botId, { provider: filter.provider || null, status: filter.status || null, query: filter.query.trim() || null, person: filter.person || null, from: filter.from, to: filter.to, cursor });
      if ('error' in answer) {
        setError(answer.error);
        return;
      }
      setError(null);
      setShown((current) => (cursor ? { ...answer, items: [...current.items, ...answer.items] } : answer));
      setNarrowed(Boolean(filter.provider || filter.status || filter.query.trim() || filter.person || filter.from || filter.to));
      if (!cursor) setPicked(new Set());
    });

  const change = (patch: Partial<typeof form>, now = true) => {
    const values = { ...form, ...patch };
    setForm(values);
    if (now) load(values, null);
  };

  const pick = (id: string, on: boolean) =>
    setPicked((current) => {
      const after = new Set(current);
      if (on && after.size < PICKED_MAX) after.add(id);
      else after.delete(id);
      return after;
    });

  const finish = (done: FormResult) => {
    setResult(done);
    if (done && 'ok' in done) load(form, null);
  };

  const chosen = items.filter((item) => picked.has(item.id));

  return (
    <Panel
      title={t('bots.tab.conversations')}
      icon="message"
      actions={
        <span className="row wrap">
          {items.length ? (
            <button type="button" className="btn btn-sm" onClick={() => setExporting('filter')}>
              <Icon name="download" size={14} />
              {t('bots.export.open')}
            </button>
          ) : null}
          {numbers.length && allowed('bots.conversations.reply') ? (
            <button type="button" className="btn btn-sm" onClick={() => setTemplate(true)}>
              <Icon name="template" size={14} />
              {t('whatsapp.templates.send')}
            </button>
          ) : null}
        </span>
      }
    >
      {template ? <TemplateSendDialog botId={botId} receiver={null} numbers={numbers} onClose={() => setTemplate(false)} /> : null}
      {exporting ? <ExportDialog botId={botId} filter={filterOf(form)} ids={exporting === 'picked' ? chosen.map((item) => item.id) : []} onClose={() => setExporting(null)} /> : null}
      <div className="stack">
        <form
          className="bot-talk-filter"
          onSubmit={(event) => {
            event.preventDefault();
            load(form, null);
          }}
        >
          <div className="bot-talk-pick">
            <SelectBox className="select" value={form.provider} aria-label={t('bots.conversation.provider')} onChange={(event) => change({ provider: event.target.value as BotProvider | '' })}>
              <option value="">{t('bots.conversation.allProviders')}</option>
              {BOT_PROVIDERS.filter((value) => value !== 'meet').map((value) => (
                <option key={value} value={value}>
                  {t(`bots.provider.${value}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="bot-talk-pick">
            <SelectBox className="select" value={form.status} aria-label={t('bots.conversation.statusLabel')} onChange={(event) => change({ status: event.target.value as ConversationStatus | '' })}>
              <option value="">{t('bots.conversation.allStatuses')}</option>
              {CONVERSATION_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(`bots.conversation.status.${value}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <label className="field bot-talk-day">
            <span className="xs muted">{t('bots.conversation.from')}</span>
            <input className="input" type="date" value={form.from} max={form.to || undefined} onChange={(event) => change({ from: event.target.value })} />
          </label>
          <label className="field bot-talk-day">
            <span className="xs muted">{t('bots.conversation.to')}</span>
            <input className="input" type="date" value={form.to} min={form.from || undefined} onChange={(event) => change({ to: event.target.value })} />
          </label>
          <input className="input bot-talk-query" value={form.query} maxLength={200} aria-label={t('bots.conversation.search')} onChange={(event) => change({ query: event.target.value }, false)} placeholder={t('bots.conversation.search')} />
          <button type="submit" className="btn" disabled={pending} aria-busy={pending}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('bots.conversation.searchButton')}
          </button>
        </form>
        {form.person ? (
          <div className="row wrap">
            <Chip tone="info">{t('bots.conversation.onePerson', { name: items.find((item) => item.contactName)?.contactName || form.person })}</Chip>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => change({ person: '' })}>
              <Icon name="x" size={12} />
              {t('bots.conversation.everyone')}
            </button>
          </div>
        ) : null}
        {unread ? <Notice tone="warn">{t('bots.conversation.unreadSearch', { store: unread.store, reason: unread.reason })}</Notice> : null}
        {cut ? <Notice tone="warn">{t('bots.conversation.cutSearch')}</Notice> : null}
        {items.length ? (
          <>
            <div className="bot-picked row wrap spread">
              <label className="check small">
                <input type="checkbox" checked={chosen.length > 0 && chosen.length === Math.min(items.length, PICKED_MAX)} onChange={(event) => setPicked(new Set(event.target.checked ? items.slice(0, PICKED_MAX).map((item) => item.id) : []))} />
                {chosen.length ? t('bots.conversation.picked', { count: chosen.length }) : t('bots.conversation.pickAll')}
              </label>
              {chosen.length ? (
                <span className="row wrap">
                  {allowed('bots.conversations.reply') ? (
                    <button type="button" className="btn btn-sm" disabled={pending} onClick={() => start(async () => finish(await setConversationsStatusAction(botId, chosen.map((item) => item.id), 'closed')))}>
                      {t('bots.conversation.close')}
                    </button>
                  ) : null}
                  <button type="button" className="btn btn-sm" onClick={() => setExporting('picked')}>
                    <Icon name="download" size={14} />
                    {t('bots.export.open')}
                  </button>
                  {allowed('bots.conversations.delete') ? (
                    <ConfirmButton small variant="danger" icon="trash" label={t('common.delete')} title={t('bots.conversation.deleteManyTitle', { count: chosen.length })} body={t('bots.conversation.deleteBody')} confirmLabel={t('common.delete')} disabled={pending} onConfirm={async () => finish(await deleteConversationsAction(botId, chosen.map((item) => item.id)))} />
                  ) : null}
                </span>
              ) : null}
            </div>
            <ConversationRows botId={botId} items={items} picked={picked} onPick={pick} />
          </>
        ) : (
          <Empty title={t(narrowed ? 'bots.conversation.noMatch' : 'bots.noConversations')} body={t(narrowed ? 'bots.conversation.noMatchBody' : 'bots.noConversationsBody')} />
        )}
        <FormResultLine result={result} />
        <LoadMore shown={items.length} next={next} pending={pending} error={error ? translateDynamic(locale, error, undefined, error) : null} onMore={() => load(form, next)} />
      </div>
    </Panel>
  );
}
