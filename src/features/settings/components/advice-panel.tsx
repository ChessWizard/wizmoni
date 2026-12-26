'use client';

import { useState, useTransition } from 'react';
import type { CleanAdvice } from '@/core/auth/advisor';
import { ADVICE_PROMPT_MAX } from '@/core/auth/advisor';
import { AttachField } from '@/features/claude-files/components/attach';
import { useAttachments } from '@/features/claude-files/use-attachments';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { Chip, Notice } from '@/shared/ui/primitives';
import { adviseAccessAction } from '../role-actions';
import { LevelChip } from './level-steps';

export function AdvicePanel({ userId, onApply }: { userId: string | null; onApply: (advice: CleanAdvice) => void }) {
  const t = useTranslator();
  const [prompt, setPrompt] = useState('');
  const attachments = useAttachments('access', null);
  const [advice, setAdvice] = useState<{ value: CleanAdvice; model: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="advice-box stack">
      <div className="row" style={{ gap: 8 }}>
        <Icon name="assistant" size={16} />
        <strong>{t('claims.advice.title')}</strong>
      </div>
      <p className="xs muted">{t('claims.advice.lede')}</p>
      <textarea className="input" rows={3} maxLength={ADVICE_PROMPT_MAX} value={prompt} placeholder={t('claims.advice.placeholder')} onChange={(event) => setPrompt(event.target.value)} />
      <AttachField attachments={attachments} disabled={pending} />
      <div className="row wrap">
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={pending || attachments.busy || prompt.trim().length < 8}
          onClick={() =>
            start(async () => {
              setError(null);
              const done = await adviseAccessAction(userId, prompt, attachments.ids);
              if ('error' in done) {
                setAdvice(null);
                setError(done.error);
              } else setAdvice({ value: done.advice, model: done.model });
            })
          }
        >
          <Icon name="zap" size={14} />
          {pending ? t('claims.advice.thinking') : t('claims.advice.ask')}
        </button>
      </div>
      {error ? <Notice tone="crit">{error.includes('.') && !error.includes(' ') ? t(error as never) : error}</Notice> : null}
      {advice ? (
        <div className="stack advice-result">
          <div className="small">
            <InlineMarkdown text={advice.value.summary} />
          </div>
          <div className="row wrap">
            <Chip tone="accent">{t(`role.${advice.value.role}`)}</Chip>
            <span className="xs faint">{advice.model}</span>
          </div>
          {advice.value.changes.length || advice.value.switches.length ? (
            <ul className="advice-list">
              {advice.value.changes.map((change) => (
                <li key={change.area}>
                  <strong>{t(`claims.area.${change.area}`)}</strong> → <LevelChip level={change.level} /> <span className="xs muted">{change.reason}</span>
                </li>
              ))}
              {advice.value.switches.map((change) => (
                <li key={change.feature}>
                  <strong>{t(change.open ? 'people.bar.opened' : 'people.bar.closed', { feature: t(`claims.feature.${change.feature}`) })}</strong> <span className="xs muted">{change.reason}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="xs muted">{t('claims.advice.noChanges')}</div>
          )}
          {advice.value.allProjects ? <div className="small">{t('people.bar.allOn')}</div> : null}
          {advice.value.projects.length ? (
            <ul className="advice-list">
              {advice.value.projects.map((project) => (
                <li key={project.slug}>
                  <strong>{project.slug}</strong> → {t(`members.role.${project.role}`)} <span className="xs muted">{project.reason}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="row wrap">
            <button type="button" className="btn btn-sm" onClick={() => onApply(advice.value)}>
              {t('claims.advice.apply')}
            </button>
            <span className="xs muted">{t('claims.advice.applyHint')}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
