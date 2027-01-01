'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import useSWR from 'swr';
import { assessmentSchema } from '@/core/claude/assessment';
import { analysisSchema, isOutputLanguage } from '@/core/claude/prompts';
import { shownText } from '@/core/claude/shown';
import { describeError } from '@/core/format/errors';
import type { MessageKey } from '@/shared/i18n/translate';
import { saidText } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Markdown } from '@/shared/ui/markdown';
import { Chip } from '@/shared/ui/primitives';
import type { AnalysisPick, ModelChoice } from '@/features/assistant/components/ask-claude';
import { ModelPicker } from '@/features/assistant/components/ask-claude';
import { AttachButton, AttachmentList, DropArea } from '@/features/claude-files/components/attach';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { FileCards } from '@/features/claude-files/components/file-cards';
import { filesPasted, useAttachments } from '@/features/claude-files/use-attachments';
import { ClaudeTextarea } from '@/shared/ui/claude-text';
import { LongText } from '@/shared/ui/long-text';
import type { DetailPayload } from '../claude-actions';
import { analysisDetailAction, followUpAction, retryAnalysisAction } from '../claude-actions';
import { AssessmentBody, FailureBox, ResultBody, RISK_TONE, SourceTag } from './claude-parts';

export function useAnalysisDetail(id: string | null) {
  return useSWR<DetailPayload | null>(id ? ['analysis-detail', id] : null, ([, key]: [string, string]) => analysisDetailAction(key), {
    refreshInterval: (latest) => (latest?.status === 'RUNNING' ? 2000 : 0),
    revalidateOnFocus: false,
  });
}

function Running({ data }: { data: DetailPayload }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="row wrap muted small">
        <span className="typing">
          <i />
          <i />
          <i />
        </span>
        {data.periodic ? t('assessment.running') : t('analysis.running')}
        {data.model ? <span className="faint xs">{data.model}</span> : null}
        <span className="faint xs">{t('analysisDetail.started', { ago: format.ago(data.createdAt) })}</span>
      </div>
      <div className="xs faint">{t('analysisDetail.runningHint')}</div>
    </div>
  );
}

function Meta({ data }: { data: DetailPayload }) {
  const t = useTranslator();
  const format = useFormat();
  const risk = data.actions && typeof data.actions === 'object' && 'risk' in data.actions ? (data.actions as { risk?: unknown }).risk : null;
  return (
    <div className="row analysis-meta" style={{ gap: 6, alignItems: 'flex-start' }}>
      <div className="row wrap grow" style={{ gap: 6 }}>
        {typeof risk === 'string' && risk in RISK_TONE && !data.periodic ? <Chip tone={RISK_TONE[risk as keyof typeof RISK_TONE]}>{t(`analysis.risk.${risk}` as MessageKey)}</Chip> : null}
        <Chip tone="muted">{t(`analyses.kind.${data.kind}` as MessageKey)}</Chip>
        <Chip tone={data.trigger === 'review' ? 'accent' : 'muted'}>{t(`analyses.trigger.${data.trigger}` as MessageKey)}</Chip>
        {data.reused ? (
          <Chip tone="accent" title={t('analysis.reusedHint')}>
            <Icon name="check" size={11} />
            {t('analysis.reused')}
          </Chip>
        ) : null}
        <span className="faint xs analysis-text">
          {data.reused ? t('analysis.fromModel', { model: data.model ?? '—' }) : [data.engine, data.model, data.effort].filter(Boolean).join(' · ')}
          {isOutputLanguage(data.language) ? ` · ${t(`analysis.languageName.${data.language}` as MessageKey)}` : ''}
          {' · '}
          {format.dateTime(data.finishedAt ?? data.createdAt)}
          {data.by ? ` · ${data.by}` : ''}
        </span>
      </div>
      {data.status === 'SUCCEEDED' ? <ExportMenu of="analysis" id={data.id} /> : null}
    </div>
  );
}

function Body({ data }: { data: DetailPayload }) {
  const t = useTranslator();
  const result = analysisSchema.safeParse(data.actions);
  if (result.success) return <ResultBody result={result.data} />;
  const assessment = assessmentSchema.safeParse(data.actions);
  if (assessment.success) return <AssessmentBody assessment={assessment.data} />;
  return (
    <div className="stack analysis-body">
      {data.summary && !data.text ? <div className="analysis-summary"><Markdown text={data.summary} /></div> : null}
      {data.text ? <Markdown text={shownText(data)} /> : null}
      {data.actions !== null && data.actions !== undefined ? (
        <details className="raw-details">
          <summary className="xs">{t('analysisDetail.rawAnswer')}</summary>
          <pre className="raw-pre">{JSON.stringify(data.actions, null, 2)}</pre>
        </details>
      ) : null}
      {!data.text && !data.summary && (data.actions === null || data.actions === undefined) ? <div className="muted small">{t('analysisDetail.noAnswer')}</div> : null}
    </div>
  );
}

function Sources({ data }: { data: DetailPayload }) {
  const measuredAt = data.measuredAt ? Date.parse(data.measuredAt) : NaN;
  if (data.status !== 'SUCCEEDED' || data.reused) return null;
  const computed = data.kind === 'capacity' || data.kind === 'system' || data.kind === 'forecast' || data.periodic !== null;
  return (
    <div className="source-legend">
      {data.window ? <SourceTag kind="measured" window={data.window} /> : Number.isFinite(measuredAt) ? <SourceTag kind="measured" at={measuredAt} /> : null}
      {computed ? <SourceTag kind="computed" at={Number.isFinite(measuredAt) ? measuredAt : data.createdAt} /> : null}
      <SourceTag kind="claude" at={data.finishedAt ?? data.createdAt} />
    </div>
  );
}

export function AnalysisDetailView({
  id,
  onFinished,
  onRetried,
  hideMeta,
}: {
  id: string;
  onFinished?: (status: 'SUCCEEDED' | 'FAILED') => void;
  onRetried?: (id: string) => void;
  hideMeta?: boolean;
}) {
  const t = useTranslator();
  const { data, error } = useAnalysisDetail(id);
  const status = data?.status ?? null;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!status) return;
    const previous = seen.current;
    seen.current = status;
    if (previous === 'RUNNING' && status !== 'RUNNING') onFinished?.(status);
  }, [status, onFinished]);
  if (error) return <div className="error-text small">{describeError(error)}</div>;
  if (data === undefined)
    return (
      <div className="row muted small">
        <span className="typing">
          <i />
          <i />
          <i />
        </span>
        {t('analysisDetail.loading')}
      </div>
    );
  if (data === null) return <div className="muted small">{t('analysisDetail.missing')}</div>;
  return (
    <div className="stack analysis-detail">
      {hideMeta ? null : <Meta data={data} />}
      {data.question || data.files.length ? (
        <div className="followup-question">
          <span className="eyebrow">{t('analysisDetail.question')}</span>
          {data.question ? <LongText className="small analysis-text" text={data.question} /> : null}
          <FileCards files={data.files} />
        </div>
      ) : null}
      {data.status === 'RUNNING' ? <Running data={data} /> : null}
      {data.status === 'FAILED' ? (
        <FailureBox
          error={data.error}
          retry={data.canOperate && (data.retry === 'here' || data.retry === 'periodic') ? () => retryAnalysisAction(data.id) : null}
          source={data.retry === 'source' ? data.source : null}
          onRetried={onRetried}
        />
      ) : null}
      {data.status === 'SUCCEEDED' ? <Body data={data} /> : null}
      <Sources data={data} />
    </div>
  );
}

export function ThreadLinks({ data, base }: { data: DetailPayload; base: string }) {
  const t = useTranslator();
  const format = useFormat();
  if (!data.rootId && !data.followUps.length) return null;
  return (
    <div className="stack thread-links" style={{ gap: 6 }}>
      <span className="eyebrow">{data.rootId ? t('analysisDetail.partOf') : t('analysisDetail.followUps')}</span>
      {data.rootId ? (
        <Link className="small" href={`${base}&a=${data.rootId}`} scroll={false}>
          {t('analysisDetail.openRoot')}
        </Link>
      ) : null}
      {data.followUps.map((item) => (
        <Link key={item.id} href={`${base}&a=${item.id}`} scroll={false} className={`thread-link${item.id === data.id ? ' is-on' : ''}`}>
          <span className="analysis-text small">{item.question}</span>
          <span className="faint xs">
            {t(`analyses.status.${item.status}` as MessageKey)} · {format.ago(item.createdAt)}
          </span>
        </Link>
      ))}
    </div>
  );
}

export function FollowUpComposer({ parentId, projectId, choice, pick, onPick, onStarted, disabled }: { parentId: string; projectId: string; choice: ModelChoice; pick: AnalysisPick; onPick: (next: AnalysisPick) => void; onStarted: (id: string) => void; disabled?: boolean }) {
  const t = useTranslator();
  const [question, setQuestion] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const attachments = useAttachments('analysis', projectId);
  const ready = !pending && !disabled && !attachments.busy && Boolean(question.trim() || attachments.ids.length);
  const send = () =>
    start(async () => {
      setProblem(null);
      try {
        const result = await followUpAction(parentId, question, pick, attachments.ids);
        if ('error' in result) setProblem(saidText(t, result.error));
        else {
          setQuestion('');
          attachments.clear();
          onStarted(result.id);
        }
      } catch (failed) {
        setProblem(describeError(failed));
      }
    });
  return (
    <DropArea attachments={attachments}>
      <form
        className="followup-form stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) send();
        }}
      >
        <label className="label" htmlFor={`followup-${parentId}`}>
          {t('claudeAsk.followUp')}
        </label>
        <ClaudeTextarea
          id={`followup-${parentId}`}
          className="input followup-input"
          rows={2}
          value={question}
          placeholder={t('claudeAsk.followUpPlaceholder')}
          onChange={(event) => setQuestion(event.target.value)}
          onPaste={(event) => filesPasted(event, attachments)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && ready) {
              event.preventDefault();
              send();
            }
          }}
        />
        <AttachmentList attachments={attachments} />
        <div className="row wrap" style={{ gap: 8 }}>
          <AttachButton attachments={attachments} disabled={pending} />
          <ModelPicker choice={choice} value={pick} onChange={onPick} />
          <button type="submit" className="btn btn-sm btn-primary" disabled={!ready}>
            {pending ? <Icon name="refresh" size={13} className="spin" /> : <Icon name="send" size={13} />}
            {t('claudeAsk.send')}
          </button>
        </div>
        {disabled ? <div className="xs faint">{t('claudeAsk.waitHint')}</div> : null}
        {problem ? <div className="error-text xs">{problem}</div> : null}
      </form>
    </DropArea>
  );
}
