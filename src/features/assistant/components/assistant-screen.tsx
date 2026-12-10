'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Engine } from '@/core/claude/prompts';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import { Chip, Empty, Notice, PageHead, Panel } from '@/shared/ui/primitives';
import { deleteChatAction, openChatAction } from '../actions';
import type { DraftChat } from '../draft';
import { draftHref } from '../draft';
import { AnalysisView } from './ask-claude';

export interface ChatSummary {
  id: string;
  title: string;
  engine: string;
  updatedAt: number;
  messages: number;
  scope: string | null;
}

export interface ChatMessageRow {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, unknown> | null;
  at: number;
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
  const bottom = useRef<HTMLDivElement>(null);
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
    return status || null;
  };

  const send = async (question: string) => {
    if (!question.trim() || stream) return;
    setPendingQuestion(question);
    setInput('');
    setStream({ text: '', thinking: '', status: null, error: null });
    following.current = true;
    requestAnimationFrame(() => bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    let id = chatId;
    if (!id && draft) {
      const created = await openChatAction(project.id, { resourceId: draft.resourceId, findingId: draft.findingId, title: draft.title, engine: draft.engine });
      if ('error' in created) {
        setStream({ text: '', thinking: '', status: null, error: created.error });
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
      setStream({ text: '', thinking: '', status: null, error: await response.text() });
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
        const chunk = JSON.parse(data.slice(6)) as { kind: string; text?: string; status?: string; message?: string };
        setStream((current) => {
          const state = current ?? { text: '', thinking: '', status: null, error: null };
          if (chunk.kind === 'delta') return { ...state, text: state.text + (chunk.text ?? ''), status: null };
          if (chunk.kind === 'thinking') return { ...state, thinking: state.thinking + (chunk.text ?? '') };
          if (chunk.kind === 'status') return { ...state, status: statusText(chunk.status ?? '') };
          if (chunk.kind === 'error') {
            failed = true;
            return { ...state, error: chunk.message ?? 'error' };
          }
          return state;
        });
      }
    }
    if (!chatId) {
      router.replace(`/p/${project.slug}/assistant?s=${id}`);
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
            {stream.status ? <div className="faint xs">{stream.status}</div> : null}
            {stream.error ? <div className="notice crit small">{stream.error}</div> : null}
          </div>
        ) : null}
        <div ref={bottom} />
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
  chats: ChatSummary[];
  active: ChatSummary | null;
  messages: ChatMessageRow[];
  status: EngineStatus;
  canOperate: boolean;
  background: BackgroundAnalysis[];
  focus: string | null;
  draft: (DraftChat & { scope: string | null }) | null;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [engine, setEngine] = useState<Engine>(status.defaultEngine);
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

  return (
    <div className="page">
      <PageHead eyebrow={t('nav.assistant')} title={t('assistant.title')} lede={t('assistant.lede')} />
      <div className="chat">
        <div className="stack">
          {canOperate ? (
            <Panel bodyClassName="tight">
              <div className="stack">
                <select className="select" value={engine} onChange={(event) => setEngine(event.target.value as Engine)} aria-label={t('settings.engine')}>
                  <option value="api">{t('assistant.engine.api')}</option>
                  <option value="claude-code">{t('assistant.engine.cli')}</option>
                  <option value="agent">{t('assistant.engine.agent')}</option>
                </select>
                <div className="xs faint">{readiness}</div>
                <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => router.push(draftHref(project.slug, { engine }))}>
                  <Icon name="plus" size={16} />
                  {t('assistant.new')}
                </button>
                {!ready ? (
                  <Link href="/settings" className="xs">
                    {engine === 'agent' ? t('assistant.pairMachine') : t('assistant.configure')}
                  </Link>
                ) : null}
              </div>
            </Panel>
          ) : null}
          <div className="chat-list">
            {chats.map((chat) => (
              <Link key={chat.id} href={`/p/${project.slug}/assistant?s=${chat.id}`} className={active?.id === chat.id ? 'is-on' : ''}>
                <div className="trunc" style={{ fontWeight: 600 }}>
                  {chat.title === '…' ? t('assistant.untitled') : chat.title}
                </div>
                <div className="xs faint row" style={{ gap: 6 }}>
                  {chat.scope ? <span className="trunc">{chat.scope}</span> : null}
                  <span>· {t('assistant.messageCount', { count: chat.messages })}</span>
                  <span>· {format.ago(chat.updatedAt)}</span>
                </div>
              </Link>
            ))}
          </div>
        </div>
        {active ? (
          <div className="stack">
            <div className="row spread wrap">
              <div className="row wrap grow">
                <h3 className="trunc">{active.title === '…' ? t('assistant.untitled') : active.title}</h3>
                <Chip tone="accent">{t(ENGINE_LABEL[active.engine] ?? 'assistant.engine.api')}</Chip>
                {active.scope ? <Chip>{active.scope}</Chip> : null}
              </div>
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
                    router.push(`/p/${project.slug}/assistant`);
                  }}
                />
              ) : null}
            </div>
            {active.engine === 'claude-code' && !status.claudeCode.available ? <Notice tone="warn">{t('assistant.engine.cliMissing', { error: status.claudeCode.error ?? '' })}</Notice> : null}
            <Conversation key={active.id} chatId={active.id} draft={null} project={project} messages={messages} engine={active.engine} canOperate={canOperate} />
            <div className="hint">{t('assistant.contextNote')}</div>
          </div>
        ) : draft ? (
          <div className="stack">
            <div className="row wrap grow">
              <h3 className="trunc">{draft.title === '…' ? t('assistant.untitled') : draft.title}</h3>
              <Chip tone="accent">{t(ENGINE_LABEL[draft.engine] ?? 'assistant.engine.api')}</Chip>
              {draft.scope ? <Chip>{draft.scope}</Chip> : null}
            </div>
            <Conversation key="draft" chatId={null} draft={draft} project={project} messages={[]} engine={draft.engine} canOperate={canOperate} />
            <div className="hint">{t('assistant.contextNote')}</div>
          </div>
        ) : (
          <div className="panel">
            <Empty title={t('assistant.empty.title')} body={t('assistant.empty.body')} />
          </div>
        )}
      </div>
      <BackgroundPanel items={background} focus={focus} />
    </div>
  );
}
