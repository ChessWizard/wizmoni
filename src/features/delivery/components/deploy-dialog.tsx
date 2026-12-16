'use client';

import type { ReactNode } from 'react';
import { useEffect, useState, useTransition } from 'react';
import { matchingTags, tagMatches, workflowFile } from '@/core/delivery/model';
import type { TargetView } from '@/services/delivery/pipelines';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Kv, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { dispatchAction, repositoryOptionsAction } from '../actions';
import { ProviderBadge, useErrorText } from './delivery-parts';
import { DispatchFields, useDispatchForm } from './dispatch-fields';

export function DeployDialog({ project, target, onClose, onSent }: { project: { id: string }; target: TargetView; onClose: () => void; onSent: (sent: { ref: string; runId: string | null }) => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const fallback = target.ref ?? (target.tagPattern ? '' : (target.repository.defaultBranch ?? ''));
  const provider = target.repository.provider;
  const [branches, setBranches] = useState<string[] | null>(null);
  const [freeRef, setFreeRef] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [ref, setRef] = useState(fallback);
  const [sureFor, setSureFor] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; detail: string | null } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    let live = true;
    repositoryOptionsAction(project.id, target.repository.id).then((result) => {
      if (!live) return;
      if ('error' in result) {
        setLoadError(result.error);
        return;
      }
      const matched = matchingTags(target.tagPattern, result.tags);
      setTags(matched);
      setBranches(result.branches);
      setFreeRef(Boolean(result.freeRef));
      if (matched[0]) setRef((current) => current || matched[0]);
    });
    return () => {
      live = false;
    };
  }, [project.id, target.repository.id, target.tagPattern]);

  const needsRef = provider !== 'argocd';
  const sure = sureFor !== null && sureFor === ref;
  const form = useDispatchForm(project.id, target.workflow && (ref || !needsRef) ? { repositoryId: target.repository.id, workflow: target.workflow, ref, linkId: target.linkId } : null);
  const send = () =>
    start(async () => {
      setError(null);
      if (!form.inputs) return;
      const result = await dispatchAction(project.id, { linkId: target.linkId, ref, inputs: form.inputs });
      if ('error' in result) setError({ key: result.error, detail: result.detail ?? null });
      else onSent({ ref: result.ref, runId: result.runId });
    });

  const helpLabel = t('delivery.help.aria');
  const choices = branches ? [...new Set([fallback, ...branches].filter((branch) => branch && !tags.includes(branch)))] : [];
  const offPattern = Boolean(target.tagPattern && ref && ref !== target.ref && !tagMatches(target.tagPattern, ref));
  const workflowName = target.workflow ? workflowFile(target.workflow) : '—';
  const warning =
    provider === 'github'
      ? t('delivery.deploy.warning', { workflow: workflowName, ref: ref || '—', repository: target.repository.fullName })
      : t(`delivery.provider.${provider}.deployWarning`, { workflow: workflowName, ref: ref || target.repository.defaultBranch || '—', repository: target.repository.fullName });
  const refHint = provider === 'argocd' ? t('delivery.provider.argocd.revisionHint') : provider === 'cloudbuild' ? t('delivery.provider.cloudbuild.refHint') : null;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.deploy.title', { resource: target.resource.name })}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !sure || (needsRef && !ref) || !target.workflow || !form.ready} onClick={send}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="rocket" size={14} />}
            {t('delivery.deploy.send')}
          </button>
        </div>
      }
    >
      <div className="form">
        <Kv
          items={[
            [t('delivery.field.resource'), <b key="resource">{target.resource.name}</b>],
            [t('delivery.field.repository'), <span key="repo" className="row wrap" style={{ gap: 6 }}><span className="mono small">{target.repository.fullName}</span><ProviderBadge provider={provider} compact /></span>],
            ...(provider === 'argocd' ? [] : [[provider === 'github' ? t('delivery.field.workflow') : t(`delivery.provider.${provider}.workflow`), <span key="workflow" className="mono small">{workflowName}</span>] as [string, ReactNode]]),
            ...(provider === 'github' || provider === 'gitlab' ? [[t('delivery.field.environment'), target.environment ?? '—'] as [string, ReactNode]] : []),
            ...(target.tagPattern ? [[t('delivery.field.tagPattern'), <span key="tags" className="mono small">{target.tagPattern}</span>] as [string, ReactNode]] : []),
          ]}
        />
        {!target.workflow ? <Notice tone="warn">{t('delivery.deploy.noWorkflow')}</Notice> : null}
        <div className="field">
          <FieldLabel htmlFor="deploy-ref" help={refHint ?? t('delivery.help.dispatchRef')} helpLabel={helpLabel}>
            {provider === 'argocd' ? t('delivery.provider.argocd.revision') : t('delivery.field.ref')}
          </FieldLabel>
          {branches && freeRef ? (
            <>
              <input id="deploy-ref" className="input mono" list="deploy-ref-options" value={ref} onChange={(event) => setRef(event.target.value)} maxLength={200} placeholder={target.repository.defaultBranch ?? ''} />
              <datalist id="deploy-ref-options">
                {[...tags, ...choices].map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </>
          ) : branches ? (
            <SelectBox id="deploy-ref" className="select mono" value={ref} onChange={(event) => setRef(event.target.value)}>
              {!ref ? <option value="">{t('delivery.deploy.chooseRef')}</option> : null}
              {tags.length ? (
                <optgroup label={t('delivery.deploy.tags', { pattern: target.tagPattern ?? '' })}>
                  {tags.map((tag) => (
                    <option key={`tag:${tag}`} value={tag}>
                      {tag}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <optgroup label={t('delivery.deploy.branches')}>
                {choices.map((branch) => (
                  <option key={branch} value={branch}>
                    {branch}
                    {branch === target.repository.defaultBranch ? ` · ${t('delivery.deploy.defaultBranch')}` : ''}
                  </option>
                ))}
              </optgroup>
            </SelectBox>
          ) : (
            <input id="deploy-ref" className="input mono" value={ref} onChange={(event) => setRef(event.target.value)} maxLength={200} placeholder={loadError ? '' : t('delivery.deploy.loadingBranches')} />
          )}
          {loadError ? <span className="hint">{t('delivery.deploy.branchesFailed', { error: errorText(loadError) })}</span> : null}
          {refHint && freeRef ? <span className="hint">{refHint}</span> : null}
          {branches && target.tagPattern && !tags.length ? <span className="hint">{t('delivery.deploy.noTags', { pattern: target.tagPattern })}</span> : null}
        </div>
        {offPattern ? <Notice tone="warn">{t('delivery.deploy.offPattern', { ref, pattern: target.tagPattern ?? '' })}</Notice> : null}
        {target.workflow && (ref || !needsRef) ? <DispatchFields state={form} idPrefix="deploy-input" /> : null}
        <Notice tone="warn">{warning}</Notice>
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={sure} onChange={(event) => setSureFor(event.target.checked ? ref : null)} />
          {t('delivery.deploy.confirm', { resource: target.resource.name, ref: ref || '—' })}
        </label>
        {error ? <div className="error-text small">{errorText(error.key, error.detail)}</div> : null}
      </div>
    </Modal>
  );
}
