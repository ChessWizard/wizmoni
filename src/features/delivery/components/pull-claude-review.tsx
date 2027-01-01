'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import type { CodeReviewCheck, CodeReviewProblem, CodeReviewResult } from '@/core/delivery/review';
import { checkComment, problemComment, reviewBodyOf } from '@/core/delivery/review';
import { useAllowed } from '@/features/access/components/access-provider';
import type { CodeReviewView } from '@/services/delivery/review';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown, Markdown } from '@/shared/ui/markdown';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import { SkeletonLines } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { reviewCodeAction } from '../review-actions';
import type { PendingReview } from '../review-store';
import { newCommentId } from '../review-store';
import { shortSha, useErrorText } from './delivery-parts';
import type { LineTarget, ProblemMarker } from './pull-files';
import { settled } from '@/features/assistant/deferred';

export function problemKey(reviewId: string, index: number): string {
  return `${reviewId}:p${index}`;
}

function checkKey(reviewId: string, index: number): string {
  return `${reviewId}:c${index}`;
}

export function problemMarkers(view: CodeReviewView | null): ProblemMarker[] {
  if (!view?.review || view.stale) return [];
  return view.review.problems.flatMap((problem, index) =>
    problem.onDiff && problem.line !== null ? [{ key: problemKey(view.id, index), path: problem.path, side: problem.side, line: problem.line, title: problem.title, kind: problem.kind, body: problemComment(problem, view.language) }] : [],
  );
}

function useElapsed(startedAt: number | null): string {
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const seconds = startedAt !== null && now ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function Running({ elapsed }: { elapsed: string }) {
  const t = useTranslator();
  return (
    <div className="impact-running" role="status" aria-live="polite">
      <div className="impact-running-head">
        <Icon name="refresh" size={15} className="spin" />
        <b className="small">{t('delivery.pr.code.runningTitle')}</b>
        <span className="xs muted mono">{elapsed}</span>
      </div>
      <span className="xs muted">{t('delivery.pr.code.running')}</span>
      <SkeletonLines lines={3} />
    </div>
  );
}

function Where({ path, line, side, onJump }: { path: string | null; line: number | null; side: 'LEFT' | 'RIGHT'; onJump: (target: LineTarget) => void }) {
  const t = useTranslator();
  if (!path) return null;
  if (line === null) return <span className="mono xs muted">{path}</span>;
  return (
    <button type="button" className="link-btn mono xs" title={t('delivery.pr.jump')} onClick={() => onJump({ path, side, line })}>
      {path}:{line}
    </button>
  );
}

function AddButton({ added, onAdd }: { added: boolean; onAdd: () => void }) {
  const t = useTranslator();
  if (added)
    return (
      <span className="xs ok-text row" style={{ gap: 4 }}>
        <Icon name="check" size={12} />
        {t('delivery.pr.problem.added')}
      </span>
    );
  return (
    <button type="button" className="btn btn-sm" onClick={onAdd}>
      <Icon name="plus" size={13} />
      {t('delivery.pr.problem.add')}
    </button>
  );
}

function ProblemItem({ problem, added, canDraft, onAdd, onJump }: { problem: CodeReviewProblem; added: boolean; canDraft: boolean; onAdd: () => void; onJump: (target: LineTarget) => void }) {
  const t = useTranslator();
  return (
    <article className="pr-code-item is-problem">
      <header className="pr-code-item-head">
        <Chip tone="crit">{t(`delivery.pr.problem.kind.${problem.kind}` as MessageKey)}</Chip>
        <b className="small">{problem.title}</b>
        <Where path={problem.path} line={problem.line} side={problem.side} onJump={onJump} />
      </header>
      {problem.evidence ? (
        <div className="pull-markdown small">
          <Markdown text={problem.evidence} />
        </div>
      ) : null}
      {problem.fix ? (
        <div className="pr-code-fix small">
          <b>{t('delivery.pr.code.fix')}</b>
          <div className="pull-markdown">
            <Markdown text={problem.fix} />
          </div>
        </div>
      ) : null}
      {canDraft ? <div className="pr-code-item-foot">{problem.onDiff ? <AddButton added={added} onAdd={onAdd} /> : <span className="xs faint">{t('delivery.pr.code.notOnDiff')}</span>}</div> : null}
    </article>
  );
}

function CheckItem({ check, added, canDraft, onAdd, onJump }: { check: CodeReviewCheck; added: boolean; canDraft: boolean; onAdd: () => void; onJump: (target: LineTarget) => void }) {
  return (
    <li className="pr-code-check">
      <div className="pr-code-item-head">
        <Icon name="eye" size={13} />
        <b className="small">{check.title}</b>
        <Where path={check.path} line={check.line} side={check.side} onJump={onJump} />
      </div>
      {check.detail ? (
        <div className="xs muted">
          <InlineMarkdown text={check.detail} />
        </div>
      ) : null}
      {canDraft && check.onDiff ? (
        <div className="pr-code-item-foot">
          <AddButton added={added} onAdd={onAdd} />
        </div>
      ) : null}
    </li>
  );
}

function ReviewBody({
  view,
  headSha,
  canDraft,
  review,
  setReview,
  onJump,
  onFinish,
}: {
  view: CodeReviewView;
  headSha: string;
  canDraft: boolean;
  review: PendingReview;
  setReview: (update: (current: PendingReview) => PendingReview) => void;
  onJump: (target: LineTarget) => void;
  onFinish: () => void;
}) {
  const t = useTranslator();
  const format = useFormat();
  const [used, setUsed] = useState(false);
  const result = view.review as CodeReviewResult;
  const added = new Set(review.comments.map((comment) => comment.source).filter(Boolean));

  const addComment = (key: string, target: { path: string; line: number; side: 'LEFT' | 'RIGHT' }, body: string) =>
    setReview((current) =>
      current.comments.some((comment) => comment.source === key)
        ? current
        : { ...current, drafted: true, sha: current.sha ?? headSha, comments: [...current.comments, { id: newCommentId(), path: target.path, line: target.line, side: target.side, startLine: null, startSide: null, body, source: key }] },
    );

  const addAll = () =>
    result.problems.forEach((problem, index) => {
      if (problem.onDiff && problem.line !== null) addComment(problemKey(view.id, index), { path: problem.path, line: problem.line, side: problem.side }, problemComment(problem, view.language));
    });

  const applySummary = () => {
    setReview((current) => ({ ...current, body: reviewBodyOf(result, view.language), drafted: true }));
    setUsed(true);
  };

  const onDiffProblems = result.problems.filter((problem) => problem.onDiff && problem.line !== null).length;

  return (
    <div className="pr-code">
      {view.stale ? <Notice tone="warn">{t('delivery.pr.code.stale', { sha: shortSha(view.headSha), head: shortSha(headSha) })}</Notice> : null}
      {view.tries > 1 ? (
        <Notice>
          {t('delivery.pull.impact.retried', { count: view.tries, effort: view.effort ? t(`settings.effort.${view.effort}` as MessageKey) : '—' })}
          {view.shortened ? ` ${t('delivery.pull.impact.shortened')}` : ''}
        </Notice>
      ) : null}
      <div className="pr-code-verdict">
        {result.problems.length ? (
          <Chip tone="crit">
            <Icon name="alert" size={12} />
            {t('delivery.pr.code.problems', { count: result.problems.length })}
          </Chip>
        ) : (
          <Chip tone="ok">
            <Icon name="check" size={12} />
            {t('delivery.pr.code.noProblems')}
          </Chip>
        )}
        {result.checks.length ? <Chip tone="warn">{t('delivery.pr.code.checks', { count: result.checks.length })}</Chip> : null}
        <ExportMenu of="analysis" id={view.id} />
      </div>
      {result.summary ? (
        <div className="pull-markdown pr-code-summary">
          <Markdown text={result.summary} />
        </div>
      ) : null}
      {result.problems.length ? (
        <section className="pr-code-section">
          <h4 className="impact-h">
            {t('delivery.pr.code.problems', { count: result.problems.length })}
            <HelpTip label={t('delivery.help.aria')}>{t('delivery.pr.code.problemsHelp')}</HelpTip>
          </h4>
          {result.problems.map((problem, index) => (
            <ProblemItem
              key={problemKey(view.id, index)}
              problem={problem}
              canDraft={canDraft}
              added={added.has(problemKey(view.id, index))}
              onAdd={() => problem.line !== null && addComment(problemKey(view.id, index), { path: problem.path, line: problem.line, side: problem.side }, problemComment(problem, view.language))}
              onJump={onJump}
            />
          ))}
        </section>
      ) : null}
      {result.checks.length ? (
        <section className="pr-code-section">
          <h4 className="impact-h">
            {t('delivery.pr.code.checks', { count: result.checks.length })}
            <HelpTip label={t('delivery.help.aria')}>{t('delivery.pr.code.checksHelp')}</HelpTip>
          </h4>
          <ul className="pr-code-checks">
            {result.checks.map((check, index) => (
              <CheckItem
                key={checkKey(view.id, index)}
                check={check}
                canDraft={canDraft}
                added={added.has(checkKey(view.id, index))}
                onAdd={() => check.path && check.line !== null && addComment(checkKey(view.id, index), { path: check.path, line: check.line, side: check.side }, checkComment(check))}
                onJump={onJump}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {result.areas.length ? (
        <section className="pr-code-section">
          <h4 className="impact-h">{t('delivery.pr.code.changes')}</h4>
          <div className="pr-code-areas">
            {result.areas.map((area, index) => (
              <article key={`${area.name}-${index}`} className="pr-code-area">
                <b className="small">{area.name}</b>
                <span className="small">
                  <InlineMarkdown text={area.change} />
                </span>
                {area.purpose ? (
                  <span className="xs muted">
                    <b>{t('delivery.pr.code.why')}:</b> <InlineMarkdown text={area.purpose} />
                  </span>
                ) : null}
                {area.files.length ? (
                  <span className="pr-code-files">
                    {area.files.slice(0, 8).map((file) => (
                      <button key={file} type="button" className="link-btn mono xs" onClick={() => onJump({ path: file, side: 'RIGHT', line: 0 })}>
                        {file}
                      </button>
                    ))}
                    {area.files.length > 8 ? <span className="xs faint">+{area.files.length - 8}</span> : null}
                  </span>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ) : null}
      {canDraft ? (
        <div className="pr-code-actions">
          <button type="button" className="btn btn-sm" onClick={applySummary}>
            <Icon name="edit" size={13} />
            {t('delivery.pr.code.useSummary')}
          </button>
          {onDiffProblems > 1 ? (
            <button type="button" className="btn btn-sm" onClick={addAll}>
              <Icon name="plus" size={13} />
              {t('delivery.pr.code.addAll')}
            </button>
          ) : null}
          {used || review.comments.some((comment) => comment.source?.startsWith(`${view.id}:`)) ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={onFinish}>
              <Icon name="send" size={13} />
              {t('delivery.pr.bar.finish')}
            </button>
          ) : null}
        </div>
      ) : null}
      {used ? <Notice tone="ok">{t('delivery.pr.code.used')}</Notice> : null}
      <span className="xs faint impact-meta">
        {t('delivery.pull.impact.meta', { time: format.dateTime(view.at), by: view.by ?? '—', model: view.model ?? '—', sha: shortSha(view.headSha) || '—' })}
        {view.effort ? ` · ${t(`settings.effort.${view.effort}` as MessageKey)}` : ''}
      </span>
      {view.seen ? <span className="xs faint">{t('delivery.pr.code.seen', { diffs: view.seen.diffs, head: view.seen.headFiles, base: view.seen.baseFiles, refs: view.seen.references, omitted: view.seen.omitted })}</span> : null}
    </div>
  );
}

export function CodeReviewPanel({
  project,
  repositoryId,
  number,
  headSha,
  reviews,
  canDraft,
  review,
  setReview,
  onJump,
  onFinish,
}: {
  project: { id: string };
  repositoryId: string;
  number: number;
  headSha: string;
  reviews: CodeReviewView[];
  canDraft: boolean;
  review: PendingReview;
  setReview: (update: (current: PendingReview) => PendingReview) => void;
  onJump: (target: LineTarget) => void;
  onFinish: () => void;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const choice = useModelChoice(project.id, 'pullImpact');
  const [pick, setPick] = useModelPick(choice);
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const elapsed = useElapsed(pending ? startedAt : null);
  const current = reviews.find((item) => item.id === picked) ?? reviews[0] ?? null;
  const running = current?.status === 'RUNNING';

  useEffect(() => {
    if (!running || pending) return;
    const timer = window.setInterval(() => router.refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [running, pending, router]);

  const run = () => {
    setError(null);
    setStartedAt(Date.now());
    start(async () => {
      const result = await reviewCodeAction(project.id, repositoryId, number, pick).then((first) => settled(first)).catch(() => ({ error: 'delivery.pull.error.analysis' }));
      if ('error' in result) setError(result.error);
      else {
        setPicked(null);
        router.refresh();
      }
    });
  };

  const status = (item: CodeReviewView) => {
    if (item.review) return item.review.problems.length ? t('delivery.pr.code.problems', { count: item.review.problems.length }) : t('delivery.pr.code.clean');
    if (item.status === 'RUNNING') return t('delivery.pull.impact.runningShort');
    if (item.status === 'FAILED') return t('delivery.pull.impact.failed');
    return '';
  };

  return (
    <Panel
      title={
        <span className="row" style={{ gap: 6 }}>
          {t('delivery.pr.code.title')}
          <HelpTip label={t('delivery.help.aria')}>{t('delivery.pr.code.help')}</HelpTip>
        </span>
      }
      icon="assistant"
      className="pr-code-panel"
      actions={
        allowed('delivery.pulls.claude') ? (
          <div className="impact-actions">
            <ModelPicker choice={choice} value={pick} onChange={setPick} />
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={run}>
              <Icon name={pending ? 'refresh' : 'assistant'} size={14} className={pending ? 'spin' : undefined} />
              {current ? t('delivery.pr.code.rerun') : t('delivery.pr.code.run')}
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="stack" style={{ gap: 14 }}>
        {pending ? <Running elapsed={elapsed} /> : null}
        {error ? (
          <Notice tone="crit">
            {errorText(error)} {t('delivery.pull.impact.failedHint')}
          </Notice>
        ) : null}
        {reviews.length > 1 ? (
          <label className="impact-history">
            <span className="xs muted">{t('delivery.pr.code.history')}</span>
            <SelectBox className="select select-sm" value={current?.id ?? ''} onChange={(event) => setPicked(event.target.value)}>
              {reviews.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {[index === 0 ? t('delivery.pull.impact.latest') : null, t('delivery.ago', { time: format.ago(item.at) }), status(item)].filter(Boolean).join(' · ')}
                </option>
              ))}
            </SelectBox>
          </label>
        ) : null}
        {!current ? (
          pending ? null : <p className="small muted">{t(allowed('delivery.pulls.claude') ? 'delivery.pr.code.empty' : 'delivery.pr.code.emptyViewer')}</p>
        ) : running ? (
          pending ? null : <Running elapsed="—" />
        ) : current.review ? (
          <ReviewBody view={current} headSha={headSha} canDraft={canDraft} review={review} setReview={setReview} onJump={onJump} onFinish={onFinish} />
        ) : (
          <Notice tone="crit">
            {t('delivery.pr.code.failed', { error: current.error ?? '—' })} {allowed('delivery.pulls.claude') ? t('delivery.pull.impact.failedHint') : ''}
          </Notice>
        )}
      </div>
    </Panel>
  );
}
