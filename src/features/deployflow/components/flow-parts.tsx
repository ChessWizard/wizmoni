'use client';

import type { FlowStep } from '@/core/deployflow/model';
import type { PreflightIssue } from '@/core/deployflow/preflight';
import type { RunStatus, StepStatus } from '@/core/deployflow/run';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { translateDynamic } from '@/shared/i18n/translate';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';

export interface FlowCatalog {
  links: { id: string; resourceId: string; resourceName: string; repository: string; workflow: string | null; environment: string | null; tagPattern: string | null; ref: string | null }[];
  scenarios: { id: string; name: string; resourceId: string | null }[];
  resources: { id: string; name: string; kind: string }[];
  uses: { from: string; to: string }[];
  layout?: Record<string, { x: number; y: number }>;
}

export const STATUS_TONE: Record<StepStatus | RunStatus, Tone> = { pending: 'muted', running: 'info', waiting: 'warn', success: 'ok', failure: 'crit', skipped: 'muted', cancelled: 'muted' };

export function RunStatusChip({ status }: { status: RunStatus | StepStatus }) {
  const t = useTranslator();
  return <Chip tone={STATUS_TONE[status]}>{t(`deployflow.status.${status}`)}</Chip>;
}

export function stepTarget(step: FlowStep, catalog: FlowCatalog, minutes: (count: number) => string): string | null {
  if (step.kind === 'deploy') {
    const link = catalog.links.find((item) => item.id === step.linkId);
    return link ? `${link.resourceName}${step.ref ? ` @ ${step.ref}` : ''}` : null;
  }
  if (step.kind === 'test') return catalog.scenarios.find((item) => item.id === step.scenarioId)?.name ?? null;
  if (step.kind === 'gate') return catalog.resources.find((item) => item.id === step.resourceId)?.name ?? null;
  if (step.kind === 'wait') return minutes(step.minutes);
  return step.note || null;
}

export function useIssueText() {
  const locale = useLocale();
  return (issue: PreflightIssue | { key: string; params?: Record<string, string | number> }) => translateDynamic(locale, issue.key, issue.params ?? {}, issue.key);
}

export function IssueList({ issues, steps, onSelect }: { issues: PreflightIssue[]; steps: FlowStep[]; onSelect?: (id: string) => void }) {
  const t = useTranslator();
  const text = useIssueText();
  if (!issues.length) return <p className="small ok-text">{t('deployflow.preflight.clean')}</p>;
  const name = (id: string | null) => (id ? (steps.find((step) => step.id === id)?.name ?? id) : null);
  return (
    <ul className="flow-issues">
      {issues.map((issue, index) => (
        <li key={`${issue.key}-${issue.step}-${index}`}>
          <Chip tone={issue.level === 'error' ? 'crit' : issue.level === 'warn' ? 'warn' : 'info'}>{t(`deployflow.level.${issue.level}`)}</Chip>
          <span>
            {issue.step && onSelect ? (
              <button type="button" className="link-button" onClick={() => onSelect(issue.step as string)}>
                {name(issue.step)}
              </button>
            ) : issue.step ? (
              <strong>{name(issue.step)}</strong>
            ) : null}
            {issue.step ? ' · ' : null}
            {text(issue)}
          </span>
        </li>
      ))}
    </ul>
  );
}
