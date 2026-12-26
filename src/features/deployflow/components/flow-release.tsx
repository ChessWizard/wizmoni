'use client';

import { useEffect, useState, useTransition } from 'react';
import type { ReleaseReview, StepChanges } from '@/core/deployflow/changes';
import type { FlowDefinition } from '@/core/deployflow/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { settled } from '@/features/assistant/deferred';
import { releaseChangesAction, reviewReleaseAction } from '../actions';
import { useIssueText } from './flow-parts';

const VERDICT_TONE: Record<ReleaseReview['verdict'], Tone> = { safe: 'ok', caution: 'warn', risky: 'crit' };
const LEVEL_TONE: Record<ReleaseReview['risks'][number]['level'], Tone> = { high: 'crit', medium: 'warn', low: 'info' };

function short(revision: string | null): string {
  if (!revision) return '—';
  return /^[0-9a-f]{12,}$/i.test(revision) ? revision.slice(0, 8) : revision;
}

export function ReleaseChanges({ projectId, flowId, definition, selection, onReview }: { projectId: string; flowId: string | null; definition: FlowDefinition; selection: string[]; onReview?: (review: ReleaseReview | null) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const issueText = useIssueText();
  const key = selection.join(',');
  const [loaded, setLoaded] = useState<{ key: string; steps: StepChanges[] } | null>(null);
  const [failed, setFailed] = useState<{ key: string; error: string } | null>(null);
  const [review, setReview] = useState<{ key: string; review: ReleaseReview; model: string } | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [reviewing, startReview] = useTransition();
  const choice = useModelChoice(projectId, 'deployFlows');
  const [pick, setPick] = useModelPick(choice);

  useEffect(() => {
    let live = true;
    void releaseChangesAction(projectId, { flowId, definition: flowId ? undefined : definition, selection: key ? key.split(',') : [] })
      .then((result) => {
        if (!live) return;
        if ('ok' in result) setLoaded({ key, steps: result.steps });
        else setFailed({ key, error: result.error });
      })
      .catch(() => live && setFailed({ key, error: 'deployflow.changes.error' }));
    return () => {
      live = false;
    };
  }, [projectId, flowId, definition, key]);

  const current = review?.key === key ? review : null;
  useEffect(() => {
    onReview?.(current?.review ?? null);
  }, [current, onReview]);

  const steps = loaded?.key === key ? loaded.steps : null;
  const error = failed?.key === key ? failed.error : null;
  const changed = steps?.filter((step) => step.state === 'changes') ?? [];

  const runReview = () =>
    startReview(async () => {
      setReviewError(null);
      const result = await reviewReleaseAction(projectId, { flowId, definition: flowId ? undefined : definition, selection }, pick)
        .then((first) => settled(first))
        .catch(() => ({ error: 'deployflow.review.error.failed' }));
      if ('error' in result) setReviewError(result.error);
      else setReview({ key, review: result.review, model: result.model });
    });

  return (
    <div className="stack-xs">
      <span className="label">{t('deployflow.changes.title')}</span>
      {error ? <p className="small error-text">{issueText({ key: error })}</p> : !steps ? <p className="small muted">{t('deployflow.changes.loading')}</p> : !steps.length ? <p className="small muted">{t('deployflow.changes.noDeploys')}</p> : null}
      {steps?.length ? (
        <div className="flow-changes">
          {steps.map((step) => (
            <div key={step.stepId} className="flow-change">
              <button type="button" className="flow-change-head" onClick={() => setOpen(open === step.stepId ? null : step.stepId)} aria-expanded={open === step.stepId}>
                <Icon name={open === step.stepId ? 'down' : 'chevron'} size={12} />
                <strong className="small">{step.resource}</strong>
                <span className="xs faint mono">
                  {step.repository} · {short(step.from)} → {short(step.to)}
                </span>
                <span className="grow" />
                {step.state === 'changes' ? (
                  <span className="xs">{t('deployflow.changes.counts', { commits: step.totalCommits, files: step.totalFiles })}</span>
                ) : (
                  <Chip tone={step.state === 'error' ? 'crit' : 'muted'}>{t(`deployflow.changes.state.${step.state}`)}</Chip>
                )}
                {step.signals.map((item) => (
                  <Chip key={item.signal} tone={item.signal === 'migration' || item.signal === 'contract' ? 'warn' : 'info'}>
                    {t(`deployflow.changes.signal.${item.signal}`)}
                  </Chip>
                ))}
              </button>
              {open === step.stepId ? (
                <div className="flow-change-body">
                  {step.error ? <span className="xs error-text">{issueText({ key: step.error })}</span> : null}
                  {step.commits.map((commit) => (
                    <div key={commit.sha} className="xs">
                      <span className="mono faint">{commit.sha.slice(0, 8)}</span> {commit.title}
                      {commit.author ? <span className="faint"> · {commit.author}</span> : null}
                    </div>
                  ))}
                  {step.totalCommits > step.commits.length ? <span className="xs faint">{t('deployflow.changes.moreCommits', { count: step.totalCommits - step.commits.length })}</span> : null}
                  {step.signals.map((item) => (
                    <div key={item.signal} className="xs">
                      <strong>{t(`deployflow.changes.signal.${item.signal}`)}:</strong> <span className="mono">{item.files.join(', ')}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="flow-claude">
        <div className="row spread">
          <strong className="row small">
            <Icon name="assistant" size={14} /> {t('deployflow.review.title')}
          </strong>
          <ModelPicker choice={choice} value={pick} onChange={setPick} />
        </div>
        <span className="hint">{t('deployflow.review.hint')}</span>
        <div className="row">
          <button type="button" className="btn btn-sm" disabled={reviewing || !changed.length || !allowed('delivery.deployFlows.claude')} onClick={runReview}>
            {reviewing ? t('deployflow.review.working') : current ? t('deployflow.review.again') : t('deployflow.review.run')}
          </button>
          {current ? <Chip tone={VERDICT_TONE[current.review.verdict]}>{t(`deployflow.review.verdict.${current.review.verdict}`)}</Chip> : null}
        </div>
        {reviewError ? <span className="small error-text">{issueText({ key: reviewError })}</span> : null}
        {current ? (
          <div className="stack-xs">
            <p className="small">
              <InlineMarkdown text={current.review.summary} />
            </p>
            {current.review.risks.length ? (
              <ul className="flow-issues">
                {current.review.risks.map((risk, index) => (
                  <li key={`${risk.title}-${index}`}>
                    <Chip tone={LEVEL_TONE[risk.level]}>{t(`deployflow.review.level.${risk.level}`)}</Chip>
                    <span>
                      <strong>{risk.title}</strong>
                      {risk.steps.length ? <span className="xs faint"> · {risk.steps.map((id) => definition.steps.find((item) => item.id === id)?.name ?? id).join(', ')}</span> : null}
                      <br />
                      <span className="small">{risk.detail}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {current.review.orderAdvice ? (
              <p className="small">
                <strong>{t('deployflow.review.order')}</strong> {current.review.orderAdvice}
              </p>
            ) : null}
            {current.review.checks.length ? (
              <div className="small">
                <strong>{t('deployflow.review.checks')}</strong>
                <ul>
                  {current.review.checks.map((check) => (
                    <li key={check}>{check}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <span className="xs faint">{t('deployflow.review.model', { model: current.model })}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
