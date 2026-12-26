'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import { SHARED_LIMITS } from '@/core/bots/files';
import type { BotProvider } from '@/core/bots/model';
import { BOT_PROVIDERS } from '@/core/bots/model';
import type { BotDetail } from '@/services/bots/views';
import type { AnswerMeta, SourceUse } from '@/services/bots/answer';
import { SOURCE_USE_KINDS } from '@/core/bots/sources';
import type { Feature } from '@/core/auth/features';
import type { FileView } from '@/core/files/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { AttachButton, AttachmentList, DropArea } from '@/features/claude-files/components/attach';
import { FileCards } from '@/features/claude-files/components/file-cards';
import { filesPasted, useAttachments } from '@/features/claude-files/use-attachments';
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
  files?: FileView[];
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
      {meta.cacheReadTokens || meta.cacheWriteTokens ? <span>{t('bots.meta.cache', { read: format.number(meta.cacheReadTokens ?? 0), written: format.number(meta.cacheWriteTokens ?? 0) })}</span> : null}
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

export const SOURCE_USE_TONE = { help: 'info', source: 'accent', live: 'ok', mcp: 'warn' } as const;

export function sourceUses(meta: Partial<AnswerMeta> | null | undefined): SourceUse[] {
  const list = Array.isArray(meta?.sources) ? meta.sources : [];
  return list.filter((item): item is SourceUse => Boolean(item) && typeof item === 'object' && (SOURCE_USE_KINDS as readonly string[]).includes(item.kind));
}

export function SourceUseRow({ use, children }: { use: SourceUse; children?: ReactNode }) {
  const t = useTranslator();
  return (
    <li className="bot-src-use">
      <div className="row wrap" style={{ minWidth: 0 }}>
        <Chip tone={SOURCE_USE_TONE[use.kind]}>{t(`bots.sources.use.${use.kind}`)}</Chip>
        {use.url ? (
          <a href={use.url} target="_blank" rel="noreferrer noopener" className="trunc small">
            {use.title || use.url}
          </a>
        ) : (
          <span className="trunc small">{use.title || '—'}</span>
        )}
        {use.project ? <span className="xs muted">{use.project}</span> : null}
        {use.tool ? <span className="mono xs muted">{use.tool}</span> : null}
      </div>
      {use.excerpt ? <p className="xs muted bot-src-excerpt">{use.excerpt}</p> : null}
      {children}
    </li>
  );
}

export function SourcesUsed({ meta }: { meta: Partial<AnswerMeta> | null | undefined }) {
  const t = useTranslator();
  const uses = sourceUses(meta);
  if (!uses.length) return null;
  return (
    <details className="bot-src-used">
      <summary>{t('bots.sources.used', { count: uses.length })}</summary>
      <ul className="bot-src-uses">
        {uses.map((use, index) => (
          <SourceUseRow key={`${use.kind}-${use.url}-${use.tool}-${index}`} use={use} />
        ))}
      </ul>
    </details>
  );
}

function TryPanel({ data }: { data: BotDetail }) {
  const t = useTranslator();
  const locale = useLocale();
  const external = data.bot.audience === 'external';
  const [provider, setProvider] = useState<BotProvider>('slack');
  const [asker, setAsker] = useState<'member' | 'outside'>(external ? 'outside' : 'member');
  const [question, setQuestion] = useState('');
  const attachments = useAttachments('try', null);
  const reads = data.bot.config.files;
  const [turns, setTurns] = useState<TryTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const send = () => {
    const text = question.trim();
    const files = reads ? attachments.files : [];
    if ((!text && !files.length) || attachments.busy) return;
    const heard = turns.filter((turn) => !turn.error).slice(-20);
    const again = new Set(heard.filter((turn) => turn.files?.length).slice(-SHARED_LIMITS.again));
    const history = heard.map((turn) => ({ role: turn.role, content: turn.content, files: again.has(turn) ? (turn.files ?? []).map((file) => file.id) : [] }));
    setTurns((current) => [...current, { role: 'user', content: text, files }]);
    setQuestion('');
    attachments.clear();
    setError(null);
    start(async () => {
      const result = await tryBotAction(data.bot.id, { question: text, files: files.map((file) => file.id), asker, provider, history });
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
                    {turn.meta ? <SourcesUsed meta={turn.meta} /> : null}
                  </>
                ) : (
                  <>
                    {turn.files?.length ? <FileCards files={turn.files} /> : null}
                    {turn.content ? <div className="body">{turn.content}</div> : null}
                  </>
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
        <DropArea attachments={reads ? attachments : null}>
          <form
            className="stack-xs"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            {reads ? <AttachmentList attachments={attachments} /> : null}
            <div className="composer-row">
              {reads ? <AttachButton attachments={attachments} disabled={pending} icon /> : null}
              <input
                className="input"
                style={{ flex: 1, minWidth: 0, minHeight: 40 }}
                value={question}
                maxLength={4000}
                onChange={(event) => setQuestion(event.target.value)}
                onPaste={reads ? (event) => filesPasted(event, attachments) : undefined}
                placeholder={t('bots.try.placeholder', { name: data.bot.name })}
                aria-label={t('bots.try.title')}
              />
              <button type="submit" className="btn btn-primary" disabled={pending || attachments.busy || (!question.trim() && !attachments.files.length) || !data.keyReady}>
                {t('bots.try.send')}
              </button>
            </div>
          </form>
        </DropArea>
        {error ? <div className="error-text small">{translateDynamic(locale, error, undefined, error)}</div> : null}
      </div>
    </Panel>
  );
}

export function BotOverview({ data }: { data: BotDetail }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const { bot, stats } = data;
  const connected = data.channels.some((channel) => channel.enabled && channel.status === 'connected');
  const meets = stats.meetings > 0 || data.channels.some((channel) => channel.provider === 'meet');
  const steps: { done: boolean; label: string; href: string; door: Feature }[] = [
    { done: Boolean(bot.config.persona.trim()), label: t('bots.check.persona'), href: `/bots/${bot.id}?tab=identity`, door: 'bots.manage' },
    { done: data.grants.length > 0, label: t('bots.check.access'), href: `/bots/${bot.id}?tab=access`, door: 'bots.manage' },
    { done: data.knowledge.length > 0, label: t('bots.check.knowledge'), href: `/bots/${bot.id}?tab=knowledge`, door: 'bots.knowledge' },
    { done: connected, label: t('bots.check.channel'), href: `/bots/${bot.id}?tab=channels`, door: 'bots.channels' },
  ];
  return (
    <div className="stack">
      <div className={meets && allowed('bots.meetings') ? 'bot-stats six' : 'bot-stats'}>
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
        {meets && allowed('bots.meetings') ? (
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
                {allowed(step.door) ? (
                  <Link href={step.href} className="small">
                    {step.label}
                  </Link>
                ) : (
                  <span className="small">{step.label}</span>
                )}
              </li>
            ))}
          </ul>
        </Panel>
        <Panel title={t('bots.tab.channels')} icon="link">
          {data.channels.length ? (
            <div className="stack-xs">
              {data.channels.map((channel) => {
                const row = (
                  <>
                    <span className="row" style={{ minWidth: 0 }}>
                      <Icon name={PROVIDER_ICON[channel.provider]} size={15} />
                      <span className="trunc small">{channel.slack?.teamName || t(`bots.provider.${channel.provider}`)}</span>
                    </span>
                    <Chip tone={channel.needsKeys ? 'warn' : channelTone(channel.enabled && bot.enabled, channel.status)}>{t(`bots.channel.status.${channel.needsKeys ? 'keys' : channel.enabled ? channelStatus(channel.status) : 'off'}`)}</Chip>
                  </>
                );
                return allowed('bots.channels') ? (
                  <Link key={channel.id} href={`/bots/${bot.id}?tab=channels`} className="bot-row">
                    {row}
                  </Link>
                ) : (
                  <div key={channel.id} className="bot-row">
                    {row}
                  </div>
                );
              })}
            </div>
          ) : (
            <Empty title={t('bots.noChannels')} body={t('bots.noChannelsBody')} />
          )}
        </Panel>
      </div>

      {allowed('bots.try') ? <TryPanel data={data} /> : null}

      {allowed('bots.conversations') ? (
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
      ) : null}
    </div>
  );
}
