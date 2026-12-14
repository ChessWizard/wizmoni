'use client';

import type { ReactNode } from 'react';
import { useEffect, useState, useTransition } from 'react';
import { inputsText, matchingTags, parseInputs, tagMatches, workflowFile } from '@/core/delivery/model';
import type { TargetView } from '@/services/delivery/pipelines';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Kv, Notice } from '@/shared/ui/primitives';
import { dispatchAction, repositoryOptionsAction } from '../actions';
import { useErrorText } from './delivery-parts';

export function DeployDialog({ project, target, onClose, onSent }: { project: { id: string }; target: TargetView; onClose: () => void; onSent: (ref: string) => void }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const fallback = target.ref ?? (target.tagPattern ? '' : (target.repository.defaultBranch ?? ''));
  const [branches, setBranches] = useState<string[] | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [ref, setRef] = useState(fallback);
  const [inputs, setInputs] = useState(inputsText(target.inputs));
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      if (matched[0]) setRef((current) => current || matched[0]);
    });
    return () => {
      live = false;
    };
  }, [project.id, target.repository.id, target.tagPattern]);

  const parsed = parseInputs(inputs);
  const send = () =>
    start(async () => {
      setError(null);
      if (!parsed) {
        setError('delivery.error.inputs');
        return;
      }
      const result = await dispatchAction(project.id, { linkId: target.linkId, ref, inputs: parsed });
      if ('error' in result) setError(result.error);
      else onSent(result.ref);
    });

  const helpLabel = t('delivery.help.aria');
  const choices = branches ? [...new Set([fallback, ...branches].filter((branch) => branch && !tags.includes(branch)))] : [];
  const offPattern = Boolean(target.tagPattern && ref && ref !== target.ref && !tagMatches(target.tagPattern, ref));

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
          <button type="button" className="btn btn-primary" disabled={pending || !sure || !ref || !target.workflow} onClick={send}>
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
            [t('delivery.field.repository'), <span key="repo" className="mono small">{target.repository.fullName}</span>],
            [t('delivery.field.workflow'), <span key="workflow" className="mono small">{target.workflow ? workflowFile(target.workflow) : '—'}</span>],
            [t('delivery.field.environment'), target.environment ?? '—'],
            ...(target.tagPattern ? [[t('delivery.field.tagPattern'), <span key="tags" className="mono small">{target.tagPattern}</span>] as [string, ReactNode]] : []),
          ]}
        />
        {!target.workflow ? <Notice tone="warn">{t('delivery.deploy.noWorkflow')}</Notice> : null}
        <div className="field">
          <FieldLabel htmlFor="deploy-ref" help={t('delivery.help.dispatchRef')} helpLabel={helpLabel}>
            {t('delivery.field.ref')}
          </FieldLabel>
          {branches ? (
            <select id="deploy-ref" className="select mono" value={ref} onChange={(event) => setRef(event.target.value)}>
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
            </select>
          ) : (
            <input id="deploy-ref" className="input mono" value={ref} onChange={(event) => setRef(event.target.value)} maxLength={200} placeholder={loadError ? '' : t('delivery.deploy.loadingBranches')} />
          )}
          {loadError ? <span className="hint">{t('delivery.deploy.branchesFailed', { error: errorText(loadError) })}</span> : null}
          {branches && target.tagPattern && !tags.length ? <span className="hint">{t('delivery.deploy.noTags', { pattern: target.tagPattern })}</span> : null}
        </div>
        {offPattern ? <Notice tone="warn">{t('delivery.deploy.offPattern', { ref, pattern: target.tagPattern ?? '' })}</Notice> : null}
        <div className="field">
          <FieldLabel htmlFor="deploy-inputs" help={t('delivery.help.dispatchInputs')} helpLabel={helpLabel}>
            {t('delivery.field.inputs')}
          </FieldLabel>
          <textarea id="deploy-inputs" className="input mono" rows={4} value={inputs} onChange={(event) => setInputs(event.target.value)} maxLength={20000} placeholder={'image_tag=v1.42.0\ndry_run=false'} />
          {!parsed ? <span className="error-text xs">{t('delivery.error.inputs')}</span> : null}
        </div>
        <Notice tone="warn">{t('delivery.deploy.warning', { workflow: target.workflow ? workflowFile(target.workflow) : '—', ref: ref || '—', repository: target.repository.fullName })}</Notice>
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} />
          {t('delivery.deploy.confirm', { resource: target.resource.name, ref: ref || '—' })}
        </label>
        {error ? <div className="error-text small">{errorText(error)}</div> : null}
      </div>
    </Modal>
  );
}
