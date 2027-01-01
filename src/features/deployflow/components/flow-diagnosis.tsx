'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { FlowDefinition } from '@/core/deployflow/model';
import { useAllowed } from '@/features/access/components/access-provider';
import type { FlowDiagnosisView } from '@/services/deployflow/diagnosis';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Panel } from '@/shared/ui/primitives';
import { ModelPicker, useModelChoice, useModelPick } from '@/features/assistant/components/ask-claude';
import { settled } from '@/features/assistant/deferred';
import { ExportMenu } from '@/features/claude-files/components/export-menu';
import { diagnoseFlowRunAction } from '../actions';
import { useIssueText } from './flow-parts';
import { InlineMarkdown } from '@/shared/ui/markdown';

const RETRY_TONE: Record<'now' | 'afterFix' | 'no', Tone> = { now: 'ok', afterFix: 'warn', no: 'crit' };

export function FlowDiagnosisPanel({ projectId, runId, definition, diagnoses, onSelect }: { projectId: string; runId: string; definition: FlowDefinition; diagnoses: FlowDiagnosisView[]; onSelect: (stepId: string) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const format = useFormat();
  const issueText = useIssueText();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const choice = useModelChoice(projectId, 'deployFlows');
  const [pick, setPick] = useModelPick(choice);
  const latest = diagnoses[0] ?? null;
  const result = latest?.diagnosis ?? null;
  const stepName = (id: string | null) => (id ? (definition.steps.find((step) => step.id === id)?.name ?? id) : null);

  const run = () =>
    start(async () => {
      setError(null);
      const outcome = await diagnoseFlowRunAction(projectId, runId, pick)
        .then((first) => settled(first))
        .catch(() => ({ error: 'deployflow.diagnosis.error.failed' }));
      if ('error' in outcome) setError(outcome.error);
      router.refresh();
    });

  return (
    <Panel
      title={t('deployflow.diagnosis.title')}
      icon="assistant"
      actions={
        allowed('delivery.deployFlows.claude') ? (
          <div className="flow-claude-actions">
            <ModelPicker choice={choice} value={pick} onChange={setPick} />
            <button type="button" className="btn btn-sm btn-primary" disabled={pending} onClick={run}>
              {pending ? t('deployflow.diagnosis.working') : result ? t('deployflow.diagnosis.again') : t('deployflow.diagnosis.run')}
            </button>
          </div>
        ) : null
      }
    >
      {!result && !pending ? <p className="small muted">{t('deployflow.diagnosis.lede')}</p> : null}
      {latest && !result && latest.error ? <p className="small error-text">{issueText({ key: latest.error })}</p> : null}
      {error ? <p className="small error-text">{issueText({ key: error })}</p> : null}
      {result ? (
        <div className="stack-xs">
          <div className="row wrap">
            <Chip tone="crit">{t(`deployflow.diagnosis.cause.${result.cause}`)}</Chip>
            <Chip tone={RETRY_TONE[result.retry]}>{t(`deployflow.diagnosis.retry.${result.retry}`)}</Chip>
            {latest ? <ExportMenu of="analysis" id={latest.id} /> : null}
            {result.failedStep ? (
              <button type="button" className="link-button small" onClick={() => onSelect(result.failedStep as string)}>
                {stepName(result.failedStep)}
              </button>
            ) : null}
          </div>
          <p className="small">
            <strong>
              <InlineMarkdown text={result.summary} />
            </strong>
          </p>
          <p className="small">
            <InlineMarkdown text={result.explanation} />
          </p>
          {result.actions.length ? (
            <ol className="small flow-actions">
              {result.actions.map((action, index) => (
                <li key={`${action.title}-${index}`}>
                  <strong>
                    <InlineMarkdown text={action.title} />
                  </strong>{' '}
                  — <InlineMarkdown text={action.detail} />
                </li>
              ))}
            </ol>
          ) : null}
          {result.rollback ? (
            <p className="small">
              <strong>{t('deployflow.diagnosis.rollback')}</strong> {result.rollback}
            </p>
          ) : null}
          <span className="xs faint">{t('deployflow.diagnosis.meta', { model: latest?.model ?? '—', at: format.dateTime(latest?.at ?? null) })}</span>
        </div>
      ) : null}
    </Panel>
  );
}
