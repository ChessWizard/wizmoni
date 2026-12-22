'use client';

import { useRouter } from 'next/navigation';
import { Fragment, createContext, memo, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, useTransition } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from 'react';
import type { DiffRow } from '@/core/delivery/pulls';
import { diffRows } from '@/core/delivery/pulls';
import type { FileTreeNode, ReviewSide, ThreadComment } from '@/core/delivery/review';
import { collapsedReason, fileTree, linePlaces, patchHash, rowAnchor, textHash, treeOrder } from '@/core/delivery/review';
import type { PullDetail, PullThread } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice } from '@/shared/ui/primitives';
import { commentLineAction, replyThreadAction, resolveThreadAction } from '../review-actions';
import type { PendingComment, PendingReview } from '../review-store';
import { newCommentId, useViewedFiles } from '../review-store';
import { useErrorText } from './delivery-parts';

type File = PullDetail['files'][number];
type Failure = { error: string; detail?: string };
type ViewedState = 'no' | 'yes' | 'changed';
type Filter = 'all' | 'unviewed' | 'commented';

export interface LineTarget {
  path: string;
  side: ReviewSide;
  line: number;
}

export interface ProblemMarker extends LineTarget {
  key: string;
  title: string;
  kind: string;
  body: string;
}

export interface FilesHandle {
  jump: (target: LineTarget) => void;
}

interface Composing extends LineTarget {
  key: string;
  startLine: number | null;
  startSide: ReviewSide | null;
  editing: string | null;
  initial: string;
}

interface FileItems {
  threads: PullThread[];
  outdated: PullThread[];
  pending: PendingComment[];
  problems: ProblemMarker[];
  composers: Composing[];
}

interface Pick {
  index: number;
  hunk: number;
  side: ReviewSide;
  line: number;
}

interface Actions {
  canComment: boolean;
  reviewing: boolean;
  added: ReadonlySet<string>;
  onLine: (path: string, pick: Pick, extend: boolean) => void;
  onCancel: (key: string) => void;
  onSingle: (composer: Composing, text: string) => Promise<Failure | null>;
  onReview: (composer: Composing, text: string) => void;
  onSave: (composer: Composing, text: string) => void;
  onEdit: (comment: PendingComment) => void;
  onRemove: (comment: PendingComment) => void;
  onReply: (thread: PullThread, text: string) => Promise<Failure | null>;
  onResolve: (thread: PullThread, resolved: boolean) => Promise<Failure | null>;
  onProblem: (problem: ProblemMarker) => void;
}

const NO_ITEMS: FileItems = { threads: [], outdated: [], pending: [], problems: [], composers: [] };
const STATUS_TONE: Record<string, Tone> = { added: 'ok', removed: 'crit', modified: 'info', renamed: 'accent', copied: 'accent', changed: 'info' };
const SIGN = { add: '+', del: '−', ctx: ' ', hunk: '', meta: '' } as const;
const INITIAL_ROWS = 600;

const ActionsContext = createContext<Actions | null>(null);

function useActions(): Actions {
  const actions = useContext(ActionsContext);
  if (!actions) throw new Error('FilesView actions are missing');
  return actions;
}

const anchorKey = (side: ReviewSide, line: number) => `${side}:${line}`;
export const fileDomId = (path: string) => `pr-f-${textHash(path)}`;
export const lineDomId = (path: string, side: ReviewSide, line: number) => `pr-l-${textHash(path)}-${side === 'LEFT' ? 'l' : 'r'}${line}`;

function stickyOffset(): number {
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chrome-h'));
  return (Number.isFinite(value) ? value : 60) + 52;
}

function revealWhenReady(id: string, fallback: string | null, block: ScrollLogicalPosition = 'center', tries = 30): void {
  const element = document.getElementById(id);
  if (element) {
    element.scrollIntoView({ block, behavior: 'smooth' });
    element.classList.remove('is-flash');
    void element.getBoundingClientRect();
    element.classList.add('is-flash');
    window.setTimeout(() => element.classList.remove('is-flash'), 1600);
    return;
  }
  if (tries > 0) {
    window.requestAnimationFrame(() => revealWhenReady(id, fallback, block, tries - 1));
    return;
  }
  if (fallback) document.getElementById(fallback)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

export function WritePreview({ value, onChange, placeholder, rows = 4, focus, onKeyDown, id, label }: { value: string; onChange: (value: string) => void; placeholder: string; rows?: number; focus?: boolean; onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void; id?: string; label?: string }) {
  const t = useTranslator();
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) area.current?.focus();
  }, [focus]);
  return (
    <div className="pr-editor">
      <div className="pr-editor-tabs" role="tablist">
        {(['write', 'preview'] as const).map((value) => (
          <button key={value} type="button" role="tab" aria-selected={mode === value} className={cn('pr-editor-tab', mode === value && 'is-on')} onClick={() => setMode(value)}>
            {t(value === 'write' ? 'delivery.pr.compose.write' : 'delivery.pr.compose.preview')}
          </button>
        ))}
      </div>
      {mode === 'write' ? (
        <textarea ref={area} id={id} className="input pr-editor-input" rows={rows} value={value} maxLength={20000} placeholder={placeholder} aria-label={label ?? placeholder} onChange={(event) => onChange(event.target.value)} onKeyDown={onKeyDown} />
      ) : (
        <div className="pr-editor-preview pull-markdown small">{value.trim() ? <Markdown text={value} /> : <span className="muted">{t('delivery.pr.compose.empty')}</span>}</div>
      )}
    </div>
  );
}

function failureText(errorText: ReturnType<typeof useErrorText>, failure: Failure): string {
  return failure.detail ? `${errorText(failure.error)} — ${failure.detail}` : errorText(failure.error);
}

function rangeLabel(t: ReturnType<typeof useTranslator>, item: { side: ReviewSide; line: number | null; startLine: number | null }): string {
  if (item.line === null) return '';
  if (item.startLine && item.startLine !== item.line) return t('delivery.pr.compose.range', { start: item.startLine, end: item.line });
  return item.side === 'LEFT' ? t('delivery.pr.compose.lineOld', { line: item.line }) : t('delivery.pr.compose.line', { line: item.line });
}

function Composer({ composing }: { composing: Composing }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const actions = useActions();
  const [text, setText] = useState(composing.initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const editing = composing.editing !== null;
  const filled = text.trim().length > 0;

  const primary = () => {
    if (!filled || pending) return;
    if (editing) actions.onSave(composing, text);
    else actions.onReview(composing, text);
  };
  const single = () => {
    if (!filled) return;
    setError(null);
    start(async () => {
      const failure = await actions.onSingle(composing, text);
      if (failure) setError(failureText(errorText, failure));
    });
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      primary();
    } else if (event.key === 'Escape' && !filled) {
      event.preventDefault();
      actions.onCancel(composing.key);
    }
  };

  return (
    <div className="pr-composer" data-composer={composing.key}>
      <div className="pr-composer-head xs muted">{rangeLabel(t, composing)}</div>
      <WritePreview value={text} onChange={setText} placeholder={t('delivery.pr.compose.placeholder')} focus onKeyDown={onKeyDown} />
      {error ? <Notice tone="crit">{error}</Notice> : null}
      <div className="pr-composer-foot">
        <span className="xs faint pr-composer-keys">{t('delivery.pr.compose.keys')}</span>
        <span className="pr-composer-buttons">
          <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => actions.onCancel(composing.key)}>
            {t('common.cancel')}
          </button>
          {editing ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={!filled} onClick={primary}>
              {t('common.save')}
            </button>
          ) : (
            <>
              <button type="button" className="btn btn-sm" disabled={pending || !filled} onClick={single}>
                {pending ? <Icon name="refresh" size={13} className="spin" /> : null}
                {t('delivery.pr.compose.single')}
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={pending || !filled} onClick={primary}>
                {t(actions.reviewing ? 'delivery.pr.compose.add' : 'delivery.pr.compose.start')}
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  );
}

function ThreadView({ thread }: { thread: PullThread }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useErrorText();
  const actions = useActions();
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const open = expanded ?? !thread.resolved;
  const first = thread.comments[0];

  const reply = () => {
    if (!text.trim()) return;
    setError(null);
    start(async () => {
      const failure = await actions.onReply(thread, text);
      if (failure) setError(failureText(errorText, failure));
      else {
        setText('');
        setReplying(false);
      }
    });
  };
  const resolve = (resolved: boolean) => {
    setError(null);
    start(async () => {
      const failure = await actions.onResolve(thread, resolved);
      if (failure) setError(failureText(errorText, failure));
      else setExpanded(!resolved);
    });
  };

  return (
    <article className={cn('pr-thread', thread.resolved && 'is-resolved', thread.outdated && 'is-outdated')}>
      <header className="pr-thread-head">
        <button type="button" className="pr-thread-toggle" onClick={() => setExpanded(!open)} aria-expanded={open}>
          <Icon name={open ? 'down' : 'chevron'} size={12} />
          <b className="small">{first?.author ?? '—'}</b>
          {!open && first ? <span className="xs muted pr-thread-peek">{first.body.replace(/\s+/g, ' ').slice(0, 120)}</span> : null}
        </button>
        <span className="row" style={{ gap: 6 }}>
          {thread.startLine ? <span className="xs faint mono">{rangeLabel(t, thread)}</span> : null}
          {thread.outdated ? <Chip tone="warn">{t('delivery.pr.thread.outdated')}</Chip> : null}
          {thread.resolved ? <Chip tone="ok">{t('delivery.pr.thread.resolved')}</Chip> : null}
          {first?.url ? (
            <a href={first.url} target="_blank" rel="noreferrer" className="faint" aria-label={t('delivery.pull.openOnGitHub')} title={t('delivery.pull.openOnGitHub')}>
              <Icon name="external" size={12} />
            </a>
          ) : null}
        </span>
      </header>
      {open ? (
        <div className="pr-thread-body">
          {thread.outdated && thread.originalLine ? <span className="xs faint">{t('delivery.pr.thread.wasOn', { line: thread.originalLine })}</span> : null}
          {thread.comments.map((comment) => (
            <div key={comment.id} className="pr-thread-comment">
              <div className="row wrap xs muted" style={{ gap: 6 }}>
                <b>{comment.author ?? '—'}</b>
                {comment.at ? <span title={format.dateTime(comment.at)}>{t('delivery.ago', { time: format.ago(comment.at) })}</span> : null}
              </div>
              {comment.body ? (
                <div className="pull-markdown small">
                  <Markdown text={comment.body} />
                </div>
              ) : null}
            </div>
          ))}
          {error ? <Notice tone="crit">{error}</Notice> : null}
          {actions.canComment ? (
            replying ? (
              <div className="pr-reply">
                <WritePreview
                  value={text}
                  onChange={setText}
                  rows={3}
                  placeholder={t('delivery.pr.compose.replyPlaceholder')}
                  focus
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                      event.preventDefault();
                      reply();
                    } else if (event.key === 'Escape' && !text.trim()) setReplying(false);
                  }}
                />
                <div className="pr-composer-buttons">
                  <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => setReplying(false)}>
                    {t('common.cancel')}
                  </button>
                  <button type="button" className="btn btn-sm btn-primary" disabled={pending || !text.trim()} onClick={reply}>
                    {pending ? <Icon name="refresh" size={13} className="spin" /> : null}
                    {t('delivery.pr.compose.reply')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="pr-thread-actions">
                <button type="button" className="btn btn-sm btn-ghost pr-reply-open" onClick={() => setReplying(true)}>
                  <Icon name="message" size={13} />
                  {t('delivery.pr.compose.replyPlaceholder')}
                </button>
                {thread.threadId && (thread.resolved ? thread.canUnresolve : thread.canResolve) ? (
                  <button type="button" className="btn btn-sm" disabled={pending} onClick={() => resolve(!thread.resolved)}>
                    {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name={thread.resolved ? 'refresh' : 'check'} size={13} />}
                    {t(thread.resolved ? 'delivery.pr.thread.unresolve' : 'delivery.pr.thread.resolve')}
                  </button>
                ) : null}
              </div>
            )
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

function PendingCard({ comment }: { comment: PendingComment }) {
  const t = useTranslator();
  const actions = useActions();
  return (
    <article className="pr-pending">
      <header className="row wrap" style={{ gap: 6 }}>
        <Chip tone="warn">{t('delivery.pr.pending')}</Chip>
        {comment.source ? (
          <Chip tone="accent">
            <Icon name="assistant" size={11} />
            {t('delivery.pr.claudeDraft')}
          </Chip>
        ) : null}
        {comment.startLine ? <span className="xs faint mono">{rangeLabel(t, comment)}</span> : null}
        {actions.canComment ? (
          <span className="row pr-pending-actions" style={{ gap: 4 }}>
            <button type="button" className="icon-btn" onClick={() => actions.onEdit(comment)} aria-label={t('common.edit')} title={t('common.edit')}>
              <Icon name="edit" size={14} />
            </button>
            <button type="button" className="icon-btn" onClick={() => actions.onRemove(comment)} aria-label={t('common.remove')} title={t('common.remove')}>
              <Icon name="trash" size={14} />
            </button>
          </span>
        ) : null}
      </header>
      <div className="pull-markdown small">
        <Markdown text={comment.body} />
      </div>
    </article>
  );
}

function ProblemCard({ problem }: { problem: ProblemMarker }) {
  const t = useTranslator();
  const actions = useActions();
  const added = actions.added.has(problem.key);
  return (
    <div className="pr-problem">
      <Icon name="alert" size={14} />
      <span className="pr-problem-text small">
        <Chip tone="crit">{t(`delivery.pr.problem.kind.${problem.kind}` as MessageKey)}</Chip> <b>{problem.title}</b>
      </span>
      {actions.canComment ? (
        added ? (
          <span className="xs ok-text row" style={{ gap: 4 }}>
            <Icon name="check" size={12} />
            {t('delivery.pr.problem.added')}
          </span>
        ) : (
          <button type="button" className="btn btn-sm" onClick={() => actions.onProblem(problem)}>
            <Icon name="plus" size={13} />
            {t('delivery.pr.problem.add')}
          </button>
        )
      ) : null}
    </div>
  );
}

function LineItems({ items }: { items: FileItems }) {
  const editing = new Set(items.composers.map((composer) => composer.editing).filter((id): id is string => id !== null));
  return (
    <div className="pr-items">
      {items.problems.map((problem) => (
        <ProblemCard key={problem.key} problem={problem} />
      ))}
      {items.threads.map((thread) => (
        <ThreadView key={thread.id} thread={thread} />
      ))}
      {items.pending.map((comment) => (editing.has(comment.id) ? null : <PendingCard key={comment.id} comment={comment} />))}
      {items.composers.map((composer) => (
        <Composer key={composer.key} composing={composer} />
      ))}
    </div>
  );
}

function hunkIndexes(rows: readonly DiffRow[]): number[] {
  const out: number[] = [];
  let hunk = -1;
  for (const row of rows) {
    if (row.kind === 'hunk') hunk += 1;
    out.push(hunk);
  }
  return out;
}

function groupByAnchor(items: FileItems): Map<string, FileItems> {
  const out = new Map<string, FileItems>();
  const at = (side: ReviewSide, line: number) => {
    const key = anchorKey(side, line);
    let entry = out.get(key);
    if (!entry) {
      entry = { threads: [], outdated: [], pending: [], problems: [], composers: [] };
      out.set(key, entry);
    }
    return entry;
  };
  for (const thread of items.threads) if (thread.line !== null) at(thread.side, thread.line).threads.push(thread);
  for (const comment of items.pending) at(comment.side, comment.line).pending.push(comment);
  for (const problem of items.problems) at(problem.side, problem.line).problems.push(problem);
  for (const composer of items.composers) at(composer.side, composer.line).composers.push(composer);
  return out;
}

const DiffTable = memo(function DiffTable({ file, items }: { file: File; items: FileItems }) {
  const t = useTranslator();
  const actions = useActions();
  const [all, setAll] = useState(false);
  const { rows, cut } = useMemo(() => diffRows(file.patch, all ? 20_000 : INITIAL_ROWS), [file.patch, all]);
  const hunks = useMemo(() => hunkIndexes(rows), [rows]);
  const byAnchor = useMemo(() => groupByAnchor(items), [items]);
  const shown = useMemo(() => new Set(rows.map((row) => rowAnchor(row)).filter((anchor): anchor is { side: ReviewSide; line: number } => anchor !== null).map((anchor) => anchorKey(anchor.side, anchor.line))), [rows]);
  const selected = useMemo(() => {
    const out = new Set<number>();
    for (const composer of items.composers) {
      if (!composer.startLine || !composer.startSide) continue;
      const from = rows.findIndex((row) => {
        const anchor = rowAnchor(row);
        return anchor !== null && anchor.side === composer.startSide && anchor.line === composer.startLine;
      });
      const to = rows.findIndex((row) => {
        const anchor = rowAnchor(row);
        return anchor !== null && anchor.side === composer.side && anchor.line === composer.line;
      });
      if (from >= 0 && to >= from) for (let index = from; index <= to; index += 1) out.add(index);
    }
    return out;
  }, [items.composers, rows]);
  const orphans = useMemo(() => {
    const out: FileItems = { threads: [], outdated: [], pending: [], problems: [], composers: [] };
    for (const [key, entry] of byAnchor) {
      if (shown.has(key)) continue;
      out.threads.push(...entry.threads);
      out.pending.push(...entry.pending);
      out.problems.push(...entry.problems);
    }
    return out;
  }, [byAnchor, shown]);
  const hasOrphans = orphans.threads.length + orphans.pending.length + orphans.problems.length > 0;

  const pick = (row: DiffRow, index: number, extend: boolean) => {
    const anchor = rowAnchor(row);
    if (anchor) actions.onLine(file.filename, { index, hunk: hunks[index], side: anchor.side, line: anchor.line }, extend);
  };

  const number = (row: DiffRow, index: number, side: ReviewSide) => {
    const value = side === 'LEFT' ? row.oldLine : row.newLine;
    if (value === null) return '';
    const anchor = rowAnchor(row);
    if (!actions.canComment || !anchor || anchor.side !== side) return value;
    return (
      <button type="button" className="pr-num-btn" onClick={(event) => pick(row, index, event.shiftKey)} title={t('delivery.pull.files.commentLine', { line: value })} aria-label={t('delivery.pull.files.commentLine', { line: value })}>
        {value}
      </button>
    );
  };

  return (
    <div className="pr-diff-wrap">
      {hasOrphans ? (
        <div className="pr-orphans">
          <span className="xs warn-text">{cut ? t('delivery.pr.file.beyondCut') : t('delivery.pr.file.offDiff')}</span>
          <LineItems items={orphans} />
        </div>
      ) : null}
      <table className="pr-diff">
        <tbody>
          {rows.map((row, index) => {
            const anchor = rowAnchor(row);
            const here = anchor ? byAnchor.get(anchorKey(anchor.side, anchor.line)) : undefined;
            return (
              <Fragment key={index}>
                <tr id={anchor ? lineDomId(file.filename, anchor.side, anchor.line) : undefined} className={cn('pr-row', `pr-row-${row.kind}`, selected.has(index) && 'is-selected', here && 'has-items')}>
                  <td className="pr-num">{number(row, index, 'LEFT')}</td>
                  <td className="pr-num">{number(row, index, 'RIGHT')}</td>
                  <td className="pr-code">
                    {anchor && actions.canComment ? (
                      <button type="button" className="pr-plus" tabIndex={-1} aria-label={t('delivery.pull.files.commentLine', { line: anchor.line })} onClick={(event) => pick(row, index, event.shiftKey)}>
                        <Icon name="plus" size={12} />
                      </button>
                    ) : null}
                    <span className="pr-sign">{SIGN[row.kind]}</span>
                    {row.text}
                  </td>
                </tr>
                {here ? (
                  <tr className="pr-items-row">
                    <td colSpan={3}>
                      <LineItems items={here} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {cut ? (
        <button type="button" className="btn btn-sm btn-ghost pr-show-all" onClick={() => setAll(true)}>
          {t('delivery.pull.files.showAll')}
        </button>
      ) : null}
    </div>
  );
});

const FileSection = memo(function FileSection({
  file,
  items,
  open,
  live,
  hidden,
  viewed,
  current,
  onToggle,
  onViewed,
  observe,
}: {
  file: File;
  items: FileItems;
  open: boolean;
  live: boolean;
  hidden: boolean;
  viewed: ViewedState;
  current: boolean;
  onToggle: (path: string) => void;
  onViewed: (file: File, checked: boolean) => void;
  observe: (element: HTMLElement | null) => void;
}) {
  const t = useTranslator();
  const locale = useLocale();
  const reason = collapsedReason(file);
  const comments = items.threads.filter((thread) => !thread.resolved).length + items.outdated.filter((thread) => !thread.resolved).length + items.pending.length;
  return (
    <section id={fileDomId(file.filename)} data-pr-file={file.filename} ref={observe} hidden={hidden} className={cn('pr-file', open && 'is-open', viewed === 'yes' && 'is-viewed', current && 'is-current')}>
      <header className="pr-file-head">
        <button type="button" className="pr-file-toggle" onClick={() => onToggle(file.filename)} aria-expanded={open} aria-label={t('delivery.pr.file.toggle', { path: file.filename })}>
          <Icon name={open ? 'down' : 'chevron'} size={14} />
          <Chip tone={STATUS_TONE[file.status] ?? 'muted'}>{translateDynamic(locale, `delivery.pull.fileStatus.${file.status}`, undefined, file.status)}</Chip>
          <span className="pr-file-name mono small" title={file.previous ? `${file.previous} → ${file.filename}` : file.filename}>
            {file.previous ? <span className="faint">{file.previous} → </span> : null}
            {file.filename}
          </span>
        </button>
        <span className="pr-file-meta">
          {file.servers.map((server) => (
            <Chip key={server} tone="accent">
              <Icon name="server" size={11} />
              {server}
            </Chip>
          ))}
          {comments ? (
            <Chip tone="info" title={t('delivery.pr.file.comments', { count: comments })}>
              <Icon name="message" size={11} />
              {comments}
            </Chip>
          ) : null}
          {viewed === 'changed' ? <Chip tone="warn">{t('delivery.pr.file.changedSince')}</Chip> : null}
          <span className="xs mono pr-file-stat">
            <span className="ok-text">+{file.additions}</span> <span className="error-text">−{file.deletions}</span>
          </span>
          <label className="pr-viewed xs">
            <input type="checkbox" checked={viewed === 'yes'} onChange={(event) => onViewed(file, event.target.checked)} />
            {t('delivery.pr.file.viewed')}
          </label>
        </span>
      </header>
      {!open && reason ? (
        <div className="pr-file-note xs muted">
          {reason === 'generated' ? t('delivery.pr.file.generated') : t('delivery.pr.file.large', { count: file.additions + file.deletions })}
          <button type="button" className="link-btn xs" onClick={() => onToggle(file.filename)}>
            {t('delivery.pr.file.load')}
          </button>
        </div>
      ) : null}
      {live ? (
        <div className="pr-file-body" hidden={!open}>
          {items.outdated.length ? (
            <details className="pr-outdated">
              <summary className="xs muted">{t('delivery.pr.file.outdated', { count: items.outdated.length })}</summary>
              <LineItems items={{ ...NO_ITEMS, threads: items.outdated }} />
            </details>
          ) : null}
          {file.patch ? <DiffTable file={file} items={items} /> : <p className="xs muted pull-diff-empty">{t('delivery.pull.files.noPatch')}</p>}
        </div>
      ) : open ? (
        <div className="pr-file-placeholder" style={{ minHeight: Math.min(INITIAL_ROWS, (file.patch?.split('\n').length ?? 1) + 1) * 19 }} />
      ) : null}
    </section>
  );
});

function TreeNodes({ nodes, depth, shown, stats, current, closed, onFolder, onPick }: { nodes: readonly FileTreeNode[]; depth: number; shown: ReadonlySet<string>; stats: ReadonlyMap<string, { file: File; comments: number; viewed: ViewedState }>; current: string | null; closed: ReadonlySet<string>; onFolder: (path: string) => void; onPick: (path: string) => void }) {
  const visible = (node: FileTreeNode): boolean => (node.file !== null ? shown.has(node.file) : node.children.some(visible));
  return (
    <ul className="pr-tree-list">
      {nodes.filter(visible).map((node) => {
        if (node.file === null) {
          const isClosed = closed.has(node.path);
          return (
            <li key={`d:${node.path}`}>
              <button type="button" className="pr-tree-dir" style={{ paddingLeft: 6 + depth * 12 }} onClick={() => onFolder(node.path)} aria-expanded={!isClosed}>
                <Icon name={isClosed ? 'chevron' : 'down'} size={12} />
                <span className="pr-tree-name">{node.name}</span>
              </button>
              {isClosed ? null : <TreeNodes nodes={node.children} depth={depth + 1} shown={shown} stats={stats} current={current} closed={closed} onFolder={onFolder} onPick={onPick} />}
            </li>
          );
        }
        const stat = stats.get(node.file);
        if (!stat) return null;
        return (
          <li key={`f:${node.file}`}>
            <button type="button" className={cn('pr-tree-file', current === node.file && 'is-on', stat.viewed === 'yes' && 'is-viewed')} style={{ paddingLeft: 18 + depth * 12 }} onClick={() => onPick(node.file as string)} title={`${node.file} · +${stat.file.additions} −${stat.file.deletions}`}>
              <span className={cn('pr-tree-dot', `pr-st-${stat.file.status}`)} aria-hidden="true" />
              <span className="pr-tree-name">{node.name}</span>
              {stat.comments ? (
                <span className="pr-tree-count">
                  <Icon name="message" size={10} />
                  {stat.comments}
                </span>
              ) : null}
              {stat.viewed === 'yes' ? <Icon name="check" size={12} className="pr-tree-check" /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function FilesView({
  project,
  detail,
  canComment,
  review,
  setReview,
  problems,
  active,
  handle,
}: {
  project: { id: string };
  detail: PullDetail;
  canComment: boolean;
  review: PendingReview;
  setReview: (update: (current: PendingReview) => PendingReview) => void;
  problems: ProblemMarker[];
  active: boolean;
  handle?: Ref<FilesHandle>;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const repositoryId = detail.repository.id;
  const number = detail.pull.number;
  const headSha = detail.pull.headSha;
  const [viewedMap, markViewed] = useViewedFiles(repositoryId, number);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [live, setLive] = useState<ReadonlySet<string>>(() => new Set());
  const [composers, setComposers] = useState<Composing[]>([]);
  const [added, setAdded] = useState<PullThread[]>([]);
  const [replies, setReplies] = useState<Record<number, ThreadComment[]>>({});
  const [resolvedOverride, setResolvedOverride] = useState<Record<number, { from: boolean; to: boolean }>>({});
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [treeOpen, setTreeOpen] = useState(false);
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [current, setCurrent] = useState<string | null>(null);
  const [cursor, setCursor] = useState(-1);
  const lastPick = useRef<(Pick & { path: string }) | null>(null);
  const visible = useRef<Set<string>>(new Set());
  const observer = useRef<IntersectionObserver | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const openRef = useRef<(path: string) => boolean>(() => false);

  const files = detail.files;
  const byPath = useMemo(() => new Map(files.map((file) => [file.filename, file])), [files]);
  const tree = useMemo(() => fileTree(files.map((file) => file.filename)), [files]);
  const order = useMemo(() => treeOrder(tree), [tree]);

  const viewedOf = useCallback(
    (file: File): ViewedState => {
      const mark = viewedMap[file.filename];
      if (!mark) return 'no';
      return mark === patchHash(file) ? 'yes' : 'changed';
    },
    [viewedMap],
  );
  const isOpen = useCallback((file: File) => overrides[file.filename] ?? !(viewedOf(file) === 'yes' || collapsedReason(file) !== null), [overrides, viewedOf]);

  const threads = useMemo(() => {
    const known = new Set(detail.threads.flatMap((thread) => thread.comments.map((comment) => comment.id)));
    const all = [...detail.threads, ...added.filter((thread) => !known.has(thread.id))];
    return all.map((thread) => {
      const extra = (replies[thread.id] ?? []).filter((comment) => !known.has(comment.id) && !thread.comments.some((item) => item.id === comment.id));
      const change = resolvedOverride[thread.id];
      const resolved = change && change.from === thread.resolved ? change.to : thread.resolved;
      return extra.length || resolved !== thread.resolved ? { ...thread, comments: [...thread.comments, ...extra], resolved } : thread;
    });
  }, [detail.threads, added, replies, resolvedOverride]);

  const grouped = useMemo(() => {
    const out = new Map<string, FileItems>();
    const at = (path: string) => {
      let entry = out.get(path);
      if (!entry) {
        entry = { threads: [], outdated: [], pending: [], problems: [], composers: [] };
        out.set(path, entry);
      }
      return entry;
    };
    for (const thread of threads) (thread.line === null ? at(thread.path).outdated : at(thread.path).threads).push(thread);
    for (const comment of review.comments) at(comment.path).pending.push(comment);
    for (const problem of problems) at(problem.path).problems.push(problem);
    for (const composer of composers) at(composer.path).composers.push(composer);
    return out;
  }, [threads, review.comments, problems, composers]);

  const stats = useMemo(() => {
    const out = new Map<string, { file: File; comments: number; viewed: ViewedState }>();
    for (const file of files) {
      const items = grouped.get(file.filename) ?? NO_ITEMS;
      const comments = items.threads.filter((thread) => !thread.resolved).length + items.outdated.filter((thread) => !thread.resolved).length + items.pending.length;
      out.set(file.filename, { file, comments, viewed: viewedOf(file) });
    }
    return out;
  }, [files, grouped, viewedOf]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const out = new Set<string>();
    for (const file of files) {
      const stat = stats.get(file.filename);
      if (!stat) continue;
      if (filter === 'unviewed' && stat.viewed === 'yes') continue;
      if (filter === 'commented' && !stat.comments && !(grouped.get(file.filename)?.threads.length ?? 0)) continue;
      if (needle && !file.filename.toLowerCase().includes(needle)) continue;
      out.add(file.filename);
    }
    return out;
  }, [files, stats, filter, query, grouped]);

  const markers = useMemo(() => {
    const out: LineTarget[] = [];
    for (const path of order) {
      const items = grouped.get(path);
      if (!items) continue;
      const places = linePlaces(byPath.get(path)?.patch);
      const targets = new Map<string, LineTarget & { index: number }>();
      const add = (side: ReviewSide, line: number | null) => {
        if (line === null) return;
        targets.set(anchorKey(side, line), { path, side, line, index: places[side].get(line)?.index ?? Number.MAX_SAFE_INTEGER });
      };
      for (const thread of items.threads) if (!thread.resolved) add(thread.side, thread.line);
      for (const comment of items.pending) add(comment.side, comment.line);
      for (const problem of items.problems) add(problem.side, problem.line);
      out.push(...[...targets.values()].sort((a, b) => a.index - b.index).map(({ path: at, side, line }) => ({ path: at, side, line })));
    }
    return out;
  }, [order, grouped, byPath]);

  const viewedCount = useMemo(() => files.filter((file) => stats.get(file.filename)?.viewed === 'yes').length, [files, stats]);

  useEffect(() => {
    openRef.current = (path: string) => {
      const file = byPath.get(path);
      return file ? isOpen(file) : false;
    };
  }, [byPath, isOpen]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        const seen: string[] = [];
        for (const entry of entries) {
          const path = (entry.target as HTMLElement).dataset.prFile;
          if (!path) continue;
          if (entry.isIntersecting) {
            visible.current.add(path);
            if (openRef.current(path)) seen.push(path);
          } else visible.current.delete(path);
        }
        if (seen.length) setLive((cur) => (seen.every((path) => cur.has(path)) ? cur : new Set([...cur, ...seen])));
      },
      { rootMargin: '600px 0px' },
    );
    observer.current = io;
    container.current?.querySelectorAll<HTMLElement>('[data-pr-file]').forEach((element) => io.observe(element));
    return () => {
      io.disconnect();
      observer.current = null;
    };
  }, []);

  const observe = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    observer.current?.observe(element);
    return () => observer.current?.unobserve(element);
  }, []);

  const mount = useCallback((paths: readonly string[]) => setLive((cur) => (paths.every((path) => cur.has(path)) ? cur : new Set([...cur, ...paths]))), []);

  const onToggle = useCallback(
    (path: string) => {
      const file = byPath.get(path);
      if (!file) return;
      const next = !isOpen(file);
      setOverrides((cur) => ({ ...cur, [path]: next }));
      if (next) mount([path]);
    },
    [byPath, isOpen, mount],
  );

  const onViewed = useCallback(
    (file: File, checked: boolean) => {
      markViewed(file.filename, checked ? patchHash(file) : null);
      setOverrides((cur) => {
        if (!(file.filename in cur)) return cur;
        const next = { ...cur };
        delete next[file.filename];
        return next;
      });
      if (!checked && !collapsedReason(file)) mount([file.filename]);
      if (checked) {
        const element = document.getElementById(fileDomId(file.filename));
        if (element && element.getBoundingClientRect().top < stickyOffset()) element.scrollIntoView({ block: 'start' });
      }
    },
    [markViewed, mount],
  );

  const setAll = (open: boolean) => {
    setOverrides(Object.fromEntries(files.map((file) => [file.filename, open])));
    if (open) mount([...visible.current]);
  };

  const jump = useCallback(
    (target: LineTarget) => {
      if (!byPath.has(target.path)) return;
      setOverrides((cur) => ({ ...cur, [target.path]: true }));
      mount([target.path]);
      setCurrent(target.path);
      if (!shown.has(target.path)) {
        setFilter('all');
        setQuery('');
      }
      if (target.line > 0) revealWhenReady(lineDomId(target.path, target.side, target.line), fileDomId(target.path));
      else revealWhenReady(fileDomId(target.path), null, 'start');
    },
    [byPath, mount, shown],
  );

  useImperativeHandle(handle, () => ({ jump }), [jump]);

  const pickFile = useCallback(
    (path: string) => {
      setTreeOpen(false);
      setCurrent(path);
      if (!shown.has(path)) {
        setFilter('all');
        setQuery('');
      }
      const file = byPath.get(path);
      if (file && isOpen(file)) mount([path]);
      window.requestAnimationFrame(() => document.getElementById(fileDomId(path))?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    },
    [byPath, isOpen, mount, shown],
  );

  const currentIndex = useCallback((): number => {
    const sections = [...(container.current?.querySelectorAll<HTMLElement>('[data-pr-file]:not([hidden])') ?? [])];
    const top = stickyOffset();
    const index = sections.findIndex((section) => section.getBoundingClientRect().bottom > top + 8);
    return index < 0 ? sections.length - 1 : index;
  }, []);

  const moveFile = useCallback(
    (step: number) => {
      const sections = [...(container.current?.querySelectorAll<HTMLElement>('[data-pr-file]:not([hidden])') ?? [])];
      if (!sections.length) return;
      const at = currentIndex();
      const top = sections[at]?.getBoundingClientRect().top ?? 0;
      const index = step < 0 && top < stickyOffset() - 4 ? at : Math.max(0, Math.min(sections.length - 1, at + step));
      const path = sections[index].dataset.prFile ?? null;
      setCurrent(path);
      sections[index].scrollIntoView({ block: 'start', behavior: 'smooth' });
    },
    [currentIndex],
  );

  const moveMarker = useCallback(
    (step: number) => {
      if (!markers.length) return;
      const index = cursor < 0 ? (step > 0 ? 0 : markers.length - 1) : (cursor + step + markers.length) % markers.length;
      setCursor(index);
      jump(markers[index]);
    },
    [cursor, jump, markers],
  );

  const toggleViewedCurrent = useCallback(() => {
    const sections = [...(container.current?.querySelectorAll<HTMLElement>('[data-pr-file]:not([hidden])') ?? [])];
    const path = sections[currentIndex()]?.dataset.prFile;
    const file = path ? byPath.get(path) : undefined;
    if (file) onViewed(file, viewedOf(file) !== 'yes');
  }, [byPath, currentIndex, onViewed, viewedOf]);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      if (document.querySelector('.modal-backdrop')) return;
      if (event.key === 'j' || event.key === 'k') {
        event.preventDefault();
        moveFile(event.key === 'j' ? 1 : -1);
      } else if (event.key === 'n' || event.key === 'p') {
        event.preventDefault();
        moveMarker(event.key === 'n' ? 1 : -1);
      } else if (event.key === 'v') {
        event.preventDefault();
        toggleViewedCurrent();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, moveFile, moveMarker, toggleViewedCurrent]);

  const onLine = useCallback((path: string, pick: Pick, extend: boolean) => {
    const last = lastPick.current;
    const range = extend && last && last.path === path && last.hunk === pick.hunk && last.index !== pick.index ? (last.index < pick.index ? { start: last, end: pick } : { start: pick, end: last }) : null;
    const end = range ? range.end : pick;
    lastPick.current = { ...pick, path };
    const key = `${path}|${end.side}|${end.line}`;
    setComposers((cur) => {
      const existing = cur.find((composer) => composer.key === key);
      if (existing && !range) return cur;
      const kept = cur.filter((composer) => composer.key !== key && !(range && last && composer.editing === null && composer.startLine === null && composer.path === path && composer.side === last.side && composer.line === last.line));
      return [...kept, { key, path, side: end.side, line: end.line, startLine: range ? range.start.line : null, startSide: range ? range.start.side : null, editing: null, initial: '' }];
    });
    window.requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-composer="${CSS.escape(key)}"] textarea`)?.focus());
  }, []);

  const close = useCallback((key: string) => setComposers((cur) => cur.filter((composer) => composer.key !== key)), []);

  const onSingle = useCallback(
    async (composer: Composing, text: string): Promise<Failure | null> => {
      const result = await commentLineAction(project.id, {
        repositoryId,
        number,
        sha: headSha,
        comment: { path: composer.path, line: composer.line, side: composer.side, startLine: composer.startLine, startSide: composer.startSide, body: text },
      }).catch((): Failure => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) return result;
      setAdded((cur) => [...cur, result.thread]);
      close(composer.key);
      router.refresh();
      return null;
    },
    [close, headSha, number, project.id, repositoryId, router],
  );

  const onReview = useCallback(
    (composer: Composing, text: string) => {
      const id = newCommentId();
      setReview((cur) => ({ ...cur, sha: cur.sha ?? headSha, comments: [...cur.comments, { id, path: composer.path, line: composer.line, side: composer.side, startLine: composer.startLine, startSide: composer.startSide, body: text.trim(), source: null }] }));
      close(composer.key);
    },
    [close, headSha, setReview],
  );

  const onSave = useCallback(
    (composer: Composing, text: string) => {
      setReview((cur) => ({ ...cur, comments: cur.comments.map((comment) => (comment.id === composer.editing ? { ...comment, body: text.trim() } : comment)) }));
      close(composer.key);
    },
    [close, setReview],
  );

  const onEdit = useCallback((comment: PendingComment) => {
    const key = `edit:${comment.id}`;
    setComposers((cur) => (cur.some((composer) => composer.key === key) ? cur : [...cur, { key, path: comment.path, side: comment.side, line: comment.line, startLine: comment.startLine, startSide: comment.startSide, editing: comment.id, initial: comment.body }]));
  }, []);

  const onRemove = useCallback((comment: PendingComment) => setReview((cur) => ({ ...cur, comments: cur.comments.filter((item) => item.id !== comment.id) })), [setReview]);

  const onReply = useCallback(
    async (thread: PullThread, text: string): Promise<Failure | null> => {
      const result = await replyThreadAction(project.id, { repositoryId, number, commentId: thread.id, body: text }).catch((): Failure => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) return result;
      setReplies((cur) => ({ ...cur, [thread.id]: [...(cur[thread.id] ?? []), result.comment] }));
      router.refresh();
      return null;
    },
    [number, project.id, repositoryId, router],
  );

  const onResolve = useCallback(
    async (thread: PullThread, resolved: boolean): Promise<Failure | null> => {
      if (!thread.threadId) return { error: 'delivery.error.forbidden' };
      const result = await resolveThreadAction(project.id, { repositoryId, number, threadId: thread.threadId, resolved }).catch((): Failure => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) return result;
      setResolvedOverride((cur) => ({ ...cur, [thread.id]: { from: thread.resolved, to: result.resolved } }));
      return null;
    },
    [number, project.id, repositoryId],
  );

  const onProblem = useCallback(
    (problem: ProblemMarker) => {
      setReview((cur) =>
        cur.comments.some((comment) => comment.source === problem.key)
          ? cur
          : { ...cur, drafted: true, sha: cur.sha ?? headSha, comments: [...cur.comments, { id: newCommentId(), path: problem.path, line: problem.line, side: problem.side, startLine: null, startSide: null, body: problem.body, source: problem.key }] },
      );
    },
    [headSha, setReview],
  );

  const addedProblems = useMemo(() => new Set(review.comments.map((comment) => comment.source).filter((source): source is string => Boolean(source))), [review.comments]);

  const actions = useMemo<Actions>(
    () => ({ canComment, reviewing: review.comments.length > 0, added: addedProblems, onLine, onCancel: close, onSingle, onReview, onSave, onEdit, onRemove, onReply, onResolve, onProblem }),
    [canComment, review.comments.length, addedProblems, onLine, close, onSingle, onReview, onSave, onEdit, onRemove, onReply, onResolve, onProblem],
  );

  const additions = detail.files.reduce((sum, file) => sum + file.additions, 0);
  const deleted = detail.files.reduce((sum, file) => sum + file.deletions, 0);
  const allOpen = files.length > 0 && files.every((file) => isOpen(file));

  if (!files.length) return <p className="small muted">{t(detail.partial.includes('files') ? 'delivery.pull.files.unavailable' : 'delivery.pull.files.empty')}</p>;

  return (
    <ActionsContext.Provider value={actions}>
      <div className={cn('pr-files', treeOpen && 'is-tree-open')} ref={container}>
        <div className="pr-files-bar">
          <button type="button" className="btn btn-sm pr-tree-toggle" onClick={() => setTreeOpen((value) => !value)} aria-expanded={treeOpen}>
            <Icon name="sidebar" size={14} />
            {t('delivery.pr.tree.show')}
          </button>
          <Segmented<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('delivery.pr.filter.all') },
              { value: 'unviewed', label: t('delivery.pr.filter.unviewed') },
              { value: 'commented', label: t('delivery.pr.filter.commented') },
            ]}
          />
          <input type="search" className="input input-sm pr-files-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('delivery.pr.filter.placeholder')} aria-label={t('delivery.pr.filter.placeholder')} />
          <span className="pr-files-bar-end">
            <span className="xs muted">{t('delivery.pr.viewedCount', { viewed: viewedCount, total: files.length })}</span>
            <span className="xs mono">
              <span className="ok-text">+{format.number(additions)}</span> <span className="error-text">−{format.number(deleted)}</span>
            </span>
            {markers.length ? (
              <span className="pr-marker-nav">
                <button type="button" className="icon-btn" onClick={() => moveMarker(-1)} aria-label={t('delivery.pr.marker.prev')} title={t('delivery.pr.marker.prev')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                </button>
                <span className="xs mono">{t('delivery.pr.marker.position', { index: cursor < 0 ? '–' : cursor + 1, total: markers.length })}</span>
                <button type="button" className="icon-btn" onClick={() => moveMarker(1)} aria-label={t('delivery.pr.marker.next')} title={t('delivery.pr.marker.next')}>
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(90deg)' }} />
                </button>
              </span>
            ) : null}
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAll(!allOpen)}>
              {allOpen ? t('delivery.pull.files.collapse') : t('delivery.pull.files.expand')}
            </button>
            <HelpTip label={t('delivery.pr.keysLabel')}>{t('delivery.pr.keys')}</HelpTip>
          </span>
        </div>
        <div className="pr-files-grid">
          <nav className="pr-tree" aria-label={t('delivery.pr.tree.aria')}>
            {shown.size ? (
              <TreeNodes
                nodes={tree}
                depth={0}
                shown={shown}
                stats={stats}
                current={current}
                closed={closedFolders}
                onFolder={(path) =>
                  setClosedFolders((cur) => {
                    const next = new Set(cur);
                    if (next.has(path)) next.delete(path);
                    else next.add(path);
                    return next;
                  })
                }
                onPick={pickFile}
              />
            ) : (
              <p className="xs muted pr-tree-none">{t('delivery.pr.tree.none')}</p>
            )}
          </nav>
          <div className="pr-file-list">
            {canComment ? <p className="xs faint pr-files-hint">{t('delivery.pr.line.hint')}</p> : null}
            {!shown.size ? <p className="small muted">{t('delivery.pr.tree.none')}</p> : null}
            {order.map((path) => {
              const file = byPath.get(path);
              if (!file) return null;
              return (
                <FileSection
                  key={path}
                  file={file}
                  items={grouped.get(path) ?? NO_ITEMS}
                  open={isOpen(file)}
                  live={live.has(path)}
                  hidden={!shown.has(path)}
                  viewed={stats.get(path)?.viewed ?? 'no'}
                  current={current === path}
                  onToggle={onToggle}
                  onViewed={onViewed}
                  observe={observe}
                />
              );
            })}
            {files.length >= 300 ? <p className="xs faint">{t('delivery.pull.files.limit')}</p> : null}
          </div>
        </div>
      </div>
    </ActionsContext.Provider>
  );
}
