'use client';

import type { FlowIssue, IssueLevel } from '@/core/botflow/check';
import type { FlowDefinition } from '@/core/botflow/model';
import { stepById } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { LEVEL_TONE, issueText, stepName } from './bits';

const LEVEL_ICON: Record<IssueLevel, IconName> = { error: 'alert', warn: 'alert', info: 'info' };
const ORDER: readonly IssueLevel[] = ['error', 'warn', 'info'];

export function IssueList({ issues, definition, onOpen, compact = false }: { issues: readonly FlowIssue[]; definition: FlowDefinition; onOpen?: (step: string | null) => void; compact?: boolean }) {
  const t = useTranslator();
  return (
    <ul className={cn('bf-issues', compact && 'is-compact')}>
      {issues.map((issue, index) => {
        const step = issue.step ? stepById(definition, issue.step) : null;
        const body = (
          <>
            <Icon name={LEVEL_ICON[issue.level]} size={14} />
            <span>
              {compact ? null : <b>{step ? stepName(step, t) : t('botflow.tab.settings')}</b>}
              {issueText(issue, definition, t)}
            </span>
          </>
        );
        return (
          <li key={index} className={`is-${LEVEL_TONE[issue.level]}`}>
            {onOpen ? (
              <button type="button" onClick={() => onOpen(issue.step)}>
                {body}
              </button>
            ) : (
              <span>{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function FlowChecks({ issues, definition, onOpen }: { issues: readonly FlowIssue[]; definition: FlowDefinition; onOpen: (step: string | null) => void }) {
  const t = useTranslator();
  if (!issues.length)
    return (
      <div className="bf-clean">
        <Icon name="check" size={20} />
        <b>{t('botflow.checks.clean')}</b>
        <p className="small muted">{t('botflow.checks.cleanText')}</p>
      </div>
    );
  return (
    <div className="bf-form">
      {ORDER.map((level) => {
        const list = issues.filter((issue) => issue.level === level);
        return list.length ? (
          <section key={level} className="bf-block">
            <h4>{t(`botflow.checks.level.${level}`, { count: list.length })}</h4>
            <p className="hint">{t(`botflow.checks.about.${level}`)}</p>
            <IssueList issues={list} definition={definition} onOpen={onOpen} />
          </section>
        ) : null;
      })}
    </div>
  );
}
