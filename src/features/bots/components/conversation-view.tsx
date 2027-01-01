'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import type { SharedKind } from '@/core/bots/files';
import { sharedFiles, sharedKind, sharedName, wordsBeside } from '@/core/bots/files';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { BOT_PROVIDERS, CONVERSATION_STATUSES } from '@/core/bots/model';
import type { OutSummary } from '@/core/botflow/message';
import type { WebVisit } from '@/core/webchat/model';
import { siteUserOf } from '@/core/webchat/model';
import { isDeliveryState } from '@/core/whatsapp/events';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AnswerMeta } from '@/services/bots/answer';
import type { MessageView } from '@/services/bots/conversation-reads';
import type { Unread } from '@/services/bots/stores/read';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Kv, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { replyConversationAction, setConversationStatusAction } from '../actions';
import { failureHint, failureText } from '../flows/bits';
import { RichText } from '../flows/bubble';
import { olderMessagesAction } from '../storage-actions';
import { TemplateSendDialog } from '../templates/send-dialog';
import { CONVERSATION_TONE, PROVIDER_ICON } from './bot-bits';
import { AnswerMetaLine, SourcesUsed } from './bot-overview';
import { DeleteTalkDialog, ExportDialog } from './talk-dialogs';

export interface ConversationData {
  bot: { id: string; name: string };
  id: string;
  provider: string;
  title: string;
  contactName: string;
  contactKey: string;
  project: { slug: string; name: string } | null;
  status: string;
  messageCount: number;
  createdAt: number;
  lastMessageAt: number;
  messages: MessageView[];
  older: string | null;
  unread: Unread | null;
  visit: WebVisit | null;
  whatsapp: WhatsAppState | null;
}

export interface WhatsAppState {
  open: boolean;
  heardAt: number | null;
  closesAt: number | null;
  marketing: 'stopped' | 'allowed' | null;
}

function placeOf(meta: Record<string, unknown> | null): { flow: string; step: string } | null {
  const place = meta?.place as { flow?: unknown; step?: unknown } | undefined;
  return place && typeof place.flow === 'string' && typeof place.step === 'string' ? { flow: place.flow, step: place.step } : null;
}

function outOf(meta: Record<string, unknown> | null): OutSummary | null {
  const out = meta?.out as OutSummary | undefined;
  return out && typeof out === 'object' && typeof out.type === 'string' ? out : null;
}

const reasonOf = (t: ReturnType<typeof useTranslator>, error: string) => [failureText(t, error), failureHint(t, error)].filter(Boolean).join(' ');

function noteText(message: MessageView, t: ReturnType<typeof useTranslator>): string {
  const event = typeof message.meta?.event === 'string' ? message.meta.event : '';
  if (event === 'handoff') return t('bots.note.handoff', { reason: message.text });
  if (event === 'status' && typeof message.meta?.to === 'string' && (CONVERSATION_STATUSES as readonly string[]).includes(message.meta.to)) return t('bots.note.status', { name: message.author, status: t(`bots.conversation.status.${message.meta.to as ConversationStatus}`) });
  if (event === 'action') return t('bots.note.action', { name: message.author, text: message.text });
  if (event === 'failed') return t('bots.note.failed', { reason: failureText(t, message.text) });
  if (event === 'ticketFailed') return t('bots.note.ticketFailed', { reason: message.text });
  if (event === 'undelivered') return t('bots.note.undelivered', { reason: reasonOf(t, message.text) });
  if (event === 'fileRefused') return t(`bots.note.file.${message.meta?.problem === 'size' || message.meta?.problem === 'scope' ? message.meta.problem : 'failed'}`, { name: typeof message.meta?.name === 'string' ? message.meta.name : '', reason: message.text });
  if (event === 'moved') return t('bots.note.moved', { to: message.text });
  if (event === 'marketing') return t(message.meta?.to === 'stopped' ? 'bots.note.marketingStopped' : 'bots.note.marketingAllowed');
  if (event === 'flowNote') return t('botflow.note.team', { text: message.text });
  if (event === 'testPart') return t('botflow.sim.part', { text: message.text });
  if (event === 'flowError') return t(message.meta?.stopped === true ? 'botflow.note.stopped' : 'botflow.note.failed', { step: placeOf(message.meta)?.step || '—', reason: failureText(t, message.text) });
  return message.text;
}

const SHARED_ICONS: Record<SharedKind, IconName> = { image: 'image', document: 'file', audio: 'audio', video: 'video', other: 'clip' };

function SharedLine({ message }: { message: MessageView }) {
  const files = sharedFiles(message.meta);
  const words = wordsBeside(message.text, files);
  return (
    <div className="body">
      <span className="bot-shared">
        {files.map((file) => (
          <span key={file.id} className="bot-shared-file">
            <Icon name={SHARED_ICONS[sharedKind(file)]} size={14} />
            <span className="trunc">{sharedName(file)}</span>
          </span>
        ))}
      </span>
      {words ? <span className="bot-shared-words">{words}</span> : null}
    </div>
  );
}

function FlowLine({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const place = placeOf(meta);
  const out = outOf(meta);
  const media = out?.header && ['image', 'video', 'document', 'audio'].includes(out.header.kind) ? (out.header.kind as 'image' | 'video' | 'document' | 'audio') : null;
  const choices = [...(out?.button ? [out.button] : []), ...(out?.options ?? []), ...(out?.cards ?? []).map((card) => card.title || card.options[0] || '').filter(Boolean)];
  if (!place && !media && !choices.length && !out?.template) return null;
  return (
    <div className="bf-sent">
      {place ? (
        <span className="bf-sent-place" title={t('botflow.note.place', { flow: place.flow, step: place.step })}>
          <Icon name="split" size={12} />
          {[place.flow, place.step].filter(Boolean).join(' · ')}
        </span>
      ) : null}
      {out?.template ? <Chip tone="info">{out.template}</Chip> : null}
      {media ? <Chip tone="muted">{t(`botflow.header.${media}`)}</Chip> : null}
      {choices.map((label, index) => (
        <span key={index} className="bf-sent-choice">
          {label}
        </span>
      ))}
    </div>
  );
}

function DeliveryLine({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const format = useFormat();
  const state = meta?.delivery;
  if (!isDeliveryState(state)) return null;
  const error = typeof meta?.deliveryError === 'string' ? reasonOf(t, meta.deliveryError) : null;
  const at = typeof meta?.deliveryAt === 'number' ? meta.deliveryAt : null;
  return (
    <div className={`bot-delivery is-${state}`}>
      <Icon name={state === 'failed' ? 'alert' : 'check'} size={12} />
      {state === 'failed' && error ? t('bots.delivery.failedDetail', { error }) : t(`bots.delivery.${state}`)}
      {at ? <span className="faint">· {format.dateTime(at)}</span> : null}
    </div>
  );
}

function fittedChanges(meta: Record<string, unknown> | null, t: ReturnType<typeof useTranslator>): string[] {
  const list = Array.isArray(meta?.fitted) ? (meta.fitted as { key?: unknown; params?: Record<string, string | number> }[]) : [];
  return list.flatMap((change) => (hasKey(`botflow.fitted.${String(change?.key)}`) ? [t(`botflow.fitted.${String(change.key)}` as MessageKey, change.params ?? {})] : []));
}

function TemplateLine({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const changes = fittedChanges(meta, t);
  const held = meta?.held === true && !isDeliveryState(meta.delivery);
  if (!changes.length && !held) return null;
  return (
    <div className="bot-delivery">
      <Icon name="template" size={12} />
      {[changes.length ? t('bots.note.fitted', { changes: changes.join(', ') }) : '', held ? t('bots.note.held') : ''].filter(Boolean).join(' · ')}
    </div>
  );
}

function partOf(meta: Record<string, unknown> | null, name: string): Record<string, string> | null {
  const part = meta?.[name];
  return part && typeof part === 'object' && !Array.isArray(part) ? Object.fromEntries(Object.entries(part).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : null;
}

function OriginLines({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const quote = partOf(meta, 'quote');
  const ad = partOf(meta, 'ad');
  const product = meta?.type === 'interactive' ? null : partOf(meta, 'product');
  return (
    <>
      {ad ? (
        <div className="bot-delivery">
          <Icon name="external" size={12} />
          {t('bots.conversation.ad', { ad: ad.headline || ad.text || ad.url || '—' })}
        </div>
      ) : null}
      {product ? (
        <div className="bot-delivery">
          <Icon name="bag" size={12} />
          {t('bots.conversation.product', { product: product.title || product.id || '—' })}
        </div>
      ) : null}
      {quote?.text ? (
        <blockquote className="bot-quote" aria-label={t(quote.role === 'user' ? 'bots.conversation.quoteOwn' : 'bots.conversation.quoteBot')}>
          {quote.text}
        </blockquote>
      ) : null}
    </>
  );
}

function MarksLine({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const reaction = typeof meta?.reaction === 'string' ? meta.reaction : '';
  const edited = meta?.edited === true;
  if (!reaction && !edited) return null;
  return (
    <div className="bot-delivery">
      {reaction ? <span title={t('bots.conversation.reaction')}>{reaction}</span> : null}
      {edited ? t('bots.conversation.edited') : null}
    </div>
  );
}

function RatingLine({ meta }: { meta: Record<string, unknown> | null }) {
  const t = useTranslator();
  const rating = meta?.rating;
  if (rating !== 'up' && rating !== 'down') return null;
  const comment = typeof meta?.ratingComment === 'string' ? meta.ratingComment : '';
  return (
    <div className={`bot-delivery ${rating === 'down' ? 'is-failed' : 'is-read'}`}>
      <Icon name={rating === 'down' ? 'x' : 'check'} size={12} />
      {t(`bots.conversation.rated.${rating}`)}
      {comment ? <span className="faint">· {comment}</span> : null}
    </div>
  );
}

function visitRows(visit: WebVisit, contactKey: string, t: ReturnType<typeof useTranslator>): [string, ReactNode][] {
  const id = siteUserOf(contactKey);
  return [
    [t('bots.conversation.visitor.identity'), id ? `${t('bots.conversation.visitor.signed')} (${id})` : t('bots.conversation.visitor.anonymous')],
    ...(visit.email ? [[t('bots.conversation.visitor.email'), visit.email] as [string, ReactNode]] : []),
    ...(visit.origin ? [[t('bots.conversation.visitor.site'), visit.origin] as [string, ReactNode]] : []),
    ...(visit.page?.url ? [[t('bots.conversation.visitor.page'), visit.page.title ? `${visit.page.title} (${visit.page.url})` : visit.page.url] as [string, ReactNode]] : []),
    ...Object.entries(visit.attributes).map(([name, value]) => [name, String(value)] as [string, ReactNode]),
  ];
}

function WindowLine({ state }: { state: WhatsAppState }) {
  const t = useTranslator();
  const format = useFormat();
  if (state.open) return <span className="hint">{t('bots.reply.windowOpen', { at: format.dateTime(state.closesAt ?? 0) })}</span>;
  return <Notice tone="warn">{state.heardAt === null ? t('bots.reply.unheard') : t('bots.reply.windowClosed', { at: format.dateTime(state.heardAt) })}</Notice>;
}

function ReplyBox({ botId, conversationId, botName, contact, status, provider, whatsapp }: { botId: string; conversationId: string; botName: string; contact: string; status: ConversationStatus; provider: 'whatsapp' | 'web'; whatsapp: WhatsAppState | null }) {
  const t = useTranslator();
  const [template, setTemplate] = useState(false);
  const closed = whatsapp !== null && !whatsapp.open;
  const [text, setText] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="form bot-reply"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const sent = await replyConversationAction(botId, conversationId, text);
          setResult(sent && 'error' in sent && sent.detail ? { ...sent, detail: reasonOf(t, sent.detail) } : sent);
          if (sent && 'ok' in sent) setText('');
        });
      }}
    >
      <label htmlFor="bot-reply" className="label">
        {t('bots.reply.title')}
      </label>
      {whatsapp ? <WindowLine state={whatsapp} /> : null}
      {closed ? null : <textarea id="bot-reply" className="input" rows={3} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} placeholder={t(provider === 'web' ? 'bots.reply.placeholderWeb' : 'bots.reply.placeholder')} />}
      <div className="row spread wrap">
        <span className="hint">{provider === 'web' ? t(status === 'handoff' ? 'bots.reply.hintWebHandoff' : 'bots.reply.hintWeb', { name: botName }) : t(status === 'handoff' ? 'bots.reply.hintHandoff' : 'bots.reply.hint', { name: botName })}</span>
        <span className="row">
          {whatsapp ? (
            <button type="button" className={closed ? 'btn btn-primary btn-sm' : 'btn btn-sm'} onClick={() => setTemplate(true)}>
              <Icon name="template" size={14} />
              {t('whatsapp.templates.send')}
            </button>
          ) : null}
          {closed ? null : (
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>
              <Icon name="send" size={14} />
              {t('bots.reply.send')}
            </button>
          )}
        </span>
      </div>
      <FormResultLine result={result} />
      {template ? <TemplateSendDialog botId={botId} receiver={{ conversationId, name: contact, stopped: whatsapp?.marketing === 'stopped', withTeam: status === 'handoff' }} onClose={() => setTemplate(false)} /> : null}
    </form>
  );
}

function joined(before: readonly MessageView[], after: readonly MessageView[]): MessageView[] {
  const known = new Map([...before, ...after].map((message) => [message.id, message]));
  return [...known.values()].sort((left, right) => left.createdAt - right.createdAt || (left.id < right.id ? -1 : 1));
}

/** The newest messages come with the page and again with every refresh; older ones are added in front of them when asked for. */
function useTranscript(data: ConversationData) {
  const [fresh, setFresh] = useState(data.messages);
  const [messages, setMessages] = useState(data.messages);
  const [older, setOlder] = useState(data.older);
  const [unread, setUnread] = useState(data.unread);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (fresh !== data.messages) {
    setFresh(data.messages);
    setMessages(joined(messages, data.messages));
  }
  const load = () =>
    start(async () => {
      if (!older) return;
      const page = await olderMessagesAction(data.bot.id, data.id, older);
      if ('error' in page) return setError(page.error);
      setError(null);
      setMessages((current) => joined(page.messages, current));
      setOlder(page.older);
      setUnread(page.unread);
    });
  return { messages, older, unread, error, pending, load };
}

export function ConversationView({ data }: { data: ConversationData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [result, setResult] = useState<FormResult | null>(null);
  const [dialog, setDialog] = useState<'export' | 'delete' | null>(null);
  const transcript = useTranscript(data);
  const [pending, start] = useTransition();
  const provider: BotProvider = (BOT_PROVIDERS as readonly string[]).includes(data.provider) ? (data.provider as BotProvider) : 'slack';
  const status: ConversationStatus = (CONVERSATION_STATUSES as readonly string[]).includes(data.status) ? (data.status as ConversationStatus) : 'open';
  const mayReply = allowed('bots.conversations.reply');
  const answered = provider === 'whatsapp' || provider === 'web' ? provider : null;
  const move = (to: ConversationStatus) => start(async () => setResult(await setConversationStatusAction(data.bot.id, data.id, to)));

  return (
    <div className="page">
      <PageHead
        eyebrow={<Trail steps={[{ label: t('bots.title'), href: '/bots' }, { label: data.bot.name, href: `/bots/${data.bot.id}?tab=conversations` }]} />}
        title={data.title}
        actions={
          <>
            {status === 'handoff' && mayReply ? (
              <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={() => move('open')}>
                {t('bots.conversation.handBack')}
              </button>
            ) : null}
            {status === 'open' && mayReply ? (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => move('handoff')}>
                {t('bots.conversation.takeOver')}
              </button>
            ) : null}
            {!mayReply ? null : status !== 'closed' ? (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => move('closed')}>
                {t('bots.conversation.close')}
              </button>
            ) : (
              <button type="button" className="btn btn-sm" disabled={pending} onClick={() => move('open')}>
                {t('bots.conversation.reopen')}
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setDialog('export')}>
              <Icon name="download" size={14} />
              {t('bots.export.open')}
            </button>
            {allowed('bots.conversations.delete') ? (
              <button type="button" className="btn btn-sm btn-danger" disabled={pending} onClick={() => setDialog('delete')}>
                <Icon name="trash" size={14} />
                {t('common.delete')}
              </button>
            ) : null}
          </>
        }
      />
      {dialog === 'export' ? <ExportDialog botId={data.bot.id} filter={null} ids={[data.id]} onClose={() => setDialog(null)} /> : null}
      {dialog === 'delete' ? <DeleteTalkDialog botId={data.bot.id} conversationId={data.id} person={data.contactKey ? data.contactName || data.contactKey : ''} stopped={data.whatsapp?.marketing === 'stopped'} onClose={() => setDialog(null)} onDeleted={() => router.push(`/bots/${data.bot.id}?tab=conversations`)} /> : null}
      <FormResultLine result={result} />
      <AutoRefresh when={answered !== null && status !== 'closed'} everyMs={provider === 'web' ? 5_000 : 10_000} />
      <div className="bot-conversation">
        <Panel title={t('bots.conversation.details')} icon="info">
          <Kv
            items={[
              [
                t('bots.conversation.provider'),
                <span key="provider" className="row">
                  <Icon name={PROVIDER_ICON[provider]} size={14} />
                  {t(`bots.provider.${provider}`)}
                </span>,
              ],
              [t('bots.conversation.statusLabel'), <Chip key="status" tone={CONVERSATION_TONE[status]}>{t(`bots.conversation.status.${status}`)}</Chip>],
              ...(data.visit
                ? [[t('bots.conversation.contact'), data.contactName || '—'] as [string, ReactNode], ...visitRows(data.visit, data.contactKey, t)]
                : [[t('bots.conversation.contact'), data.contactName && data.contactKey && data.contactName !== data.contactKey ? `${data.contactName} (${data.contactKey})` : data.contactName || data.contactKey || '—'] as [string, ReactNode]]),
              ...(data.whatsapp?.marketing === 'stopped' ? [[t('bots.conversation.marketing'), <Chip key="marketing" tone="warn">{t('bots.conversation.marketingStopped')}</Chip>] as [string, ReactNode]] : []),
              [t('bots.conversation.project'), data.project ? `${data.project.name} (${data.project.slug})` : '—'],
              [t('bots.conversation.started'), format.dateTime(data.createdAt)],
              [t('bots.conversation.last'), format.dateTime(data.lastMessageAt)],
              [t('bots.conversation.count'), format.number(data.messageCount)],
            ]}
          />
          {data.contactKey ? (
            <Link className="small" href={`/bots/${data.bot.id}?tab=conversations&person=${encodeURIComponent(data.contactKey)}`}>
              {t('bots.conversation.samePerson')}
            </Link>
          ) : null}
          {status === 'handoff' ? <p className="notice warn small">{t('bots.conversation.handoffNotice', { name: data.bot.name })}</p> : null}
        </Panel>
        <div style={{ minWidth: 0 }}>
          <Panel title={t('bots.conversation.transcript')} icon="message">
            <div className="bot-transcript">
              {transcript.unread ? <Notice tone="warn">{t('bots.conversation.unread', { store: transcript.unread.store, reason: transcript.unread.reason })}</Notice> : null}
              {transcript.older ? (
                <div className="load-more">
                  <button type="button" className="btn btn-sm" disabled={transcript.pending} onClick={transcript.load}>
                    <Icon name={transcript.pending ? 'refresh' : 'clock'} size={14} className={transcript.pending ? 'spin' : undefined} />
                    {t('bots.conversation.older')}
                  </button>
                  {transcript.error ? <span className="error-text xs">{t('bots.error.conversationMissing')}</span> : null}
                </div>
              ) : null}
              {transcript.messages.map((message) =>
                message.role === 'note' ? (
                  <div key={message.id} className="bot-note">
                    {noteText(message, t)} · {format.dateTime(message.createdAt)}
                  </div>
                ) : (
                  <div key={message.id} className={`msg ${message.role === 'user' ? 'user' : 'assistant'}${message.role === 'agent' ? ' agent' : ''}`}>
                    <div className="who">
                      <Icon name={message.role === 'bot' ? 'bot' : 'users'} size={12} />
                      {message.author || (message.role === 'bot' ? data.bot.name : t('bots.conversation.someone'))}
                      {message.role === 'agent' ? <Chip tone="info">{t('bots.conversation.team')}</Chip> : null}
                      <span className="faint">· {format.dateTime(message.createdAt)}</span>
                    </div>
                    {message.role === 'user' ? <OriginLines meta={message.meta} /> : null}
                    {message.meta?.revoked === true ? (
                      <div className="body muted">{t('bots.conversation.revoked')}</div>
                    ) : message.role !== 'user' && outOf(message.meta) ? (
                      <div className="body">
                        <RichText text={message.text} />
                      </div>
                    ) : message.role !== 'user' ? (
                      <Markdown text={message.text} />
                    ) : sharedFiles(message.meta).length ? (
                      <SharedLine message={message} />
                    ) : typeof message.meta?.type === 'string' && message.meta.type !== 'text' && message.text === `[${message.meta.type}]` ? (
                      <div className="body muted">{t('bots.conversation.media', { type: message.meta.type })}</div>
                    ) : (
                      <div className="body">{message.text}</div>
                    )}
                    {message.role !== 'user' ? <FlowLine meta={message.meta} /> : null}
                    <MarksLine meta={message.meta} />
                    {message.role !== 'user' ? <TemplateLine meta={message.meta} /> : null}
                    {message.role !== 'user' ? <DeliveryLine meta={message.meta} /> : null}
                    {message.role === 'bot' ? <RatingLine meta={message.meta} /> : null}
                    {message.role === 'bot' && message.meta ? <AnswerMetaLine meta={message.meta as Partial<AnswerMeta>} /> : null}
                    {message.role === 'bot' && message.meta ? <SourcesUsed meta={message.meta as Partial<AnswerMeta>} /> : null}
                  </div>
                ),
              )}
            </div>
            {answered && status !== 'closed' && mayReply ? <ReplyBox botId={data.bot.id} conversationId={data.id} botName={data.bot.name} contact={data.contactName || data.contactKey} status={status} provider={answered} whatsapp={data.whatsapp} /> : null}
          </Panel>
        </div>
      </div>
    </div>
  );
}
