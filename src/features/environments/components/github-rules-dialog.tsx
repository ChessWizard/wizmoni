'use client';

import { useCallback, useState } from 'react';
import type { GithubEnvironmentRules } from '@/core/environments/places';
import type { TargetView } from '@/services/environments/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { githubRulesAction, saveGithubRulesAction } from '../actions';
import type { Flash } from './env-bits';
import { ErrorLine, useAsked, useCall } from './env-bits';

export function GithubRulesDialog({ projectId, target, onClose, onDone }: { projectId: string; target: TargetView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const ask = useCallback(() => githubRulesAction(projectId, target.id), [projectId, target.id]);
  const { answer, failure: unread, again } = useAsked(ask);
  const [edited, setRules] = useState<GithubEnvironmentRules | null>(null);
  const { pending, failure, call } = useCall();
  const rules = edited ?? answer?.rules ?? null;
  const save = () => {
    if (!rules) return;
    call(
      () => saveGithubRulesAction(projectId, target.id, { waitMinutes: rules.waitMinutes, preventSelfReview: rules.preventSelfReview, branches: rules.branches }),
      () => onDone({ tone: 'ok', text: t('env.github.saved') }),
    );
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={t('env.github.title', { name: String(target.config.environment ?? '') })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !rules} onClick={save}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('env.github.save')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('env.github.lede', { place: target.place })}</p>
        {!answer && !unread ? <p className="small muted">{t('common.loading')}</p> : null}
        {answer && !answer.rules ? <p className="small">{t('env.github.missing')}</p> : null}
        {rules ? (
          <>
            <div className="field">
              <label htmlFor="gh-wait">{t('env.github.wait')}</label>
              <input id="gh-wait" type="number" className="input" min={0} max={43200} value={rules.waitMinutes} onChange={(event) => setRules({ ...rules, waitMinutes: Math.max(0, Math.min(43_200, Math.trunc(Number(event.target.value) || 0))) })} />
              <span className="xs muted">{t('env.github.waitHint')}</span>
            </div>
            <div className="field">
              <label htmlFor="gh-branches">{t('env.github.branches')}</label>
              <SelectBox id="gh-branches" className="select" value={rules.branches} onChange={(event) => setRules({ ...rules, branches: event.target.value as GithubEnvironmentRules['branches'] })}>
                {(['all', 'protected', 'custom'] as const).map((item) => (
                  <option key={item} value={item}>
                    {t(`env.github.branches.${item}`)}
                  </option>
                ))}
              </SelectBox>
              {rules.branches === 'custom' ? <span className="xs muted">{t('env.github.branchesHint')}</span> : null}
            </div>
            <div className="field">
              <span className="label">{t('env.github.reviewers')}</span>
              {rules.reviewers.length ? (
                <div className="row wrap">
                  {rules.reviewers.map((reviewer) => (
                    <Chip key={`${reviewer.type}:${reviewer.id}`}>{reviewer.name}</Chip>
                  ))}
                </div>
              ) : (
                <span className="small muted">{t('env.github.noReviewers')}</span>
              )}
              <span className="xs muted">{t('env.github.reviewersHint')}</span>
            </div>
            {rules.reviewers.length ? (
              <label className="check">
                <input type="checkbox" checked={rules.preventSelfReview} onChange={(event) => setRules({ ...rules, preventSelfReview: event.target.checked })} />
                {t('env.github.self')}
              </label>
            ) : null}
          </>
        ) : null}
        <ErrorLine {...(failure ?? unread ?? { error: null })} />
        {unread ? (
          <button type="button" className="btn btn-sm" onClick={again}>
            {t('common.retry')}
          </button>
        ) : null}
      </div>
    </Modal>
  );
}
