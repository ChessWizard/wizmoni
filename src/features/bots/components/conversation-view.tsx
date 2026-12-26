'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SharedKind } from '@/core/bots/files';
import { sharedFiles, sharedKind, sharedName, wordsBeside } from '@/core/bots/files';
import type { BotProvider, ConversationStatus } from '@/core/bots/model';
import { BOT_PROVIDERS, CONVERSATION_STATUSES } from '@/core/bots/model';
import type { OutSummary } from '@/core/botflow/message';
import { isDeliveryState } from '@/core/whatsapp/events';
import { useAllowed } from '@/features/access/components/access-provider';
import type { AnswerMeta } from '@/services/bots/answer';
import type { MessageView } from '@/services/bots/conversations';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AutoRefresh } from '@/shared/ui/auto-refresh';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Kv, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteConversationAction, replyConversationAction, setConversationStatusAction } from '../actions';
import { failureText } from '../flows/bits';
import { RichText } from '../flows/bubble';
import { CONVERSATION_TONE, PROVIDER_ICON } from './bot-bits';
import { AnswerMetaLine, SourcesUsed } from './bot-overview';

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
}

function placeOf(meta: Record<string, unknown> | null): { flow: string; step: string } | null {
  const place = meta?.place as { flow?: unknown; step?: unknown } | undefined;
  return place && typeof place.flow === 'string' && typeof place.step === 'string' ? { flow: place.flow, step: place.step } : null;
}

function outOf(meta: Record<string, unknown> | null): OutSummary | null {
  const out = meta?.out as OutSummary | undefined;
  return out && typeof out === 'object' && typeof out.type === 'string' ? out : null;
}

function noteText(message: MessageView, t: ReturnType<typeof useTranslator>): string {
  const event = typeof message.meta?.event === 'string' ? message.meta.event : '';
  if (event === 'handoff') return t('bots.note.handoff', { reason: message.text });
  if (event === 'status' && typeof message.meta?.to === 'string' && (CONVERSATION_STATUSES as readonly string[]).includes(message.meta.to)) return t('bots.note.status', { name: message.author, status: t(`bots.conversation.status.${message.meta.to as ConversationStatus}`) });
  if (event === 'action') return t('bots.note.action', { name: message.author, text: message.text });
  if (event === 'undelivered') return t('bots.note.undelivered', { reason: failureText(t, message.text) || message.text });
  if (event === 'fileRefused') return t(`bots.note.file.${message.meta?.problem === 'size' || message.meta?.problem === 'scope' ? message.meta.problem : 'failed'}`, { name: typeof message.meta?.name === 'string' ? message.meta.name : '', reason: message.text });
  if (event === 'flowNote') return t('botflow.note.team', { text: message.text });
  if (event === 'testPart') return t('botflow.sim.part', { text: message.text });
  if (event === 'flowError') return t(message.meta?.stopped === true ? 'botflow.note.stopped' : 'botflow.note.failed', { step: placeOf(message.meta)?.step || '—', reason: failureText(t, message.text) || message.text });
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
  const error = typeof meta?.deliveryError === 'string' ? meta.deliveryError : null;
  const at = typeof meta?.deliveryAt === 'number' ? meta.deliveryAt : null;
  return (
    <div className={`bot-delivery is-${state}`}>
      <Icon name={state === 'failed' ? 'alert' : 'check'} size={12} />
      {state === 'failed' && error ? t('bots.delivery.failedDetail', { error }) : t(`bots.delivery.${state}`)}
      {at ? <span className="faint">· {format.dateTime(at)}</span> : null}
    </div>
  );
}

function ReplyBox({ botId, conversationId, botName, status }: { botId: string; conversationId: string; botName: string; status: ConversationStatus }) {
  const t = useTranslator();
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
          setResult(sent);
          if (sent && 'ok' in sent) setText('');
        });
      }}
    >
      <label htmlFor="bot-reply" className="label">
        {t('bots.reply.title')}
      </label>
      <textarea id="bot-reply" className="input" rows={3} maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} placeholder={t('bots.reply.placeholder')} />
      <div className="row spread wrap">
        <span className="hint">{status === 'handoff' ? t('bots.reply.hintHandoff', { name: botName }) : t('bots.reply.hint', { name: botName })}</span>
        <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !text.trim()}>
          <Icon name="send" size={14} />
          {t('bots.reply.send')}
        </button>
      </div>
      <FormResultLine result={result} />
    </form>
  );
}

export function ConversationView({ data }: { data: ConversationData }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const provider: BotProvider = (BOT_PROVIDERS as readonly string[]).includes(data.provider) ? (data.provider as BotProvider) : 'slack';
  const status: ConversationStatus = (CONVERSATION_STATUSES as readonly string[]).includes(data.status) ? (data.status as ConversationStatus) : 'open';
  const mayReply = allowed('bots.conversations.reply');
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
            {allowed('bots.conversations.delete') ? (
              <ConfirmButton
                small
                variant="danger"
                icon="trash"
                label={t('common.delete')}
                title={t('bots.conversation.deleteTitle')}
                body={t('bots.conversation.deleteBody')}
                confirmLabel={t('common.delete')}
                disabled={pending}
                onConfirm={async () => {
                  const done = await deleteConversationAction(data.bot.id, data.id);
                  setResult(done);
                  if (done && 'ok' in done) router.push(`/bots/${data.bot.id}?tab=conversations`);
                }}
              />
            ) : null}
          </>
        }
      />
      <FormResultLine result={result} />
      <AutoRefresh when={provider === 'whatsapp' && status !== 'closed'} everyMs={10_000} />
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
              [t('bots.conversation.contact'), data.contactName && data.contactKey && data.contactName !== data.contactKey ? `${data.contactName} (${data.contactKey})` : data.contactName || data.contactKey || '—'],
              [t('bots.conversation.project'), data.project ? `${data.project.name} (${data.project.slug})` : '—'],
              [t('bots.conversation.started'), format.dateTime(data.createdAt)],
              [t('bots.conversation.last'), format.dateTime(data.lastMessageAt)],
              [t('bots.conversation.count'), format.number(data.messageCount)],
            ]}
          />
          {status === 'handoff' ? <p className="notice warn small">{t('bots.conversation.handoffNotice', { name: data.bot.name })}</p> : null}
        </Panel>
        <div style={{ minWidth: 0 }}>
          <Panel title={t('bots.conversation.transcript')} icon="message">
            <div className="bot-transcript">
              {data.messages.map((message) =>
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
                    {message.role === 'bot' && outOf(message.meta) ? (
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
                    {message.role === 'bot' ? <FlowLine meta={message.meta} /> : null}
                    {message.role !== 'user' ? <DeliveryLine meta={message.meta} /> : null}
                    {message.role === 'bot' && message.meta ? <AnswerMetaLine meta={message.meta as Partial<AnswerMeta>} /> : null}
                    {message.role === 'bot' && message.meta ? <SourcesUsed meta={message.meta as Partial<AnswerMeta>} /> : null}
                  </div>
                ),
              )}
            </div>
            {provider === 'whatsapp' && status !== 'closed' && mayReply ? <ReplyBox botId={data.bot.id} conversationId={data.id} botName={data.bot.name} status={status} /> : null}
          </Panel>
        </div>
      </div>
    </div>
  );
}
