'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { InlineComment, ReviewEvent } from '@/core/delivery/pulls';
import { REVIEW_EVENTS, diffLines } from '@/core/delivery/pulls';
import type { PullDetail } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { FieldLabel, HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { commentPullAction, reviewPullAction } from '../actions';
import { useErrorText } from './delivery-parts';

export interface ReviewDraft {
  event: ReviewEvent;
  body: string;
  comments: InlineComment[];
  drafted: boolean;
}

export const EMPTY_DRAFT: ReviewDraft = { event: 'COMMENT', body: '', comments: [], drafted: false };

function failure(result: { error: string; detail?: string }, errorText: (error: string) => string): string {
  return result.detail ? `${errorText(result.error)} — ${result.detail}` : errorText(result.error);
}

export function ReviewForm({
  project,
  detail,
  draft,
  setDraft,
}: {
  project: { id: string };
  detail: PullDetail;
  draft: ReviewDraft;
  setDraft: (update: (draft: ReviewDraft) => ReviewDraft) => void;
}) {
  const t = useTranslator();
  const router = useRouter();
  const errorText = useErrorText();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const lines = useMemo(() => new Map(detail.files.map((file) => [file.filename, diffLines(file.patch)])), [detail.files]);
  const needsBody = draft.event !== 'APPROVE';
  const filled = draft.comments.filter((comment) => comment.body.trim());
  const outside = filled.filter((comment) => !lines.get(comment.path)?.has(comment.line));
  const canSend = !pending && (!needsBody || draft.body.trim().length > 0);

  const update = (index: number, patch: Partial<InlineComment>) => setDraft((current) => ({ ...current, comments: current.comments.map((comment, at) => (at === index ? { ...comment, ...patch } : comment)) }));
  const remove = (index: number) => setDraft((current) => ({ ...current, comments: current.comments.filter((_, at) => at !== index) }));
  const add = () => setDraft((current) => ({ ...current, comments: [...current.comments, { path: detail.files[0]?.filename ?? '', line: 1, body: '' }] }));

  const send = () => {
    setError(null);
    setDone(null);
    start(async () => {
      const result = await reviewPullAction(project.id, {
        repositoryId: detail.repository.id,
        number: detail.pull.number,
        event: draft.event,
        body: draft.body,
        comments: filled.map((comment) => ({ path: comment.path, line: Number(comment.line), body: comment.body })),
        sha: detail.pull.headSha,
        drafted: draft.drafted,
      }).catch(() => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) {
        setError(failure(result, errorText));
        return;
      }
      setDraft(() => EMPTY_DRAFT);
      setDone(result.dropped ? t('delivery.pull.review.sentDropped', { count: result.comments, dropped: result.dropped }) : t('delivery.pull.review.sent', { count: result.comments }));
      router.refresh();
    });
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pull.review.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.review.help')}</HelpTip>
        </span>
      }
      icon="message"
      className="pull-review"
    >
      <div id="pull-review" className="stack" style={{ gap: 12 }}>
        {draft.drafted ? <Notice>{t('delivery.pull.review.fromClaude')}</Notice> : null}
        <div className="row wrap" style={{ gap: 10 }}>
          <Segmented value={draft.event} options={REVIEW_EVENTS.map((value) => ({ value, label: t(`delivery.pull.event.${value}` as MessageKey) }))} onChange={(value) => setDraft((current) => ({ ...current, event: value }))} />
          <span className="xs muted">{t(`delivery.pull.event.${draft.event}.hint` as MessageKey)}</span>
        </div>
        <div className="field">
          <FieldLabel htmlFor="pull-review-body" help={t('delivery.pull.review.bodyHelp')} helpLabel={t('delivery.help.aria')}>
            {needsBody ? t('delivery.pull.review.body') : t('delivery.pull.review.bodyOptional')}
          </FieldLabel>
          <textarea id="pull-review-body" className="input" rows={6} value={draft.body} maxLength={20000} onChange={(event) => setDraft((current) => ({ ...current, body: event.target.value }))} placeholder={t('delivery.pull.review.placeholder')} />
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 8, justifyContent: 'space-between' }}>
            <span className="row small" style={{ gap: 6 }}>
              <b>{t('delivery.pull.review.inline', { count: draft.comments.length })}</b>
              <HelpTip label={t('delivery.help.aria')}>{t('delivery.pull.review.inlineHelp')}</HelpTip>
            </span>
            <button type="button" className="btn btn-sm" onClick={add} disabled={!detail.files.length || draft.comments.length >= 50}>
              <Icon name="plus" size={14} />
              {t('delivery.pull.review.addInline')}
            </button>
          </div>
          {draft.comments.map((comment, index) => {
            const off = comment.body.trim() && !lines.get(comment.path)?.has(Number(comment.line));
            return (
              <div key={index} className={`pull-inline${off ? ' is-off' : ''}`}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <select className="select select-sm pull-inline-path" value={comment.path} onChange={(event) => update(index, { path: event.target.value })} aria-label={t('delivery.pull.review.file')}>
                    {detail.files.map((file) => (
                      <option key={file.filename} value={file.filename}>
                        {file.filename}
                      </option>
                    ))}
                  </select>
                  <input className="input input-sm pull-inline-line" type="number" min={1} value={comment.line} onChange={(event) => update(index, { line: Math.max(1, Number(event.target.value) || 1) })} aria-label={t('delivery.pull.review.line')} />
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => remove(index)} aria-label={t('common.remove')} title={t('common.remove')}>
                    <Icon name="trash" size={14} />
                  </button>
                </div>
                <textarea className="input" rows={2} value={comment.body} maxLength={5000} onChange={(event) => update(index, { body: event.target.value })} placeholder={t('delivery.pull.review.inlinePlaceholder')} />
                {off ? <span className="xs warn-text">{t('delivery.pull.review.offDiff')}</span> : null}
              </div>
            );
          })}
        </div>
        {outside.length ? <Notice tone="warn">{t('delivery.pull.review.outside', { count: outside.length })}</Notice> : null}
        {error ? <Notice tone="crit">{error}</Notice> : null}
        {done ? <Notice tone="ok">{done}</Notice> : null}
        <div className="row wrap" style={{ gap: 10, justifyContent: 'space-between' }}>
          <span className="xs muted">{detail.repository.actor ? t('delivery.pull.review.as', { login: detail.repository.actor }) : t('delivery.pull.review.asToken')}</span>
          <span className="row" style={{ gap: 8 }}>
            {draft.body || draft.comments.length ? (
              <button type="button" className="btn btn-ghost" disabled={pending} onClick={() => setDraft(() => EMPTY_DRAFT)}>
                {t('delivery.pull.review.clear')}
              </button>
            ) : null}
            <button type="button" className={`btn${draft.event === 'REQUEST_CHANGES' ? ' btn-danger' : ' btn-primary'}`} disabled={!canSend} onClick={send}>
              <Icon name={pending ? 'refresh' : 'send'} size={14} className={pending ? 'spin' : undefined} />
              {t(`delivery.pull.review.send.${draft.event}` as MessageKey)}
            </button>
          </span>
        </div>
      </div>
    </Panel>
  );
}

const REVIEW_TONE: Record<string, Tone> = { APPROVED: 'ok', CHANGES_REQUESTED: 'warn', COMMENTED: 'info', DISMISSED: 'muted' };

export function Conversation({ project, detail, canComment }: { project: { id: string }; detail: PullDetail; canComment: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const [body, setBody] = useState('');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const entries = [
    ...detail.reviews.map((review) => ({ id: `r${review.id}`, author: review.author, at: review.at, body: review.body, url: review.url, state: review.state as string | null, place: null as string | null })),
    ...detail.comments.map((comment) => ({ id: comment.id, author: comment.author, at: comment.at, body: comment.body, url: comment.url, state: null as string | null, place: comment.path ? `${comment.path}${comment.line ? `:${comment.line}` : ''}` : null })),
  ].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

  const send = () => {
    setError(null);
    start(async () => {
      const result = await commentPullAction(project.id, { repositoryId: detail.repository.id, number: detail.pull.number, body }).catch(() => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) setError(failure(result, errorText));
      else {
        setBody('');
        router.refresh();
      }
    });
  };

  return (
    <Panel title={t('delivery.pull.conversation.title', { count: entries.length })} icon="message">
      <div className="stack" style={{ gap: 12 }}>
        {detail.pull.body ? (
          <article className="pull-entry is-description">
            <header className="row wrap xs muted" style={{ gap: 6 }}>
              <b>{detail.pull.author ?? '—'}</b>
              <span>{t('delivery.pull.conversation.opened')}</span>
              {detail.pull.createdAt ? <span title={format.dateTime(detail.pull.createdAt)}>{t('delivery.ago', { time: format.ago(detail.pull.createdAt) })}</span> : null}
            </header>
            <div className="pull-markdown small">
              <Markdown text={detail.pull.body} />
            </div>
          </article>
        ) : null}
        {entries.map((entry) => (
          <article key={entry.id} className="pull-entry">
            <header className="row wrap xs muted" style={{ gap: 6 }}>
              <b>{entry.author ?? '—'}</b>
              {entry.state ? <Chip tone={REVIEW_TONE[entry.state] ?? 'muted'}>{t(`delivery.pull.reviewState.${entry.state}` as MessageKey)}</Chip> : null}
              {entry.place ? <span className="mono">{entry.place}</span> : null}
              {entry.at ? <span title={format.dateTime(entry.at)}>{t('delivery.ago', { time: format.ago(entry.at) })}</span> : null}
              {entry.url ? (
                <a href={entry.url} target="_blank" rel="noreferrer" className="faint" aria-label={t('delivery.pull.openOnGitHub')}>
                  <Icon name="external" size={12} />
                </a>
              ) : null}
            </header>
            {entry.body ? (
              <div className="pull-markdown small">
                <Markdown text={entry.body} />
              </div>
            ) : null}
          </article>
        ))}
        {!entries.length && !detail.pull.body ? <p className="small muted">{t('delivery.pull.conversation.empty')}</p> : null}
        {canComment ? (
          <div className="stack pull-comment" style={{ gap: 8 }}>
            <textarea className="input" rows={3} value={body} maxLength={20000} onChange={(event) => setBody(event.target.value)} placeholder={t('delivery.pull.conversation.placeholder')} aria-label={t('delivery.pull.conversation.placeholder')} />
            {error ? <Notice tone="crit">{error}</Notice> : null}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-primary" disabled={pending || !body.trim()} onClick={send}>
                <Icon name={pending ? 'refresh' : 'send'} size={14} className={pending ? 'spin' : undefined} />
                {t('delivery.pull.conversation.send')}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}
