'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { FlowForm } from '@/core/botflow/model';
import type { AdviceMode, AdvicePayload, AdviceScope, AdviceStepView } from '@/core/bots/advice';
import type { GapLevel } from '@/core/bots/gaps';
import type { FileView } from '@/core/files/model';
import { describeError } from '@/core/format/errors';
import { useAllowed } from '@/features/access/components/access-provider';
import { Composer, MessageNotes, Typing } from '@/features/assistant/components/chat-bits';
import { readStream } from '@/features/assistant/stream';
import { useFitHeight } from '@/features/assistant/use-fit-height';
import { DropArea } from '@/features/claude-files/components/attach';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { FileCards } from '@/features/claude-files/components/file-cards';
import type { Attachments } from '@/features/claude-files/use-attachments';
import { useAttachments } from '@/features/claude-files/use-attachments';
import type { AdviceChunk, AdviceView, AdvisorData, AdvisorGap } from '@/services/bots/advisor';
import type { Locale } from '@/shared/i18n/config';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, CopyButton, LoadMore, Segmented } from '@/shared/ui/interactive';
import { LongText } from '@/shared/ui/long-text';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { adviceAction, deleteAdviceAction, listAdviceAction, startAdviceAction } from '../advisor-actions';
import { useNarrow } from '../flows/draft';
import { placeHref } from '../links';
import { AdviceCard, shownError } from './advice-card';
import { FlowReview } from './flow-review';

interface StreamState {
  question: string;
  files: FileView[];
  before: number;
  text: string;
  thinking: string;
  status: string | null;
  error: string | null;
  steps: AdviceStepView[];
  made: FileView[];
  done: boolean;
}

const ASKS: Record<AdviceScope, readonly MessageKey[]> = {
  all: ['bots.advisor.ask.all.state', 'bots.advisor.ask.all.gaps', 'bots.advisor.ask.all.new'],
  bot: ['bots.advisor.ask.bot.ready', 'bots.advisor.ask.bot.voice', 'bots.advisor.ask.bot.flows', 'bots.advisor.ask.bot.knowledge'],
  flow: ['bots.advisor.ask.flow.review', 'bots.advisor.ask.flow.explain', 'bots.advisor.ask.flow.drop', 'bots.advisor.ask.flow.texts'],
};

const GAP_ICON = { crit: 'alert', warn: 'alert', info: 'info' } as const;
const GAPS_SHOWN = 6;

function Gaps({ gaps, scope, busy, onAsk }: { gaps: AdvisorGap[]; scope: AdviceScope; busy: boolean; onAsk: (question: string) => void }) {
  const t = useTranslator();
  const [all, setAll] = useState(false);
  if (!gaps.length) return <p className="small muted">{t(`bots.advisor.gaps.none.${scope}`)}</p>;
  const shown = all ? gaps : gaps.slice(0, GAPS_SHOWN);
  return (
    <>
      <ul className="advice-gaps">
        {shown.map((gap) => {
          const text = t(gap.key as MessageKey, gap.params);
          const href = scope === 'flow' ? null : placeHref(gap.place, gap.bot.id, gap.flowId);
          return (
            <li key={`${gap.bot.id}:${gap.key}:${gap.flowId ?? ''}:${JSON.stringify(gap.params)}`} className={`is-${gap.level satisfies GapLevel}`}>
              <Icon name={GAP_ICON[gap.level]} size={14} />
              <div className="grow">
                {scope === 'all' ? <b className="small">{gap.bot.name}</b> : null}
                <div className="small">{text}</div>
                <div className="row wrap xs">
                  <button type="button" className="link-button" disabled={busy} onClick={() => onAsk(t('bots.advisor.askGap', { gap: scope === 'all' ? `${gap.bot.name}: ${text}` : text }))}>
                    {t('bots.advisor.askThis')}
                  </button>
                  {href ? <Link href={href}>{t('bots.advisor.openPlace')}</Link> : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {gaps.length > GAPS_SHOWN ? (
        <button type="button" className="link-button small" onClick={() => setAll((value) => !value)}>
          {all ? t('bots.advisor.gaps.fewer') : t('bots.advisor.gaps.all', { count: gaps.length })}
        </button>
      ) : null}
    </>
  );
}

function Earlier({ data, active, onOpen }: { data: AdvisorData; active: string | null; onOpen: (id: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const list = usePaged(data.list, (cursor) => listAdviceAction(data.subject, cursor));
  if (!list.items.length) return <p className="small muted">{t('bots.advisor.earlierNone')}</p>;
  return (
    <div className="advice-earlier">
      {list.items.map((item) => (
        <button key={item.id} type="button" className={cn('convo-item', active === item.id && 'is-on')} aria-current={active === item.id ? 'true' : undefined} onClick={() => onOpen(item.id)}>
          <span className="convo-item-title">{item.title}</span>
          <span className="convo-item-meta">
            <span>{t('assistant.messageCount', { count: item.messages })}</span>
            {item.waiting ? <span>{t('bots.advisor.waiting', { count: item.waiting })}</span> : null}
            <span className="trunc">{format.ago(item.updatedAt)}</span>
          </span>
        </button>
      ))}
      {list.next || list.error ? <LoadMore shown={list.items.length} next={list.next} pending={list.pending} error={list.error} onMore={list.loadMore} /> : null}
    </div>
  );
}

export interface AdvisorProps {
  data: AdvisorData;
  initial?: AdviceView | null;
  locale: Locale;
  pane?: boolean;
  form?: FlowForm | null;
  hold?: ((payload: AdvicePayload) => MessageKey | null) | null;
  onApplyFlow?: ((next: FlowForm) => void) | null;
  onActive?: (id: string | null) => void;
  onChanged?: (step: AdviceStepView | null) => void;
}

export function Advisor({ data, initial = null, locale, pane = false, form = null, hold = null, onApplyFlow = null, onActive, onChanged }: AdvisorProps) {
  const t = useTranslator();
  const language = useLocale();
  const allowed = useAllowed();
  const { subject } = data;
  const scope: AdviceScope = subject.flowId ? 'flow' : subject.botId ? 'bot' : 'all';
  const narrow = useNarrow('(max-width: 1080px)');
  const compact = pane || narrow;
  const [active, setActive] = useState<AdviceView | null>(initial);
  const [stream, setStream] = useState<StreamState | null>(null);
  const [mode, setMode] = useState<AdviceMode>('act');
  const [reviewing, setReviewing] = useState<AdviceStepView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [opening, startOpen] = useTransition();
  const attachments = useAttachments('bots', null);
  const shell = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const session = useRef<string | null>(initial?.id ?? null);
  const turn = useRef(0);

  const messages = active?.messages ?? [];
  const busy = Boolean(stream && !stream.done);
  const elsewhere = Boolean(active?.replying) && !busy;
  const saved = stream ? messages.length - stream.before : 0;
  const live = stream && (!stream.done || saved < (stream.error ? 2 : 1)) ? stream : null;
  const started = Boolean(messages.length || live);

  useFitHeight(shell);

  const show = useCallback(async (id: string) => {
    const view = await adviceAction(id);
    if (session.current === id) setActive(view);
    return view;
  }, []);

  useEffect(() => {
    if (!elsewhere) return;
    const timer = setInterval(() => {
      if (session.current) void show(session.current).catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [elsewhere, show]);

  useEffect(() => {
    const element = list.current;
    if (element && following.current && element.scrollHeight > element.clientHeight) element.scrollTop = element.scrollHeight;
  }, [messages.length, stream?.text, stream?.steps.length, stream?.question]);

  const leave = (id: string | null) => {
    turn.current += 1;
    session.current = id;
    following.current = true;
    setStream(null);
    setFailed(null);
    onActive?.(id);
  };

  const begin = () => {
    leave(null);
    setActive(null);
  };

  const open = (id: string) =>
    startOpen(async () => {
      leave(id);
      try {
        if (!(await show(id))) begin();
      } catch (error) {
        setFailed(describeError(error));
      }
    });

  const statusText = (status: string): string | null => {
    if (status === 'agent.queued') return t('assistant.status.queued');
    if (status === 'bots.propose') return t('bots.advisor.working.propose');
    const [kind, ...rest] = status.split(':');
    const name = rest.join(':');
    if (kind === 'sandbox.run' || kind === 'sandbox.write') return t(kind === 'sandbox.run' ? 'assistant.status.run' : 'assistant.status.code');
    if (kind === 'file.create') return t('assistant.status.file', { name });
    if (kind === 'bots.read_bot' || kind === 'bots.read_flow' || kind === 'bots.read_knowledge') return t('bots.advisor.working.read', { name });
    return status || null;
  };

  const send = async (question: string, sent: Pick<Attachments, 'files' | 'ids' | 'clear'> | null) => {
    if ((!question && !sent?.ids.length) || busy || elsewhere) return;
    const mine = (turn.current += 1);
    const update = (change: (state: StreamState) => StreamState) => {
      if (turn.current === mine) setStream((current) => (current ? change(current) : current));
    };
    const fail = (error: string) => update((state) => ({ ...state, error: translateDynamic(language, error, undefined, error), status: null, done: true }));
    setStream({ question, files: sent?.files ?? [], before: messages.length, text: '', thinking: '', status: null, error: null, steps: [], made: [], done: false });
    following.current = true;
    let id = session.current;
    try {
      if (!id) {
        const made = await startAdviceAction(subject);
        if ('error' in made) return fail(made.error);
        id = made.id;
        if (turn.current === mine) {
          session.current = id;
          onActive?.(id);
        }
      }
      const response = await fetch(withBasePath(`/api/bots/advice/${id}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: question, files: sent?.ids ?? [], mode, ...(form ? { flow: form } : {}) }),
      });
      if (!response.ok || !response.body) return fail(await response.text());
      sent?.clear();
      await readStream<AdviceChunk>(response.body, (chunk) => {
        if (chunk.kind === 'delta') update((state) => ({ ...state, text: state.text + chunk.text, status: null }));
        if (chunk.kind === 'thinking') update((state) => ({ ...state, thinking: state.thinking + chunk.text }));
        if (chunk.kind === 'status') update((state) => ({ ...state, status: statusText(chunk.status) }));
        if (chunk.kind === 'step') update((state) => ({ ...state, steps: [...state.steps, chunk.step], status: null }));
        if (chunk.kind === 'file') update((state) => ({ ...state, made: [...state.made, chunk.file] }));
        if (chunk.kind === 'done') update((state) => ({ ...state, text: chunk.text ?? state.text, status: null }));
        if (chunk.kind === 'error') update((state) => ({ ...state, error: translateDynamic(language, chunk.message, chunk.params, chunk.message), status: null }));
      });
    } catch {
      update((state) => ({ ...state, error: t('assistant.error.lost'), status: null }));
    }
    if (id) await show(id).catch(() => null);
    update((state) => ({ ...state, done: true }));
    onChanged?.(null);
  };

  const ask = (question: string) => void send(question, null);
  const stop = () => {
    if (session.current) void fetch(withBasePath(`/api/bots/advice/${session.current}`), { method: 'DELETE' }).catch(() => undefined);
  };
  const change = (step: AdviceStepView) => {
    const swap = (steps: AdviceStepView[]) => steps.map((item) => (item.id === step.id ? step : item));
    setActive((view) => (view ? { ...view, messages: view.messages.map((message) => ({ ...message, steps: swap(message.steps) })) } : view));
    setStream((state) => (state ? { ...state, steps: swap(state.steps) } : state));
    if (step.status !== 'open') onChanged?.(step);
  };
  const cards = (steps: AdviceStepView[]) => steps.map((step) => <AdviceCard key={step.id} step={step} withBot={scope === 'all'} hold={hold} onChange={change} onReview={setReviewing} />);

  const gaps = <Gaps gaps={data.gaps} scope={scope} busy={busy || elsewhere || Boolean(data.problem)} onAsk={ask} />;
  const earlier = <Earlier data={data} active={active?.id ?? null} onOpen={open} />;

  return (
    <div ref={shell} className={cn('advice', pane ? 'is-pane' : 'is-page', compact && 'is-compact')}>
      <DropArea attachments={data.problem ? null : attachments} className={cn('chat-view advice-chat', !pane && 'panel')}>
        {started || active ? (
          <div className="advice-head">
            <button type="button" className="btn btn-sm" onClick={begin}>
              <Icon name="plus" size={14} />
              {t('bots.advisor.new')}
            </button>
            <span className="trunc small grow" title={active?.title}>
              {active?.title ?? ''}
            </span>
            {active && !busy && messages.length ? <ExportMenu of="advice" id={active.id} /> : null}
            {active && !busy ? (
              <ConfirmButton
                label=""
                icon="trash"
                small
                variant="ghost"
                title={t('bots.advisor.delete.title')}
                body={t('bots.advisor.delete.body')}
                confirmLabel={t('common.delete')}
                onConfirm={async () => {
                  const result = await deleteAdviceAction(active.id);
                  if (result && 'error' in result) throw new Error(result.error);
                  begin();
                  onChanged?.(null);
                }}
              />
            ) : null}
          </div>
        ) : null}
        <div
          className="messages"
          ref={list}
          aria-busy={opening}
          onScroll={() => {
            const element = list.current;
            if (element) following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
          }}
        >
          {data.problem ? (
            <Notice tone="warn">
              {shownError(data.problem, t)} {allowed('settings.claude') ? <Link href="/settings?tab=assistant">{t('bots.draft.setUp')}</Link> : null}
            </Notice>
          ) : null}
          {failed ? <Notice tone="crit">{failed}</Notice> : null}
          {started ? null : (
            <div className="advice-start">
              <div className="advice-hello">
                <Icon name="assistant" size={compact ? 26 : 34} />
                <h3>{t(`bots.advisor.start.${scope}`)}</h3>
                <p className="muted small">{t(`bots.advisor.startText.${scope}`)}</p>
              </div>
              <div className="advice-asks">
                {ASKS[scope].map((key) => (
                  <button key={key} type="button" className="btn btn-sm" disabled={Boolean(data.problem)} onClick={() => ask(t(key))}>
                    {t(key)}
                  </button>
                ))}
              </div>
              {compact ? (
                <>
                  <section className="stack-xs">
                    <h4>{t('bots.advisor.gaps')}</h4>
                    {gaps}
                  </section>
                  {data.list.items.length ? (
                    <section className="stack-xs">
                      <h4>{t('bots.advisor.earlier')}</h4>
                      {earlier}
                    </section>
                  ) : null}
                </>
              ) : null}
            </div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={`msg ${message.role}`}>
              <div className="who">
                <Icon name={message.role === 'user' ? 'users' : 'assistant'} size={12} />
                {message.role === 'user' ? t('assistant.you') : t('assistant.claude')}
                {typeof message.meta?.model === 'string' ? <span className="faint">· {message.meta.model}</span> : null}
              </div>
              {message.role === 'assistant' ? <Markdown text={message.content} /> : message.content ? <LongText className="body" text={message.content} /> : null}
              {message.files.length ? <FileCards files={message.files} /> : null}
              {cards(message.steps)}
              {message.role === 'assistant' ? (
                <>
                  <MessageNotes meta={message.meta} />
                  {message.content ? (
                    <div className="msg-tools">
                      <CopyButton text={message.content} label="" />
                      <ExportMenu of="adviceAnswer" id={message.id} />
                    </div>
                  ) : null}
                </>
              ) : null}
            </div>
          ))}
          {live && saved < 1 ? (
            <div className="msg user">
              {live.question ? <LongText className="body" text={live.question} /> : null}
              {live.files.length ? <FileCards files={live.files} /> : null}
            </div>
          ) : null}
          {live || elsewhere ? (
            <div className="msg assistant" aria-busy={busy || elsewhere}>
              <div className="who">
                <Icon name="assistant" size={12} />
                {t('assistant.claude')}
              </div>
              {live?.thinking ? <div className="thinking">{live.thinking}</div> : null}
              {live?.text ? <Markdown text={live.text} streaming={!live.done} /> : live?.error ? null : <Typing />}
              {live?.made.length ? <FileCards files={live.made} /> : null}
              {live ? cards(live.steps) : null}
              {live?.status ? <div className="faint xs">{live.status}</div> : null}
              {live?.error ? <div className="notice crit small">{live.error}</div> : null}
            </div>
          ) : null}
        </div>
        <Composer
          attachments={data.problem ? null : attachments}
          busy={busy || elsewhere}
          blocked={Boolean(data.problem) || opening}
          label={t(`bots.advisor.placeholder.${scope}`)}
          placeholder={t(`bots.advisor.placeholder.${scope}`)}
          above={
            <div className="row wrap advice-mode">
              <Segmented<AdviceMode>
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'act', label: t('bots.advisor.mode.act') },
                  { value: 'explain', label: t('bots.advisor.mode.explain') },
                ]}
              />
              <span className="xs faint">{t(`bots.advisor.modeHint.${mode}`)}</span>
            </div>
          }
          onSend={(question) => void send(question, attachments)}
          onStop={stop}
        />
      </DropArea>
      {compact ? null : (
        <aside className="advice-side">
          <Panel title={t('bots.advisor.gaps')} icon="check" actions={data.gaps.length ? <Chip tone={data.gaps[0].level}>{data.gaps.length}</Chip> : null}>
            {gaps}
          </Panel>
          <Panel title={t('bots.advisor.earlier')} icon="clock">
            {earlier}
          </Panel>
        </aside>
      )}
      {reviewing ? <FlowReview key={reviewing.id} step={reviewing} problem={data.design} locale={locale} open={scope === 'flow' && reviewing.payload.flow?.id === subject.flowId ? form : null} onApply={scope === 'flow' && reviewing.payload.flow?.id === subject.flowId ? onApplyFlow : null} onChange={change} onClose={() => setReviewing(null)} /> : null}
    </div>
  );
}
