'use client';

import { useEffect, useState, useTransition } from 'react';
import { workflowPathOf } from '@/core/delivery/dispatch';
import type { CodeHost } from '@/core/delivery/model';
import { useTranslator } from '@/shared/i18n/provider';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { repositoryOptionsAction, startWorkflowAction } from '../actions';
import { ProviderBadge, useErrorText } from './delivery-parts';
import { DispatchFields, useDispatchForm } from './dispatch-fields';

interface Options {
  workflows: { name: string; path: string; active: boolean }[];
  branches: string[];
  tags: string[];
  defaultBranch: string | null;
  freeRef?: boolean;
}

export interface StartedWorkflow {
  runId: string | null;
  url: string | null;
  ref: string;
  workflow: string;
}

export function RunWorkflowDialog({
  project,
  repositories,
  initial,
  onClose,
  onStarted,
}: {
  project: { id: string };
  repositories: { id: string; fullName: string; provider?: CodeHost }[];
  initial?: { repositoryId?: string | null; workflow?: string | null; ref?: string | null; locked?: boolean };
  onClose: () => void;
  onStarted: (started: StartedWorkflow) => void;
}) {
  const t = useTranslator();
  const errorText = useErrorText();
  const [repositoryId, setRepositoryId] = useState(initial?.repositoryId && repositories.some((item) => item.id === initial.repositoryId) ? initial.repositoryId : (repositories[0]?.id ?? ''));
  const [loadedOptions, setLoadedOptions] = useState<{ key: string; options: Options | null; error: string | null } | null>(null);
  const [workflow, setWorkflow] = useState(initial?.workflow ?? '');
  const [ref, setRef] = useState(initial?.ref ?? '');
  const [sureFor, setSureFor] = useState<string | null>(null);
  const [error, setError] = useState<{ key: string; detail: string | null } | null>(null);
  const [pending, start] = useTransition();
  const fixedRepository = Boolean(initial?.locked && initial.repositoryId);
  const fixedWorkflow = Boolean(initial?.locked && initial.workflow);
  const provider: CodeHost = repositories.find((item) => item.id === repositoryId)?.provider ?? 'github';

  useEffect(() => {
    if (!repositoryId) return;
    let live = true;
    repositoryOptionsAction(project.id, repositoryId).then((result) => {
      if (!live) return;
      if ('error' in result) {
        setLoadedOptions({ key: repositoryId, options: null, error: result.error });
        return;
      }
      setLoadedOptions({ key: repositoryId, options: result, error: null });
      setRef((current) => current || result.defaultBranch || result.branches[0] || '');
      setWorkflow((current) => current || result.workflows.find((item) => item.active && (provider !== 'github' || workflowPathOf(item.path)))?.path || '');
    });
    return () => {
      live = false;
    };
  }, [project.id, repositoryId, provider]);

  const options = loadedOptions?.key === repositoryId ? loadedOptions.options : null;
  const optionsError = loadedOptions?.key === repositoryId ? loadedOptions.error : null;

  const needsRef = provider !== 'argocd';
  const confirmKey = `${repositoryId}\u0000${workflow}\u0000${ref}`;
  const sure = sureFor === confirmKey;
  const form = useDispatchForm(project.id, repositoryId && workflow && (ref || !needsRef) ? { repositoryId, workflow, ref } : null);
  const runnable = (options?.workflows ?? []).filter((item) => provider !== 'github' || workflowPathOf(item.path));
  const chosen = runnable.find((item) => item.path === workflow) ?? null;
  const repository = repositories.find((item) => item.id === repositoryId) ?? null;
  const fileName = provider === 'github' ? (workflow.split('/').pop() ?? workflow) : (chosen?.name ?? workflow);
  const shownRef = ref || (needsRef ? '—' : (options?.defaultBranch ?? '—'));
  const refHelp = provider === 'github' ? t('delivery.help.dispatchRef') : provider === 'gitlab' ? t('delivery.provider.gitlab.refHelp') : provider === 'argocd' ? t('delivery.provider.argocd.revisionHint') : t('delivery.provider.cloudbuild.refHint');

  const send = () =>
    start(async () => {
      setError(null);
      if (!form.inputs) return;
      const result = await startWorkflowAction(project.id, { repositoryId, workflow, ref, inputs: form.inputs });
      if ('error' in result) setError({ key: result.error, detail: result.detail ?? null });
      else onStarted({ runId: result.runId, url: result.url, ref: result.ref, workflow: fileName });
    });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('delivery.start.title')}
      footer={
        <div className="row">
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || !sure || !form.ready || (needsRef && !ref) || !workflow} onClick={send}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="play" size={14} />}
            {pending ? t('delivery.start.starting') : t('delivery.start.send')}
          </button>
        </div>
      }
    >
      <div className="form">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="start-repo">{t('delivery.field.repository')}</label>
            <SelectBox
              id="start-repo"
              className="select mono"
              value={repositoryId}
              disabled={fixedRepository}
              onChange={(event) => {
                setRepositoryId(event.target.value);
                setWorkflow('');
                setRef('');
              }}
            >
              {repositories.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.fullName}
                  {item.provider && item.provider !== 'github' ? ` · ${t(`delivery.provider.${item.provider}.name`)}` : ''}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="start-workflow">{provider === 'github' ? t('delivery.field.workflow') : t(`delivery.provider.${provider}.workflow`)}</label>
            {options ? (
              <SelectBox id="start-workflow" className="select mono" value={workflow} disabled={fixedWorkflow} onChange={(event) => setWorkflow(event.target.value)}>
                {!workflow ? <option value="">{t('delivery.start.chooseWorkflow')}</option> : null}
                {fixedWorkflow && !chosen && workflow ? <option value={workflow}>{fileName}</option> : null}
                {runnable.map((item) => (
                  <option key={item.path} value={item.path}>
                    {provider === 'github' ? `${item.name} · ${item.path.split('/').pop()}` : item.name}
                    {item.active ? '' : ` · ${t('delivery.start.disabled')}`}
                  </option>
                ))}
              </SelectBox>
            ) : (
              <input id="start-workflow" className="input mono" value={fileName} readOnly placeholder={optionsError ? '' : t('delivery.start.loading')} />
            )}
          </div>
        </div>
        {provider !== 'github' ? (
          <div className="row wrap small muted" style={{ gap: 8 }}>
            <ProviderBadge provider={provider} />
            <span>{t('delivery.provider.starts', { run: t(`delivery.provider.${provider}.run`), provider: t(`delivery.provider.${provider}.name`) })}</span>
          </div>
        ) : null}
        {chosen && !chosen.active ? <Notice tone="warn">{provider === 'github' ? t('delivery.start.inactive') : t('delivery.provider.inactive')}</Notice> : null}
        {options && !runnable.length ? <Notice tone="warn">{provider === 'github' ? t('delivery.start.noWorkflows') : t(`delivery.provider.${provider}.noWorkflows`)}</Notice> : null}
        {optionsError ? <Notice tone="crit">{errorText(optionsError)}</Notice> : null}
        <div className="field">
          <FieldLabel htmlFor="start-ref" help={refHelp} helpLabel={t('delivery.help.aria')}>
            {provider === 'argocd' ? t('delivery.provider.argocd.revision') : t('delivery.field.ref')}
          </FieldLabel>
          {options && options.freeRef ? (
            <>
              <input id="start-ref" className="input mono" list="start-ref-options" value={ref} maxLength={200} onChange={(event) => setRef(event.target.value)} placeholder={options.defaultBranch ?? ''} />
              <datalist id="start-ref-options">
                {[...options.branches, ...options.tags].map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </>
          ) : options ? (
            <SelectBox id="start-ref" className="select mono" value={ref} onChange={(event) => setRef(event.target.value)}>
              {!ref ? <option value="">{t('delivery.deploy.chooseRef')}</option> : null}
              <optgroup label={t('delivery.deploy.branches')}>
                {options.branches.map((branch) => (
                  <option key={`b:${branch}`} value={branch}>
                    {branch}
                    {branch === options.defaultBranch ? ` · ${t('delivery.deploy.defaultBranch')}` : ''}
                  </option>
                ))}
              </optgroup>
              {options.tags.length ? (
                <optgroup label={t('delivery.start.tags')}>
                  {options.tags.map((tag) => (
                    <option key={`t:${tag}`} value={tag}>
                      {tag}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </SelectBox>
          ) : (
            <input id="start-ref" className="input mono" value={ref} maxLength={200} onChange={(event) => setRef(event.target.value)} />
          )}
        </div>
        <DispatchFields state={form} idPrefix="start-input" />
        <Notice tone="warn">
          {provider === 'github'
            ? t('delivery.start.warning', { workflow: fileName || '—', ref: ref || '—', repository: repository?.fullName ?? '—' })
            : t(`delivery.provider.${provider}.deployWarning`, { workflow: fileName || '—', ref: shownRef, repository: repository?.fullName ?? '—' })}
        </Notice>
        <label className="row small" style={{ gap: 8 }}>
          <input type="checkbox" checked={sure} onChange={(event) => setSureFor(event.target.checked ? confirmKey : null)} />
          {t('delivery.start.confirm', { workflow: fileName || '—', ref: provider === 'github' ? ref || '—' : shownRef })}
        </label>
        {error ? <div className="error-text small">{errorText(error.key, error.detail)}</div> : null}
      </div>
    </Modal>
  );
}
