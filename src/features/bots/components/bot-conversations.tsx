'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { BOT_PROVIDERS, CONVERSATION_STATUSES } from '@/core/bots/model';
import type { ConversationListItem } from '@/services/bots/conversations';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { LoadMore } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { listConversationsAction } from '../actions';
import { CONVERSATION_TONE, PROVIDER_ICON } from './bot-bits';

function providerOf(value: string): BotProvider {
  return (BOT_PROVIDERS as readonly string[]).includes(value) ? (value as BotProvider) : 'slack';
}

function statusOf(value: string): ConversationStatus {
  return (CONVERSATION_STATUSES as readonly string[]).includes(value) ? (value as ConversationStatus) : 'open';
}

export function ConversationRows({ botId, items }: { botId: string; items: ConversationListItem[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack-xs">
      {items.map((item) => {
        const provider = providerOf(item.provider);
        const status = statusOf(item.status);
        return (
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
      })}
    </div>
  );
}

export function BotConversations({ botId, initial }: { botId: string; initial: { items: ConversationListItem[]; next: string | null } }) {
  const t = useTranslator();
  const locale = useLocale();
  const [provider, setProvider] = useState<BotProvider | ''>('');
  const [status, setStatus] = useState<ConversationStatus | ''>('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState(initial.items);
  const [next, setNext] = useState(initial.next);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const load = (filter: { provider: BotProvider | ''; status: ConversationStatus | ''; query: string }, cursor: string | null) =>
    start(async () => {
      const result = await listConversationsAction(botId, { provider: filter.provider || null, status: filter.status || null, query: filter.query.trim() || null, cursor });
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setError(null);
      setItems((current) => (cursor ? [...current, ...result.items] : result.items));
      setNext(result.next);
    });

  const filters = { provider, status, query };

  return (
    <Panel title={t('bots.tab.conversations')} icon="message">
      <div className="stack">
        <form
          className="row wrap"
          onSubmit={(event) => {
            event.preventDefault();
            load(filters, null);
          }}
        >
          <div style={{ flex: '0 1 200px', minWidth: 0 }}>
            <SelectBox
              className="select"
              value={provider}
              aria-label={t('bots.conversation.provider')}
              onChange={(event) => {
                const value = event.target.value as BotProvider | '';
                setProvider(value);
                load({ ...filters, provider: value }, null);
              }}
            >
              <option value="">{t('bots.conversation.allProviders')}</option>
              {BOT_PROVIDERS.map((value) => (
                <option key={value} value={value}>
                  {t(`bots.provider.${value}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div style={{ flex: '0 1 200px', minWidth: 0 }}>
            <SelectBox
              className="select"
              value={status}
              aria-label={t('bots.conversation.statusLabel')}
              onChange={(event) => {
                const value = event.target.value as ConversationStatus | '';
                setStatus(value);
                load({ ...filters, status: value }, null);
              }}
            >
              <option value="">{t('bots.conversation.allStatuses')}</option>
              {CONVERSATION_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {t(`bots.conversation.status.${value}`)}
                </option>
              ))}
            </SelectBox>
          </div>
          <input className="input" style={{ flex: '1 1 220px', minWidth: 0 }} value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} placeholder={t('bots.conversation.search')} />
          <button type="submit" className="btn" disabled={pending}>
            {t('bots.conversation.searchButton')}
          </button>
        </form>
        {items.length ? <ConversationRows botId={botId} items={items} /> : <Empty title={t('bots.noConversations')} body={t('bots.noConversationsBody')} />}
        <LoadMore shown={items.length} next={next} pending={pending} error={error ? translateDynamic(locale, error, undefined, error) : null} onMore={() => load(filters, next)} />
      </div>
    </Panel>
  );
}
