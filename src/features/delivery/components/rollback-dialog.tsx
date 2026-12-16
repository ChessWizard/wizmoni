'use client';

import { useEffect, useState, useTransition } from 'react';
import { workflowFile } from '@/core/delivery/model';
import type { RollbackPlan } from '@/services/delivery/dispatch';
import type { TargetView } from '@/services/delivery/pipelines';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Kv, Notice } from '@/shared/ui/primitives';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { rollbackAction, rollbackPlanAction } from '../actions';
import { ProviderBadge, shortSha, useErrorText } from './delivery-parts';

export function RollbackDialog({ project, target, onClose, onDone }: { project: { id: string }; target: TargetView; onClose: () => void; onDone: (runId: string) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useErrorText();
  const [plan, setPlan] = useState<RollbackPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; detail: string | null } | null>(null);
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    rollbackPlanAction(project.id, target.linkId).then((result) => {
      if (!live) return;
      if ('error' in result) setLoadError(result.error);
      else setPlan(result);
    });
    return () => {
      live = false;
    };
  }, [project.id, target.linkId]);

  const choice = plan?.choice ?? null;
  const provider = target.repository.provider;
  const blocked = provider === 'gitlab' && choice?.state === 'ready' && !choice.target.externalRef;
  const send = () =>
    start(async () => {
      setError(null);
      const result = await rollbackAction(project.id, target.linkId, choice?.state === 'ready' ? { currentRunId: choice.current.runId, targetRunId: choice.target.runId } : undefined);
      if ('error' in result && result.error === 'delivery.rollback.error.changed') {
        setSure(false);
        const fresh = await rollbackPlanAction(project.id, target.linkId);
        if (!('error' in fresh)) setPlan(fresh);
      }
      if ('error' in result) setError({ key: result.error, detail: result.detail ?? null });
      else onDone(result.runId);
    });

  const describe = (item: { number: number; revision: string | null; at: number; author: string | null; branch: string | null }) => (
    <span className="stack" style={{ gap: 2 }}>
      <span className="mono small">
        #{item.number} · {shortSha(item.revision) || '—'}
        {item.branch ? ` · ${item.branch}` : ''}
      </span>
      <span className="xs muted">
        {format.dateTime(item.at)} · {t('delivery.ago', { time: format.ago(item.at) })}
        {item.author ? ` · ${item.author}` : ''}
      </span>
    </span>
  );

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.rollback.title', { resource: target.resource.name })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-danger" disabled={pending || !sure || choice?.state !== 'ready' || blocked} onClick={send}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="refresh" size={14} />}
            {t('delivery.rollback.send')}
          </button>
        </div>
      }
    >
      <div className="form">
        {loadError ? <Notice tone="crit">{errorText(loadError)}</Notice> : null}
        {!plan && !loadError ? <InlineSkeleton lines={3} /> : null}
        {plan && choice ? (
          <>
            <Kv
              items={[
                [t('delivery.field.resource'), <b key="resource">{plan.resource.name}</b>],
                [
                  t('delivery.field.repository'),
                  <span key="repo" className="row wrap" style={{ gap: 6 }}>
                    <span className="mono small">{plan.repository}</span>
                    <ProviderBadge provider={provider} compact />
                  </span>,
                ],
                ...(provider === 'argocd' ? [] : [[provider === 'github' ? t('delivery.field.workflow') : t(`delivery.provider.${provider}.workflow`), <span key="workflow" className="mono small">{plan.workflow ? workflowFile(plan.workflow) : '—'}</span>] as [string, React.ReactNode]]),
                [t('delivery.rollback.current'), choice.current ? describe(choice.current) : <span key="none" className="muted">{t('delivery.targets.never')}</span>],
                ...(choice.state !== 'none' ? [[t('delivery.rollback.target'), describe(choice.target)] as [string, React.ReactNode]] : []),
              ]}
            />
            {choice.state === 'none' ? <Notice tone="warn">{t('delivery.rollback.none')}</Notice> : null}
            {choice.state === 'expired' ? <Notice tone="warn">{t('delivery.rollback.expired')}</Notice> : null}
            {blocked ? <Notice tone="warn">{t('delivery.provider.gitlab.error.rollback')}</Notice> : null}
            {choice.state === 'ready' && !blocked ? (
              <>
                <Notice tone="warn">
                  {provider === 'github'
                    ? t('delivery.rollback.warning', { number: choice.target.number, sha: shortSha(choice.target.revision) || '—' })
                    : t(`delivery.provider.${provider}.rollbackWarning`, { number: choice.target.number, sha: shortSha(choice.target.revision) || '—' })}
                </Notice>
                <label className="row small" style={{ gap: 8 }}>
                  <input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} />
                  {t('delivery.rollback.confirm', { resource: plan.resource.name, sha: shortSha(choice.target.revision) || '—' })}
                </label>
              </>
            ) : null}
          </>
        ) : null}
        {error ? <div className="error-text small">{errorText(error.key, error.detail)}</div> : null}
      </div>
    </Modal>
  );
}
