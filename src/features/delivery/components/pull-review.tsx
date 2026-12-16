'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { ReviewEvent } from '@/core/delivery/pulls';
import { REVIEW_EVENTS } from '@/core/delivery/pulls';
import type { PullDetail } from '@/services/delivery/pulls';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import { Markdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { commentPullAction } from '../actions';
import { submitReviewAction } from '../review-actions';
import type { PendingReview } from '../review-store';
import { EMPTY_REVIEW } from '../review-store';
import { useErrorText } from './delivery-parts';
import type { LineTarget } from './pull-files';
import { WritePreview } from './pull-files';

function failure(result: { error: string; detail?: string }, errorText: (error: string) => string): string {
  return result.detail ? `${errorText(result.error)} — ${result.detail}` : errorText(result.error);
}

export function ReviewBar({ review, onFinish }: { review: PendingReview; onFinish: () => void }) {
  const t = useTranslator();
  return (
    <div className="pr-review-bar" role="region" aria-label={t('delivery.pr.submit.title')}>
      <span className="pr-review-bar-text small">
        <Icon name="message" size={14} />
        {review.comments.length ? t('delivery.pr.bar.pending', { count: review.comments.length }) : t('delivery.pr.bar.summaryOnly')}
        {review.drafted ? (
          <Chip tone="accent">
            <Icon name="assistant" size={11} />
            {t('delivery.pr.claudeDraft')}
          </Chip>
        ) : null}
      </span>
      <button type="button" className="btn btn-sm btn-primary" onClick={onFinish}>
        <Icon name="send" size={13} />
        {t('delivery.pr.bar.finish')}
      </button>
    </div>
  );
}

export function ReviewDialog({
  project,
  detail,
  review,
  setReview,
  open,
  onClose,
  onJump,
  onSent,
}: {
  project: { id: string };
  detail: PullDetail;
  review: PendingReview;
  setReview: (update: (current: PendingReview) => PendingReview) => void;
  open: boolean;
  onClose: () => void;
  onJump: (target: LineTarget) => void;
  onSent: (message: string) => void;
}) {
  const t = useTranslator();
  const router = useRouter();
  const errorText = useErrorText();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const needsBody = review.event === 'REQUEST_CHANGES' || (review.event === 'COMMENT' && !review.comments.length);
  const canSend = !pending && (!needsBody || review.body.trim().length > 0);
  const moved = review.comments.length > 0 && review.sha !== null && review.sha !== detail.pull.headSha;

  const send = () => {
    setError(null);
    start(async () => {
      const result = await submitReviewAction(project.id, {
        repositoryId: detail.repository.id,
        number: detail.pull.number,
        event: review.event,
        body: review.body,
        comments: review.comments.map((comment) => ({ path: comment.path, line: comment.line, side: comment.side, startLine: comment.startLine, startSide: comment.startSide, body: comment.body })),
        sha: detail.pull.headSha,
        drafted: review.drafted,
      }).catch(() => ({ error: 'delivery.error.upstream' }));
      if ('error' in result) {
        setError(failure(result, errorText));
        return;
      }
      setReview(() => EMPTY_REVIEW);
      onSent(result.dropped ? t('delivery.pull.review.sentDropped', { count: result.comments, dropped: result.dropped }) : t('delivery.pull.review.sent', { count: result.comments }));
      router.refresh();
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      className="pr-submit"
      title={t('delivery.pr.submit.title')}
      footer={
        <div className="pr-submit-foot">
          {review.comments.length || review.body.trim() ? (
            <ConfirmButton
              label={t('delivery.pr.submit.discard')}
              title={t('delivery.pr.submit.discardTitle')}
              body={t('delivery.pr.submit.discardBody', { count: review.comments.length })}
              confirmLabel={t('delivery.pr.submit.discard')}
              variant="ghost"
              small
              icon="trash"
              onConfirm={() => {
                setReview(() => EMPTY_REVIEW);
                onClose();
              }}
            />
          ) : (
            <span />
          )}
          <span className="row" style={{ gap: 8 }}>
            <button type="button" className="btn btn-ghost" disabled={pending} onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className={cn('btn', review.event === 'REQUEST_CHANGES' ? 'btn-danger' : 'btn-primary')} disabled={!canSend} onClick={send}>
              <Icon name={pending ? 'refresh' : 'send'} size={14} className={pending ? 'spin' : undefined} />
              {t(`delivery.pull.review.send.${review.event}` as MessageKey)}
            </button>
          </span>
        </div>
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        {review.drafted ? <Notice>{t('delivery.pull.review.fromClaude')}</Notice> : null}
        {moved ? <Notice tone="warn">{t('delivery.pr.submit.moved')}</Notice> : null}
        <div className="pr-events" role="radiogroup" aria-label={t('delivery.pull.review.title')}>
          {REVIEW_EVENTS.map((event: ReviewEvent) => (
            <label key={event} className={cn('pr-event', review.event === event && 'is-on', event === 'REQUEST_CHANGES' && 'is-danger')}>
              <input type="radio" name="pr-review-event" value={event} checked={review.event === event} onChange={() => setReview((current) => ({ ...current, event }))} />
              <span className="stack" style={{ gap: 2 }}>
                <b className="small">{t(`delivery.pull.event.${event}` as MessageKey)}</b>
                <span className="xs muted">{t(`delivery.pull.event.${event}.hint` as MessageKey)}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="field">
          <label className="small" htmlFor="pr-review-summary">
            <b>{needsBody ? t('delivery.pr.submit.summary') : t('delivery.pr.submit.summaryOptional')}</b>
          </label>
          <WritePreview id="pr-review-summary" value={review.body} onChange={(body) => setReview((current) => ({ ...current, body }))} rows={6} placeholder={t('delivery.pull.review.placeholder')} label={t('delivery.pr.submit.summary')} />
        </div>
        <div className="stack" style={{ gap: 8 }}>
          <b className="small">{t('delivery.pr.submit.comments', { count: review.comments.length })}</b>
          {review.comments.length ? (
            <ul className="pr-submit-list">
              {review.comments.map((comment) => (
                <li key={comment.id}>
                  <button
                    type="button"
                    className="link-btn mono xs pr-submit-where"
                    onClick={() => {
                      onClose();
                      onJump({ path: comment.path, side: comment.side, line: comment.line });
                    }}
                    title={t('delivery.pr.jump')}
                  >
                    {comment.path}:{comment.startLine && comment.startLine !== comment.line ? `${comment.startLine}–` : ''}
                    {comment.line}
                  </button>
                  {comment.source ? (
                    <Chip tone="accent">
                      <Icon name="assistant" size={11} />
                      {t('delivery.pr.claudeDraft')}
                    </Chip>
                  ) : null}
                  <span className="xs muted pr-submit-excerpt">{comment.body.replace(/\s+/g, ' ').slice(0, 160)}</span>
                  <button type="button" className="icon-btn" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => setReview((current) => ({ ...current, comments: current.comments.filter((item) => item.id !== comment.id) }))}>
                    <Icon name="trash" size={13} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="xs muted">{t('delivery.pr.submit.none')}</p>
          )}
        </div>
        {error ? <Notice tone="crit">{error}</Notice> : null}
        <span className="xs muted">
          {detail.repository.actor ? t('delivery.pull.review.as', { login: detail.repository.actor }) : t('delivery.pull.review.asToken')} {t('delivery.pr.submit.kept')}
        </span>
      </div>
    </Modal>
  );
}

const REVIEW_TONE: Record<string, Tone> = { APPROVED: 'ok', CHANGES_REQUESTED: 'warn', COMMENTED: 'info', DISMISSED: 'muted' };

export function Conversation({ project, detail, canComment, onJump }: { project: { id: string }; detail: PullDetail; canComment: boolean; onJump?: (target: LineTarget) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const [body, setBody] = useState('');
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const threadOf = new Map<string, PullDetail['threads'][number]>(detail.threads.flatMap((thread) => thread.comments.map((comment) => [`i${comment.id}`, thread] as const)));
  const targetOf = (entry: { id: string; path: string; line: number | null }): LineTarget => {
    const thread = threadOf.get(entry.id);
    if (thread) return { path: thread.path, side: thread.side, line: thread.line ?? 0 };
    return { path: entry.path, side: 'RIGHT', line: entry.line ?? 0 };
  };
  const entries = [
    ...detail.reviews.map((review) => ({ id: `r${review.id}`, author: review.author, at: review.at, body: review.body, url: review.url, state: review.state as string | null, path: null as string | null, line: null as number | null })),
    ...detail.comments.map((comment) => ({ id: comment.id, author: comment.author, at: comment.at, body: comment.body, url: comment.url, state: null as string | null, path: comment.path, line: comment.line })),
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
              {entry.path ? (
                onJump ? (
                  <button type="button" className="link-btn mono xs" title={t('delivery.pr.jump')} onClick={() => onJump(targetOf({ id: entry.id, path: entry.path as string, line: entry.line }))}>
                    {`${entry.path}${entry.line ? `:${entry.line}` : ''}`}
                  </button>
                ) : (
                  <span className="mono">{`${entry.path}${entry.line ? `:${entry.line}` : ''}`}</span>
                )
              ) : null}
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
