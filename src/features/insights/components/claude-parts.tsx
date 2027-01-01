'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { Assessment } from '@/core/claude/assessment';
import { expectedDay } from '@/core/claude/assessment';
import type { FailureKind } from '@/core/claude/failures';
import { readFailure } from '@/core/claude/failures';
import type { AnalysisResult } from '@/core/claude/prompts';
import { describeError } from '@/core/format/errors';
import type { MessageKey } from '@/shared/i18n/translate';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { saidText } from '@/shared/i18n/translate';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown, Markdown } from '@/shared/ui/markdown';
import { Chip } from '@/shared/ui/primitives';

export const RISK_TONE = { low: 'ok', medium: 'info', high: 'warn', critical: 'crit' } as const;
export const URGENCY_TONE = { now: 'crit', soon: 'warn', later: 'info' } as const;
const CONFIDENCE_TONE = { high: 'ok', medium: 'info', low: 'warn' } as const;
const ESTIMATE_TONE = { agrees: 'ok', sooner: 'crit', later: 'info', unlikely: 'muted', none: 'muted' } as const;

export function useCalendarDay() {
  const locale = useNumberLocale();
  return (at: number) => new Date(at).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' });
}

export type SourceKind = 'measured' | 'computed' | 'claude';

const SOURCE_ICON = { measured: 'activity', computed: 'layers', claude: 'assistant' } as const;

export function SourceTag({ kind, at, window }: { kind: SourceKind; at?: number | null; window?: { from: number; to: number } | null }) {
  const t = useTranslator();
  const format = useFormat();
  const when = window ? t('source.window', { from: format.dateTime(window.from), to: format.dateTime(window.to) }) : at ? format.dateTime(at) : null;
  return (
    <span className={`source-tag is-${kind}`} title={t(`source.${kind}Hint` as MessageKey)}>
      <Icon name={SOURCE_ICON[kind]} size={12} />
      <b>{t(`source.${kind}` as MessageKey)}</b>
      {when ? <span className="source-when">{when}</span> : null}
    </span>
  );
}

export function SourceLegend({ measured, computed, claude }: { measured?: { at?: number | null; window?: { from: number; to: number } | null } | null; computed?: number | null; claude?: number | null }) {
  const t = useTranslator();
  return (
    <div className="source-legend" aria-label={t('source.legend')}>
      <span className="eyebrow">{t('source.legend')}</span>
      {measured ? <SourceTag kind="measured" at={measured.at} window={measured.window} /> : null}
      {computed !== undefined ? <SourceTag kind="computed" at={computed} /> : null}
      {claude !== undefined ? <SourceTag kind="claude" at={claude} /> : null}
    </div>
  );
}

const FAILURE_HINT: Partial<Record<FailureKind, MessageKey>> = {
  format: 'analysisDetail.failure.formatHint',
  key: 'analysisDetail.failure.keyHint',
  noKey: 'analysisDetail.failure.noKeyHint',
  access: 'analysisDetail.failure.accessHint',
  model: 'analysisDetail.failure.modelHint',
  rate: 'analysisDetail.failure.rateHint',
  overloaded: 'analysisDetail.failure.overloadedHint',
  context: 'analysisDetail.failure.contextHint',
  budget: 'analysisDetail.failure.budgetHint',
  interrupted: 'analysisDetail.failure.interruptedHint',
  machine: 'analysisDetail.failure.machineHint',
  cli: 'analysisDetail.failure.cliHint',
};

export function FailureBox({ error, retry, source, onRetried }: { error: string | null; retry: (() => Promise<{ id: string } | { error: string }>) | null; source?: string | null; onRetried?: (id: string) => void }) {
  const t = useTranslator();
  const failure = readFailure(error);
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const hint = FAILURE_HINT[failure.kind];
  return (
    <div className="notice crit failure-box">
      <div className="row wrap" style={{ gap: 8 }}>
        <Icon name="alert" size={16} />
        <b className="small">{t(`analysisDetail.failure.${failure.kind}` as MessageKey)}</b>
        {failure.status ? <Chip tone="crit">{failure.status}</Chip> : null}
        {failure.type ? <Chip>{failure.type}</Chip> : null}
      </div>
      <p className="failure-message">{failure.message ? saidText(t, failure.message) : t('analysisDetail.failure.empty')}</p>
      {hint ? <div className="small muted">{t(hint)}</div> : null}
      {failure.detailed || failure.requestId ? (
        <details className="raw-details">
          <summary className="xs">{t('analysisDetail.raw')}</summary>
          {failure.requestId ? <div className="xs mono">{t('analysisDetail.request', { id: failure.requestId })}</div> : null}
          <pre className="raw-pre">{failure.raw}</pre>
        </details>
      ) : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {retry ? (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                setProblem(null);
                try {
                  const result = await retry();
                  if ('error' in result) setProblem(saidText(t, result.error));
                  else onRetried?.(result.id);
                } catch (failed) {
                  setProblem(describeError(failed));
                }
              })
            }
          >
            {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="refresh" size={13} />}
            {t('analysisDetail.retry')}
          </button>
        ) : null}
        {source ? (
          <Link className="btn btn-sm" href={source}>
            <Icon name="external" size={13} />
            {t('analysisDetail.openSource')}
          </Link>
        ) : null}
        {problem ? <span className="error-text xs">{problem}</span> : null}
      </div>
    </div>
  );
}

export function ResultBody({ result }: { result: AnalysisResult }) {
  const t = useTranslator();
  return (
    <div className="stack analysis-body">
      <div className="analysis-summary">
        <Markdown text={result.summary} />
      </div>
      {result.causes.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('analysis.causes')}</span>
          <ul className="analysis-list">
            {result.causes.map((cause, index) => (
              <li key={index} className="small">
                <InlineMarkdown text={cause} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {result.actions.length ? <span className="eyebrow">{t('analysis.actions')}</span> : null}
      {result.actions.map((action, index) => (
        <div key={index} className="action-card">
          <div className="row spread wrap">
            <b className="analysis-title">
              {index + 1}. <InlineMarkdown text={action.title} />
            </b>
            <div className="row wrap" style={{ gap: 6 }}>
              <Chip tone={URGENCY_TONE[action.urgency]}>{t(`analysis.urgency.${action.urgency}` as MessageKey)}</Chip>
              <Chip>{t(`analysis.kind.${action.kind}` as MessageKey)}</Chip>
              {action.automatable ? <Chip tone="accent">{t('analysis.automatable')}</Chip> : null}
            </div>
          </div>
          <div className="small muted analysis-text">
            <InlineMarkdown text={action.detail} />
          </div>
        </div>
      ))}
      {result.watch.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('analysis.watch')}</span>
          <div className="row wrap">
            {result.watch.map((item, index) => (
              <Chip key={index} tone="info">
                {item}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AssessmentItems({ assessment, refLabel }: { assessment: Assessment; refLabel?: (ref: string) => string | null }) {
  const t = useTranslator();
  const day = useCalendarDay();
  if (!assessment.items.length) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="eyebrow">{t('assessment.items')}</span>
      {assessment.items.map((item, index) => {
        const at = expectedDay(item);
        const label = item.ref ? (refLabel?.(item.ref) ?? item.ref) : null;
        return (
          <div key={index} className="action-card assess-item">
            <div className="row spread wrap">
              <b className="analysis-title">{item.title}</b>
              <div className="row wrap" style={{ gap: 6 }}>
                <Chip tone={RISK_TONE[item.risk]}>{t(`analysis.risk.${item.risk}` as MessageKey)}</Chip>
                <Chip tone={at ? 'accent' : 'muted'}>{at ? t('assessment.expected', { date: day(at) }) : t('assessment.noDate')}</Chip>
              </div>
            </div>
            {label ? <div className="xs faint mono analysis-text">{label}</div> : null}
            <div className="small muted analysis-text">{item.detail}</div>
            <div className="row wrap" style={{ gap: 6 }}>
              <Chip tone={ESTIMATE_TONE[item.estimate]}>{t(`assessment.estimate.${item.estimate}` as MessageKey)}</Chip>
              <Chip tone={CONFIDENCE_TONE[item.confidence]}>{t(`assessment.confidence.${item.confidence}` as MessageKey)}</Chip>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function AssessmentBody({ assessment, refLabel, compact }: { assessment: Assessment; refLabel?: (ref: string) => string | null; compact?: boolean }) {
  const t = useTranslator();
  return (
    <div className="stack analysis-body">
      <div className="row wrap" style={{ gap: 6 }}>
        <Chip tone={RISK_TONE[assessment.risk]}>{t(`analysis.risk.${assessment.risk}` as MessageKey)}</Chip>
        <Chip tone={CONFIDENCE_TONE[assessment.confidence]}>{t(`assessment.confidence.${assessment.confidence}` as MessageKey)}</Chip>
      </div>
      <div className="analysis-summary">
        <Markdown text={assessment.summary} />
      </div>
      <AssessmentItems assessment={assessment} refLabel={refLabel} />
      {assessment.assumptions.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('assessment.assumptions')}</span>
          <ul className="analysis-list">
            {assessment.assumptions.map((item, index) => (
              <li key={index} className="small">
                {item}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {!compact && assessment.actions.length ? <span className="eyebrow">{t('analysis.actions')}</span> : null}
      {!compact
        ? assessment.actions.map((action, index) => (
            <div key={index} className="action-card">
              <div className="row spread wrap">
                <b className="analysis-title">
                  {index + 1}. <InlineMarkdown text={action.title} />
                </b>
                <Chip tone={URGENCY_TONE[action.urgency]}>{t(`analysis.urgency.${action.urgency}` as MessageKey)}</Chip>
              </div>
              <div className="small muted analysis-text">
            <InlineMarkdown text={action.detail} />
          </div>
            </div>
          ))
        : null}
      {!compact && assessment.watch.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">{t('analysis.watch')}</span>
          <div className="row wrap">
            {assessment.watch.map((item, index) => (
              <Chip key={index} tone="info">
                {item}
              </Chip>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
