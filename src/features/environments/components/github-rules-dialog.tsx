'use client';

import { useEffect, useState, useTransition } from 'react';
import type { GithubEnvironmentRules } from '@/core/environments/places';
import type { TargetView } from '@/services/environments/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { githubRulesAction, saveGithubRulesAction } from '../actions';
import type { Flash } from './env-bits';
import { ErrorLine } from './env-bits';

export function GithubRulesDialog({ projectId, target, onClose, onDone }: { projectId: string; target: TargetView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [rules, setRules] = useState<GithubEnvironmentRules | null | undefined>(undefined);
  const [failure, setFailure] = useState<{ error: string; detail?: string } | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let live = true;
    void githubRulesAction(projectId, target.id).then((outcome) => {
      if (!live) return;
      if ('error' in outcome) setFailure(outcome);
      else setRules(outcome.rules);
    });
    return () => {
      live = false;
    };
  }, [projectId, target.id]);
  const save = () =>
    start(async () => {
      if (!rules) return;
      setFailure(null);
      const outcome = await saveGithubRulesAction(projectId, target.id, { waitMinutes: rules.waitMinutes, preventSelfReview: rules.preventSelfReview, branches: rules.branches });
      if (outcome && 'error' in outcome && outcome.error) setFailure({ error: outcome.error });
      else onDone({ tone: 'ok', text: t('env.github.saved') });
    });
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
        {rules === undefined && !failure ? <p className="small muted">{t('common.loading')}</p> : null}
        {rules === null ? <p className="small">{t('env.github.missing')}</p> : null}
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
        <ErrorLine error={failure?.error as MessageKey | undefined} detail={failure?.detail} />
      </div>
    </Modal>
  );
}
