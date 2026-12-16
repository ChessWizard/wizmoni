'use client';

import { useEffect, useState } from 'react';
import { workflowPathOf } from '@/core/delivery/dispatch';
import type { CodeHost } from '@/core/delivery/model';
import type { FlowAction } from '@/core/flows/types';
import { repositoryOptionsAction } from '@/features/delivery/actions';
import { useErrorText } from '@/features/delivery/components/delivery-parts';
import { DispatchFields, useDispatchForm } from '@/features/delivery/components/dispatch-fields';
import { useTranslator } from '@/shared/i18n/provider';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';

type PipelineAction = Extract<FlowAction, { type: 'pipeline' }>;

interface Options {
  workflows: { name: string; path: string; active: boolean }[];
  branches: string[];
  tags: string[];
  defaultBranch: string | null;
}

export function PipelineActionFields({ projectId, action, onChange, repositories }: { projectId: string; action: PipelineAction; onChange: (action: PipelineAction) => void; repositories: { id: string; fullName: string; provider: CodeHost }[] }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const [loadedOptions, setLoadedOptions] = useState<{ key: string; options: Options | null; error: string | null } | null>(null);
  const [seed] = useState(action.inputs);

  const repositoryId = action.repositoryId;
  useEffect(() => {
    if (!repositoryId) return;
    let live = true;
    repositoryOptionsAction(projectId, repositoryId).then((result) => {
      if (!live) return;
      if ('error' in result) setLoadedOptions({ key: repositoryId, options: null, error: result.error });
      else setLoadedOptions({ key: repositoryId, options: result, error: null });
    });
    return () => {
      live = false;
    };
  }, [projectId, repositoryId]);

  const options = loadedOptions?.key === repositoryId ? loadedOptions.options : null;
  const optionsError = loadedOptions?.key === repositoryId ? loadedOptions.error : null;

  const ref = action.ref ?? options?.defaultBranch ?? '';
  const form = useDispatchForm(projectId, action.repositoryId && action.workflow && ref ? { repositoryId: action.repositoryId, workflow: action.workflow, ref } : null, seed);
  const inputsKey = form.inputs ? JSON.stringify(form.inputs) : null;
  useEffect(() => {
    if (!inputsKey) return;
    const next = JSON.parse(inputsKey) as Record<string, string>;
    if (JSON.stringify(next) !== JSON.stringify(action.inputs)) onChange({ ...action, inputs: next });
  }, [inputsKey, action, onChange]);

  if (!repositories.length) return <Notice tone="warn">{t('flow.pipeline.noRepositories')}</Notice>;
  const provider: CodeHost = repositories.find((item) => item.id === repositoryId)?.provider ?? 'github';
  const runnable = (options?.workflows ?? []).filter((item) => provider !== 'github' || workflowPathOf(item.path));

  return (
    <div className="stack">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="act-repo">{t('delivery.field.repository')}</label>
          <SelectBox id="act-repo" className="select mono" value={action.repositoryId} onChange={(event) => onChange({ ...action, repositoryId: event.target.value, workflow: '', ref: null, inputs: {} })}>
            {!action.repositoryId ? <option value="">{t('delivery.dispatch.choose')}</option> : null}
            {repositories.map((item) => (
              <option key={item.id} value={item.id}>
                {item.fullName}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="act-workflow">{t('delivery.field.workflow')}</label>
          <SelectBox id="act-workflow" className="select mono" value={action.workflow} onChange={(event) => onChange({ ...action, workflow: event.target.value, inputs: {} })} disabled={!options}>
            {!action.workflow ? <option value="">{options ? t('delivery.start.chooseWorkflow') : t('delivery.start.loading')}</option> : null}
            {action.workflow && !runnable.some((item) => item.path === action.workflow) ? <option value={action.workflow}>{action.workflow.split('/').pop()}</option> : null}
            {runnable.map((item) => (
              <option key={item.path} value={item.path}>
                {item.name} · {item.path.split('/').pop()}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="act-ref">{t('delivery.field.ref')}</label>
          <SelectBox id="act-ref" className="select mono" value={action.ref ?? ''} onChange={(event) => onChange({ ...action, ref: event.target.value || null })}>
            <option value="">{t('flow.pipeline.defaultRef', { branch: options?.defaultBranch ?? '—' })}</option>
            {action.ref && options && !options.branches.includes(action.ref) && !options.tags.includes(action.ref) ? <option value={action.ref}>{action.ref}</option> : null}
            {options ? (
              <optgroup label={t('delivery.deploy.branches')}>
                {options.branches.map((branch) => (
                  <option key={`b:${branch}`} value={branch}>
                    {branch}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {options?.tags.length ? (
              <optgroup label={t('delivery.start.tags')}>
                {options.tags.map((tag) => (
                  <option key={`t:${tag}`} value={tag}>
                    {tag}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </SelectBox>
        </div>
      </div>
      {optionsError ? <Notice tone="crit">{errorText(optionsError)}</Notice> : null}
      {action.workflow ? <DispatchFields state={form} idPrefix="act-input" /> : null}
    </div>
  );
}
