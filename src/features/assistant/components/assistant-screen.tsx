'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ActionView } from '@/core/claude/console';
import type { Engine } from '@/core/claude/prompts';
import { describeError } from '@/core/format/errors';
import type { ConversationSummary } from '@/services/assistant/conversations';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { PageOf } from '@/shared/lib/use-paged';
import { usePaged } from '@/shared/lib/use-paged';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, LoadMore } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteChatAction, listConversationsAction, openChatAction } from '../actions';
import type { DraftChat } from '../draft';
import { draftHref } from '../draft';
import { highlightParts, searchWords } from '../highlight';
import { ActionCard } from './action-card';
import { AnalysisView } from './ask-claude';

export type ChatSummary = ConversationSummary;

export interface ChatMessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, unknown> | null;
  at: number;
  actions?: ActionView[];
}

export interface EngineStatus {
  defaultEngine: Engine;
  apiKey: boolean;
  claudeCode: { available: boolean; version?: string; error?: string };
  agent: { name: string; email: string | null } | null;
  model: string;
}

export interface BackgroundAnalysis {
  id: string;
  trigger: 'auto' | 'review';
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  risk: string | null;
  summary: string | null;
  error: string | null;
  at: number;
}

const ENGINE_LABEL: Record<string, MessageKey> = { api: 'assistant.engine.api', 'claude-code': 'assistant.engine.cli', agent: 'assistant.engine.agent' };

interface StreamState {
  text: string;
  thinking: string;
  status: string | null;
  error: string | null;
  actions: ActionView[];
}

const SUGGESTIONS: MessageKey[] = ['assistant.suggest.health', 'assistant.suggest.capacity', 'assistant.suggest.scale', 'assistant.suggest.risks'];

/**
 * One conversation. A draft has no record yet: the first question creates it, then the
 * screen moves to its address. While an answer streams, the list follows it only as long
 * as the reader stays at its end; scrolling up to read stops that, and nothing ever moves
 * the page itself except one scroll to the question just sent.
 */
function Conversation({
  chatId,
  draft,
  project,
  messages,
  engine,
  canOperate,
}: {
  chatId: string | null;
  draft: DraftChat | null;
  project: { id: string; slug: string };
  messages: ChatMessageRow[];
  engine: string;
  canOperate: boolean;
}) {
  const t = useTranslator();
  const router = useRouter();
  const [input, setInput] = useState('');
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [stream, setStream] = useState<StreamState | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const following = useRef(true);

  const onScroll = () => {
    const element = list.current;
    if (element) following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  };

  useEffect(() => {
    const element = list.current;
    if (element && following.current && element.scrollHeight > element.clientHeight) element.scrollTop = element.scrollHeight;
  }, [messages.length, stream?.text, pendingQuestion]);

  /* What the engine says it is doing: waiting for a paired machine, or reading the collected history. */
  const statusText = (status: string): string | null => {
    if (status === 'agent.queued') return t('assistant.status.queued');
    const [kind, ...rest] = status.split(':');
    const resource = rest.join(':');
    if (kind === 'history.list') return t('assistant.status.historyList', { resource });
    if (kind === 'history.read') return t('assistant.status.historyRead', { resource });
    if (kind === 'logs.search') return t('assistant.status.logsSearch', { resource });
    if (kind.startsWith('console.')) return t(kind === 'console.propose_change' ? 'assistant.status.propose' : 'assistant.status.console');
    return status || null;
  };

  const send = async (question: string) => {
    if (!question.trim() || stream) return;
    setPendingQuestion(question);
    setInput('');
    setStream({ text: '', thinking: '', status: null, error: null, actions: [] });
    following.current = true;
    requestAnimationFrame(() => {
      const element = list.current;
      if (element) element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' });
    });
    let id = chatId;
    if (!id && draft) {
      const created = await openChatAction(project.id, { resourceId: draft.resourceId, findingId: draft.findingId, title: draft.title, engine: draft.engine });
      if ('error' in created) {
        setStream({ text: '', thinking: '', status: null, error: created.error, actions: [] });
        return;
      }
      id = created.id;
    }
    if (!id) return;
    const response = await fetch(withBasePath(`/api/chat/${id}`), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: question }),
    });
    if (!response.ok || !response.body) {
      setStream({ text: '', thinking: '', status: null, error: await response.text(), actions: [] });
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let failed = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
        const data = block.split('\n').find((line) => line.startsWith('data: '));
        if (!data) continue;
        const chunk = JSON.parse(data.slice(6)) as { kind: string; text?: string; status?: string; message?: string; action?: ActionView };
        setStream((current) => {
          const state = current ?? { text: '', thinking: '', status: null, error: null, actions: [] };
          if (chunk.kind === 'delta') return { ...state, text: state.text + (chunk.text ?? ''), status: null };
          if (chunk.kind === 'thinking') return { ...state, thinking: state.thinking + (chunk.text ?? '') };
          if (chunk.kind === 'status') return { ...state, status: statusText(chunk.status ?? '') };
          if (chunk.kind === 'action' && chunk.action) return { ...state, actions: [...state.actions, chunk.action] };
          if (chunk.kind === 'error') {
            failed = true;
            return { ...state, error: chunk.message ?? 'error' };
          }
          return state;
        });
      }
    }
    if (!chatId) {
      router.replace(`/p/${project.slug}/assistant?s=${id}`, { scroll: false });
      return;
    }
    router.refresh();
    if (!failed) {
      setStream(null);
      setPendingQuestion(null);
    }
  };

  return (
    <div className="panel chat-view">
      <div className="messages" ref={list} onScroll={onScroll}>
        {messages.length === 0 && !pendingQuestion ? (
          <div className="stack" style={{ margin: 'auto', maxWidth: 560, textAlign: 'center' }}>
            <Icon name="assistant" size={36} style={{ margin: '0 auto', color: 'var(--accent)' }} />
            <h3>{t('assistant.start.title')}</h3>
            <p className="muted small">{t('assistant.start.body')}</p>
            {canOperate ? (
              <div className="row wrap" style={{ justifyContent: 'center' }}>
                {SUGGESTIONS.map((key) => (
                  <button key={key} type="button" className="btn btn-sm" onClick={() => void send(t(key))}>
                    {t(key)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {messages.map((message) => (
          <div key={message.id} className={`msg ${message.role}`}>
            <div className="who">
              <Icon name={message.role === 'user' ? 'users' : 'assistant'} size={12} />
              {message.role === 'user' ? t('assistant.you') : t('assistant.claude')}
              {message.meta && typeof message.meta.model === 'string' ? <span className="faint">· {message.meta.model}</span> : null}
            </div>
            {message.role === 'assistant' ? <Markdown text={message.content} /> : <div className="body">{message.content}</div>}
            {message.actions?.map((action) => <ActionCard key={action.id} action={action} canOperate={canOperate} />)}
          </div>
        ))}
        {pendingQuestion && !messages.some((message) => message.role === 'user' && message.content === pendingQuestion && stream === null) ? (
          <div className="msg user">
            <div className="body">{pendingQuestion}</div>
          </div>
        ) : null}
        {stream ? (
          <div className="msg assistant">
            <div className="who">
              <Icon name="assistant" size={12} />
              {t('assistant.claude')} · {engine}
            </div>
            {stream.thinking ? <div className="thinking">{stream.thinking}</div> : null}
            {stream.text ? (
              <Markdown text={stream.text} />
            ) : stream.error ? null : (
              <span className="typing">
                <i />
                <i />
                <i />
              </span>
            )}
            {stream.actions.map((action) => <ActionCard key={action.id} action={action} canOperate={canOperate} />)}
            {stream.status ? <div className="faint xs">{stream.status}</div> : null}
            {stream.error ? <div className="notice crit small">{stream.error}</div> : null}
          </div>
        ) : null}
      </div>
      {canOperate ? (
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send(input);
          }}
        >
          <textarea
            className="textarea"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={t('assistant.placeholder')}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void send(input);
              }
            }}
          />
          <button type="submit" className="btn btn-primary" disabled={Boolean(stream) || !input.trim()}>
            <Icon name="send" size={16} />
          </button>
        </form>
      ) : null}
    </div>
  );
}

const RISK_TONE: Record<string, 'ok' | 'info' | 'warn' | 'crit'> = { low: 'ok', medium: 'info', high: 'warn', critical: 'crit' };

/** What wizmoni read by itself: analyses of findings as they opened, and the periodic review of the project. */
function BackgroundPanel({ items, focus }: { items: BackgroundAnalysis[]; focus: string | null }) {
  const t = useTranslator();
  const format = useFormat();
  const [open, setOpen] = useState<string | null>(focus ?? items[0]?.id ?? null);
  return (
    <Panel title={t('assistant.background.title')} icon="clock">
      {items.length === 0 ? (
        <Empty title={t('assistant.background.empty.title')} body={t('assistant.background.empty.body')} />
      ) : (
        <div className="split">
          <div className="chat-list">
            {items.map((item) => (
              <button key={item.id} type="button" className={`linklike${open === item.id ? ' is-on' : ''}`} onClick={() => setOpen(item.id)}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <Chip tone="info">{t(item.trigger === 'review' ? 'assistant.background.review' : 'assistant.background.auto')}</Chip>
                  {item.status === 'RUNNING' ? <Chip>{t('analysis.running')}</Chip> : null}
                  {item.status === 'FAILED' ? <Chip tone="crit">{t('assistant.background.failed')}</Chip> : null}
                  {item.risk ? <Chip tone={RISK_TONE[item.risk] ?? 'muted'}>{t(`analysis.risk.${item.risk}` as MessageKey)}</Chip> : null}
                  <span className="xs faint">{format.ago(item.at)}</span>
                </div>
                <div className="small trunc">{item.summary ?? item.error ?? ''}</div>
              </button>
            ))}
          </div>
          <div>{open ? <AnalysisView key={open} id={open} /> : null}</div>
        </div>
      )}
    </Panel>
  );
}

function Highlighted({ text, words }: { text: string; words: readonly string[] }) {
  if (!words.length) return <>{text}</>;
  return (
    <>
      {highlightParts(text, words).map((part, index) =>
        part.hit ? (
          <mark key={index} className="convo-hit">
            {part.text}
          </mark>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

function ConversationRows({
  project,
  first,
  query,
  activeId,
  onPick,
}: {
  project: { id: string; slug: string };
  first: PageOf<ChatSummary>;
  query: string;
  activeId: string | null;
  onPick: () => void;
}) {
  const t = useTranslator();
  const format = useFormat();
  const list = usePaged(first, (cursor) => listConversationsAction(project.id, { cursor, query }));
  const words = query ? searchWords(query) : [];
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useRef(list.loadMore);
  const hasNext = Boolean(list.next);
  const count = list.items.length;

  useEffect(() => {
    more.current = list.loadMore;
  });

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !hasNext || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) more.current();
    }, { root: node.closest('.convo-list'), rootMargin: '0px 0px 200px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNext, count]);

  if (!list.items.length) return <p className="convo-empty xs muted">{query ? t('assistant.search.none', { query }) : t('assistant.list.empty')}</p>;
  return (
    <>
      {list.items.map((chat) => {
        const title = chat.title === '…' ? t('assistant.untitled') : chat.title;
        const on = activeId === chat.id;
        return (
          <Link key={chat.id} href={`/p/${project.slug}/assistant?s=${chat.id}`} scroll={false} className={cn('convo-item', on && 'is-on')} aria-current={on ? 'page' : undefined} onClick={onPick} title={title}>
            <span className="convo-item-title">
              <Highlighted text={title} words={words} />
            </span>
            {chat.match ? (
              <span className="convo-item-match">
                <b>{chat.match.role === 'user' ? t('assistant.you') : t('assistant.claude')}:</b> <Highlighted text={chat.match.text} words={words} />
              </span>
            ) : null}
            <span className="convo-item-meta">
              {chat.scope ? <span className="trunc">{chat.scope === 'finding' ? t('assistant.scope.finding') : chat.scope}</span> : null}
              <span>{t('assistant.messageCount', { count: chat.messages })}</span>
              <span>{format.ago(chat.updatedAt)}</span>
            </span>
          </Link>
        );
      })}
      <div ref={sentinel} className="convo-sentinel" aria-hidden="true" />
      <LoadMore shown={list.items.length} next={list.next} pending={list.pending} error={list.error} onMore={list.loadMore} />
    </>
  );
}

function ConversationList({ project, first, activeId, onPick }: { project: { id: string; slug: string }; first: PageOf<ChatSummary>; activeId: string | null; onPick: () => void }) {
  const t = useTranslator();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ term: string; page: PageOf<ChatSummary> | null; error: string | null } | null>(null);
  const term = query.trim();

  useEffect(() => {
    if (!term) return;
    let live = true;
    const timer = window.setTimeout(() => {
      listConversationsAction(project.id, { query: term, cursor: null })
        .then((page) => {
          if (live) setFound({ term, page, error: null });
        })
        .catch((error: unknown) => {
          if (live) setFound({ term, page: null, error: describeError(error) });
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [project.id, term]);

  const shown = term && found ? found : null;
  const stale = Boolean(shown && shown.term !== term);

  return (
    <>
      <div className="convo-search">
        <Icon name="search" size={14} />
        <input
          type="search"
          className="input input-sm"
          value={query}
          maxLength={120}
          placeholder={t('assistant.search.placeholder')}
          aria-label={t('assistant.search.placeholder')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery('');
            }
          }}
        />
        {term && (!shown || stale) ? <Icon name="refresh" size={13} className="spin convo-search-busy" /> : null}
      </div>
      <nav className={cn('convo-list', stale && 'is-stale')} aria-label={t('assistant.list.title')} aria-busy={stale || (Boolean(term) && !shown)}>
        {!term ? (
          <ConversationRows key="all" project={project} first={first} query="" activeId={activeId} onPick={onPick} />
        ) : !shown ? (
          <p className="convo-empty xs muted">{t('assistant.search.searching')}</p>
        ) : shown.page ? (
          <ConversationRows key={`q:${shown.term}`} project={project} first={shown.page} query={shown.term} activeId={activeId} onPick={onPick} />
        ) : (
          <p className="convo-empty xs error-text">{shown.error}</p>
        )}
      </nav>
    </>
  );
}

function useFitHeight(ref: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => element.style.setProperty('--convo-top', `${Math.max(0, Math.round(element.getBoundingClientRect().top + window.scrollY))}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer && element.previousElementSibling) observer.observe(element.previousElementSibling);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref]);
}

export function AssistantScreen({
  project,
  chats,
  active,
  messages,
  status,
  canOperate,
  background,
  focus,
  draft,
}: {
  project: { id: string; slug: string };
  chats: PageOf<ChatSummary>;
  active: ChatSummary | null;
  messages: ChatMessageRow[];
  status: EngineStatus;
  canOperate: boolean;
  background: BackgroundAnalysis[];
  focus: string | null;
  draft: (DraftChat & { scope: string | null }) | null;
}) {
  const t = useTranslator();
  const router = useRouter();
  const shell = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine>(status.defaultEngine);
  const [listOpen, setListOpen] = useState(false);
  const ready = engine === 'api' ? status.apiKey : engine === 'agent' ? status.agent !== null : status.claudeCode.available;
  const readiness =
    engine === 'api'
      ? status.apiKey
        ? t('assistant.engine.apiReady', { model: status.model })
        : t('assistant.engine.apiMissing')
      : engine === 'agent'
        ? status.agent
          ? t('assistant.engine.agentReady', { machine: status.agent.name, account: status.agent.email ?? '' })
          : t('assistant.engine.agentMissing')
        : status.claudeCode.available
          ? t('assistant.engine.cliReady', { version: status.claudeCode.version ?? '' })
          : t('assistant.engine.cliMissing', { error: status.claudeCode.error ?? '' });

  useFitHeight(shell);

  useEffect(() => {
    if (!listOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setListOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [listOpen]);

  const toggle = (
    <button type="button" className="btn btn-sm convo-toggle" onClick={() => setListOpen(true)} aria-expanded={listOpen}>
      <Icon name="sidebar" size={14} />
      {t('assistant.list.open')}
    </button>
  );

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.section.respond')} title={t('assistant.title')} lede={t('assistant.lede')} />
      <div ref={shell} className={cn('convo-shell', listOpen && 'is-list-open')}>
        <aside className="convo-side" aria-label={t('assistant.list.title')}>
          <div className="convo-side-head">
            <div className="row spread">
              <b className="small">{t('assistant.list.title')}</b>
              <button type="button" className="icon-btn convo-close" onClick={() => setListOpen(false)} aria-label={t('common.close')} title={t('common.close')}>
                <Icon name="x" size={16} />
              </button>
            </div>
            {canOperate ? (
              <div className="convo-new">
                <div className="convo-new-row">
                  <SelectBox className="select select-sm" value={engine} onChange={(event) => setEngine(event.target.value as Engine)} aria-label={t('settings.engine')}>
                    <option value="api">{t('assistant.engine.api')}</option>
                    <option value="claude-code">{t('assistant.engine.cli')}</option>
                    <option value="agent">{t('assistant.engine.agent')}</option>
                  </SelectBox>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={!ready}
                    onClick={() => {
                      setListOpen(false);
                      router.push(draftHref(project.slug, { engine }), { scroll: false });
                    }}
                  >
                    <Icon name="plus" size={14} />
                    {t('assistant.new')}
                  </button>
                </div>
                <div className="xs faint convo-readiness" title={readiness}>
                  {readiness}
                </div>
                {!ready ? (
                  <Link href="/settings" className="xs">
                    {engine === 'agent' ? t('assistant.pairMachine') : t('assistant.configure')}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
          <ConversationList project={project} first={chats} activeId={active?.id ?? null} onPick={() => setListOpen(false)} />
        </aside>
        <section className="convo-main">
          {active ? (
            <>
              <div className="convo-main-head">
                {toggle}
                <h3 className="trunc grow" title={active.title === '…' ? t('assistant.untitled') : active.title}>
                  {active.title === '…' ? t('assistant.untitled') : active.title}
                </h3>
                <Chip tone="accent">{t(ENGINE_LABEL[active.engine] ?? 'assistant.engine.api')}</Chip>
                {active.scope ? <Chip>{active.scope === 'finding' ? t('assistant.scope.finding') : active.scope}</Chip> : null}
                {canOperate ? (
                  <ConfirmButton
                    label=""
                    icon="trash"
                    small
                    variant="ghost"
                    title={t('assistant.delete.title')}
                    body={t('assistant.delete.body')}
                    confirmLabel={t('common.delete')}
                    onConfirm={async () => {
                      await deleteChatAction(active.id);
                      router.push(`/p/${project.slug}/assistant`, { scroll: false });
                    }}
                  />
                ) : null}
              </div>
              {active.engine === 'claude-code' && !status.claudeCode.available ? <Notice tone="warn">{t('assistant.engine.cliMissing', { error: status.claudeCode.error ?? '' })}</Notice> : null}
              <Conversation key={active.id} chatId={active.id} draft={null} project={project} messages={messages} engine={active.engine} canOperate={canOperate} />
              <div className="hint convo-hint">{t('assistant.contextNote')}</div>
            </>
          ) : draft ? (
            <>
              <div className="convo-main-head">
                {toggle}
                <h3 className="trunc grow">{draft.title === '…' ? t('assistant.untitled') : draft.title}</h3>
                <Chip tone="accent">{t(ENGINE_LABEL[draft.engine] ?? 'assistant.engine.api')}</Chip>
                {draft.scope ? <Chip>{draft.scope === 'finding' ? t('assistant.scope.finding') : draft.scope}</Chip> : null}
              </div>
              <Conversation key="draft" chatId={null} draft={draft} project={project} messages={[]} engine={draft.engine} canOperate={canOperate} />
              <div className="hint convo-hint">{t('assistant.contextNote')}</div>
            </>
          ) : (
            <>
              <div className="convo-main-head is-bare">{toggle}</div>
              <div className="panel convo-blank">
                <Empty title={t('assistant.empty.title')} body={t('assistant.empty.body')} />
              </div>
            </>
          )}
        </section>
      </div>
      <BackgroundPanel items={background} focus={focus} />
    </div>
  );
}
