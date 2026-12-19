'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS } from '@/core/bots/model';
import type { BotDetail } from '@/services/bots/views';
import type { AnswerMeta } from '@/services/bots/answer';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { tryBotAction } from '../actions';
import { PROVIDER_ICON, channelStatus, channelTone } from './bot-bits';
import { ConversationRows } from './bot-conversations';

interface TryTurn {
  role: 'user' | 'assistant';
  content: string;
  meta?: AnswerMeta;
  handedOff?: string | null;
  error?: string | null;
}

export function AnswerMetaLine({ meta }: { meta: Partial<AnswerMeta> }) {
  const t = useTranslator();
  const format = useFormat();
  const tools = Array.isArray(meta.tools) ? meta.tools : [];
  return (
    <div className="bot-meta">
      {meta.model ? <span className="mono">{meta.model}</span> : null}
      {meta.inputTokens || meta.outputTokens ? <span>{t('bots.meta.tokens', { input: format.number(meta.inputTokens ?? 0), output: format.number(meta.outputTokens ?? 0) })}</span> : null}
      {typeof meta.ms === 'number' && meta.ms > 0 ? <span>{t('bots.meta.seconds', { seconds: format.number(meta.ms / 1000, 1) })}</span> : null}
      {meta.error ? (
        <Chip tone="crit" title={meta.error}>
          {t('bots.meta.failed')}
        </Chip>
      ) : null}
      {tools.map((use, index) => (
        <Chip key={`${use.tool}-${index}`} tone={use.denied ? 'crit' : use.ok ? 'muted' : 'warn'} title={use.denied ? t('bots.meta.denied') : undefined}>
          {use.tool}
          {use.project ? ` · ${use.project}` : ''}
        </Chip>
      ))}
    </div>
  );
}

function TryPanel({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const locale = useLocale();
  const external = data.bot.audience === 'external';
  const [provider, setProvider] = useState<BotProvider>('slack');
  const [asker, setAsker] = useState<'member' | 'outside'>(external ? 'outside' : 'member');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<TryTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () => {
    const text = question.trim();
    if (!text) return;
    const history = turns.filter((turn) => !turn.error).map((turn) => ({ role: turn.role, content: turn.content }));
    setTurns((current) => [...current, { role: 'user', content: text }]);
    setQuestion('');
    setError(null);
    start(async () => {
      const result = await tryBotAction(data.bot.id, { question: text, asker, provider, history: history.slice(-20) });
      if ('meta' in result) setTurns((current) => [...current, { role: 'assistant', content: result.text, meta: result.meta, handedOff: result.handedOff, error: result.error }]);
      else setError(result.error);
    });
  };

  return (
    <Panel
      title={t('bots.try.title')}
      icon="assistant"
      actions={
        turns.length ? (
          <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => setTurns([])}>
            {t('bots.try.clear')}
          </button>
        ) : null
      }
    >
      <div className="bot-try">
        <p className="small muted">{t('bots.try.lede')}</p>
        <div className="row wrap">
          <Segmented<BotProvider> value={provider} onChange={setProvider} options={BOT_PROVIDERS.map((value) => ({ value, label: t(`bots.provider.${value}`) }))} />
          {!external ? (
            <Segmented<'member' | 'outside'>
              value={asker}
              onChange={setAsker}
              options={[
                { value: 'member', label: t('bots.try.asMember') },
                { value: 'outside', label: t('bots.try.asOutside') },
              ]}
            />
          ) : null}
        </div>
        {turns.length ? (
          <div className="messages">
            {turns.map((turn, index) => (
              <div key={index} className={`msg ${turn.role}`}>
                {turn.role === 'assistant' ? (
                  <>
                    <div className="who">
                      <Icon name="bot" size={12} />
                      {data.bot.name}
                      {turn.handedOff ? <Chip tone="warn">{t('bots.try.handedOff')}</Chip> : null}
                    </div>
                    {turn.content ? <Markdown text={turn.content} /> : null}
                    {turn.error ? <div className="notice crit small">{translateDynamic(locale, turn.error, undefined, turn.error)}</div> : null}
                    {turn.meta ? <AnswerMetaLine meta={turn.meta} /> : null}
                  </>
                ) : (
                  <div className="body">{turn.content}</div>
                )}
              </div>
            ))}
            {pending ? (
              <div className="msg assistant">
                <span className="typing">
                  <i />
                  <i />
                  <i />
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <input className="input" style={{ flex: 1, minWidth: 0 }} value={question} maxLength={4000} onChange={(event) => setQuestion(event.target.value)} placeholder={t('bots.try.placeholder', { name: data.bot.name })} disabled={!data.keyReady} />
          <button type="submit" className="btn btn-primary" disabled={pending || !question.trim() || !data.keyReady}>
            {t('bots.try.send')}
          </button>
        </form>
        {error ? <div className="error-text small">{translateDynamic(locale, error, undefined, error)}</div> : null}
      </div>
    </Panel>
  );
}

export function BotOverview({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const format = useFormat();
  const { bot, stats } = data;
  const connected = data.channels.some((channel) => channel.enabled && channel.status === 'connected');
  const meets = stats.meetings > 0 || data.channels.some((channel) => channel.provider === 'meet');
  const steps: { done: boolean; label: string; href: string }[] = [
    { done: Boolean(bot.config.persona.trim()), label: t('bots.check.persona'), href: `/bots/${bot.id}?tab=identity` },
    { done: data.grants.length > 0, label: t('bots.check.access'), href: `/bots/${bot.id}?tab=access` },
    { done: data.knowledge.length > 0, label: t('bots.check.knowledge'), href: `/bots/${bot.id}?tab=knowledge` },
    { done: connected, label: t('bots.check.channel'), href: `/bots/${bot.id}?tab=channels` },
  ];
  return (
    <div className="stack">
      <div className={meets ? 'bot-stats six' : 'bot-stats'}>
        <div className="bot-stat">
          <span className="xs muted">{t('bots.stat.today')}</span>
          <strong>
            {format.number(stats.usedToday)} <span className="small muted">/ {format.number(bot.config.dailyMessages)}</span>
          </strong>
        </div>
        <div className="bot-stat">
          <span className="xs muted">{t('bots.stat.conversations')}</span>
          <strong>{format.number(stats.conversations7d)}</strong>
        </div>
        <div className="bot-stat">
          <span className="xs muted">{t('bots.stat.questions')}</span>
          <strong>{format.number(stats.messages7d)}</strong>
        </div>
        <div className="bot-stat">
          <span className="xs muted">{t('bots.stat.handoffs')}</span>
          <strong>{format.number(stats.handoffs)}</strong>
        </div>
        {meets ? (
          <>
            <Link href={`/bots/${bot.id}?tab=meetings`} className="bot-stat">
              <span className="xs muted">{t('bots.stat.meetings')}</span>
              <strong>
                {format.number(stats.meetings)} {stats.liveMeetings ? <span className="small ok-text">· {t('bots.stat.live', { count: format.number(stats.liveMeetings) })}</span> : null}
              </strong>
            </Link>
            <Link href={`/bots/${bot.id}?tab=meetings`} className="bot-stat">
              <span className="xs muted">{t('bots.stat.openItems')}</span>
              <strong>{format.number(stats.openItems)}</strong>
            </Link>
          </>
        ) : null}
      </div>

      <div className="grid cols-2">
        <Panel title={t('bots.check.title')} icon="check">
          <ul className="bot-checklist">
            {steps.map((step) => (
              <li key={step.href}>
                <Icon name={step.done ? 'check' : 'alert'} size={15} style={{ color: step.done ? 'var(--ok)' : 'var(--warn)', flex: 'none' }} />
                <Link href={step.href} className="small">
                  {step.label}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t('bots.tab.channels')} icon="link">
          {data.channels.length ? (
            <div className="stack-xs">
              {data.channels.map((channel) => (
                <Link key={channel.id} href={`/bots/${bot.id}?tab=channels`} className="bot-row">
                  <span className="row" style={{ minWidth: 0 }}>
                    <Icon name={PROVIDER_ICON[channel.provider]} size={15} />
                    <span className="trunc small">{channel.slack?.teamName || t(`bots.provider.${channel.provider}`)}</span>
                  </span>
                  <Chip tone={channelTone(channel.enabled && bot.enabled, channel.status)}>{t(`bots.channel.status.${channel.enabled ? channelStatus(channel.status) : 'off'}`)}</Chip>
                </Link>
              ))}
            </div>
          ) : (
            <Empty title={t('bots.noChannels')} body={t('bots.noChannelsBody')} />
          )}
        </Panel>
      </div>

      <TryPanel data={data} />

      <Panel
        title={t('bots.recent')}
        icon="message"
        actions={
          data.recent.length ? (
            <Link href={`/bots/${bot.id}?tab=conversations`} className="btn btn-sm btn-ghost">
              {t('bots.recentAll')}
            </Link>
          ) : null
        }
      >
        {data.recent.length ? (
          <ConversationRows botId={bot.id} items={data.recent} />
        ) : (
          <Empty title={t('bots.noConversations')} />
        )}
      </Panel>
    </div>
  );
}
