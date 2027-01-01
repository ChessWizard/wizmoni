'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import useSWR from 'swr';
import type { RunDiagnosisResult } from '@/core/delivery/diagnosis';
import { useAllowed } from '@/features/access/components/access-provider';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import type { RunDiagnosisView } from '@/services/delivery/diagnosis';
import { useFormat } from '@/shared/lib/format';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import type { Tone } from '@/shared/ui/primitives';
import { ButtonLink, Chip, Notice } from '@/shared/ui/primitives';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { diagnoseRunAction, runChatAction, runDiagnosesAction } from '../actions';
import { useErrorText } from './delivery-parts';
import { settled } from '@/features/assistant/deferred';

const CONFIDENCE_TONE: Record<RunDiagnosisResult['confidence'], Tone> = { low: 'warn', medium: 'info', high: 'ok' };

function DiagnosisBody({ diagnosis, analysisId, slug }: { diagnosis: RunDiagnosisResult; analysisId: string; slug: string }) {
  const t = useTranslator();
  return (
    <div className="stack" style={{ gap: 10 }}>
      <p className="small" style={{ margin: 0, fontWeight: 600 }}>
        <InlineMarkdown text={diagnosis.summary} />
      </p>
      <div className="row wrap" style={{ gap: 6 }}>
        <Chip tone="info">{t(`delivery.diagnosis.category.${diagnosis.category}` as MessageKey)}</Chip>
        <Chip tone={CONFIDENCE_TONE[diagnosis.confidence]}>{t(`delivery.diagnosis.confidence.${diagnosis.confidence}` as MessageKey)}</Chip>
        {diagnosis.rerunLikelyHelps ? <Chip tone="ok">{t('delivery.diagnosis.rerunHelps')}</Chip> : null}
      </div>
      <p className="small" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
        {diagnosis.cause}
      </p>
      {diagnosis.failedStep ? (
        <div className="xs muted">
          {t('delivery.diagnosis.failedAt')} <span className="mono">{`${diagnosis.failedStep.job} → ${diagnosis.failedStep.step}`}</span>
        </div>
      ) : null}
      {diagnosis.evidence.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <div className="xs muted">{t('delivery.diagnosis.evidence')}</div>
          <ul className="run-diagnosis-evidence">
            {diagnosis.evidence.map((item, index) => (
              <li key={index}>
                <span className="xs faint mono">{item.line === null ? item.job : `${item.job}:${item.line}`}</span>
                <code className="run-diagnosis-line">{item.text}</code>
                <span className="xs">{item.why}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {diagnosis.fixes.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <div className="xs muted">{t('delivery.diagnosis.fixes')}</div>
          <ol className="run-diagnosis-fixes">
            {diagnosis.fixes.map((fix, index) => (
              <li key={index}>
                <div className="row wrap" style={{ gap: 6 }}>
                  <Chip>{t(`delivery.diagnosis.kind.${fix.kind}` as MessageKey)}</Chip>
                  <strong className="small">{fix.title}</strong>
                </div>
                <div className="small" style={{ whiteSpace: 'pre-wrap' }}>
                  {fix.detail}
                </div>
                {fix.files.length ? <div className="xs mono faint">{fix.files.join(', ')}</div> : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {diagnosis.workflowPatch ? (
        <div className="run-diagnosis-patch">
          <div className="small">
            <strong>{t('delivery.diagnosis.patchTitle', { path: diagnosis.workflowPatch.path })}</strong>
          </div>
          <div className="small muted">{diagnosis.workflowPatch.explanation}</div>
          <div>
            <ButtonLink href={`/p/${slug}/delivery/workflow?from=${analysisId}`} icon="edit" small variant="primary">
              {t('delivery.diagnosis.patchOpen')}
            </ButtonLink>
          </div>
        </div>
      ) : null}
      {diagnosis.questions.length ? (
        <div className="stack" style={{ gap: 4 }}>
          <div className="xs muted">{t('delivery.diagnosis.questions')}</div>
          <ul className="delivery-help-list small">
            {diagnosis.questions.map((question, index) => (
              <li key={index}>{question}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

async function fetchDiagnoses(projectId: string, runId: string): Promise<RunDiagnosisView[]> {
  const result = await runDiagnosesAction(projectId, runId).catch(() => ({ error: 'delivery.error.upstream' }));
  if (Array.isArray(result)) return result;
  throw new Error(result.error);
}

export function RunDiagnosis({ project, runId }: { project: { id: string; slug: string }; runId: string }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const errorText = useErrorText();
  const choice = useModelChoice(project.id, 'runDiagnosis');
  const [pick, setPick] = useModelPick(choice);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [chatting, startChat] = useTransition();

  const { data, error: failed, mutate } = useSWR(['delivery-run-diagnoses', project.id, runId], () => fetchDiagnoses(project.id, runId), { revalidateOnFocus: false });
  const items = data ?? (failed ? [] : null);

  const current = items?.find((item) => item.id === picked) ?? items?.[0] ?? null;

  const diagnose = () => {
    setError(null);
    start(async () => {
      const result = await diagnoseRunAction(project.id, runId, pick).then((first) => settled(first)).catch(() => ({ error: 'delivery.diagnosis.error' }));
      if ('error' in result) setError(result.error);
      else {
        setPicked(null);
        await mutate();
      }
    });
  };

  const chat = () => {
    setError(null);
    startChat(async () => {
      const result = await runChatAction(project.id, runId).catch(() => ({ error: 'delivery.diagnosis.chatError' }));
      if ('error' in result) setError(result.error);
      else router.push(result.href);
    });
  };

  return (
    <section className="run-diagnosis">
      <div className="row spread wrap" style={{ gap: 8 }}>
        <div className="row" style={{ gap: 6 }}>
          <Icon name="assistant" size={15} />
          <strong className="small">{t('delivery.diagnosis.title')}</strong>
        </div>
        {allowed('delivery.runs.claude') ? (
          <div className="row wrap" style={{ gap: 8 }}>
            <ModelPicker choice={choice} value={pick} onChange={setPick} />
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={diagnose}>
              <Icon name={pending ? 'refresh' : 'assistant'} size={13} className={pending ? 'spin' : undefined} />
              {current ? t('delivery.diagnosis.rerun') : t('delivery.diagnosis.run')}
            </button>
            <button type="button" className="btn btn-sm" disabled={chatting} onClick={chat} title={t('delivery.diagnosis.chatHint')}>
              <Icon name={chatting ? 'refresh' : 'message'} size={13} className={chatting ? 'spin' : undefined} />
              {t('delivery.diagnosis.chat')}
            </button>
          </div>
        ) : null}
      </div>
      {pending ? <Notice>{t('delivery.diagnosis.running')}</Notice> : null}
      {error ? <Notice tone="crit">{errorText(error)}</Notice> : failed instanceof Error ? <Notice tone="warn">{errorText(failed.message)}</Notice> : null}
      {items && items.length > 1 ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="xs muted">{t('delivery.diagnosis.history')}</span>
          {items.map((item) => (
            <button key={item.id} type="button" className={`btn btn-sm${item.id === current?.id ? ' btn-primary' : ' btn-ghost'}`} onClick={() => setPicked(item.id)}>
              {t('delivery.ago', { time: format.ago(item.at) })}
              {item.status === 'FAILED' ? ` · ${t('delivery.diagnosis.failed')}` : item.status === 'RUNNING' ? ` · ${t('delivery.diagnosis.inProgress')}` : ''}
            </button>
          ))}
        </div>
      ) : null}
      {current && current.status === 'FAILED' ? <Notice tone="warn">{current.error ?? t('delivery.diagnosis.failed')}</Notice> : null}
      {current && current.status === 'RUNNING' && !pending ? <Notice>{t('delivery.diagnosis.inProgress')}</Notice> : null}
      {current?.diagnosis ? <DiagnosisBody diagnosis={current.diagnosis} analysisId={current.id} slug={project.slug} /> : null}
      {items && !items.length && !pending ? <p className="small muted" style={{ margin: 0 }}>{allowed('delivery.runs.claude') ? t('delivery.diagnosis.empty') : t('delivery.diagnosis.emptyView')}</p> : null}
      {current?.diagnosis ? (
        <div className="row wrap xs faint" style={{ gap: 6 }}>
          {t('delivery.diagnosis.meta', { model: current.model ?? '—', time: format.ago(current.at) })}
          <ExportMenu of="analysis" id={current.id} />
        </div>
      ) : null}
    </section>
  );
}
