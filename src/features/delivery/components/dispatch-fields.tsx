'use client';

import { useEffect, useMemo, useState } from 'react';
import type { DispatchField, InputProblem } from '@/core/delivery/dispatch';
import { checkInputs } from '@/core/delivery/dispatch';
import { inputsText, parseInputs } from '@/core/delivery/model';
import type { DispatchFormView } from '@/services/delivery/dispatch';
import { useTranslator } from '@/shared/i18n/provider';
import { Notice } from '@/shared/ui/primitives';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { dispatchFormAction } from '../actions';
import { useErrorText } from './delivery-parts';

export interface DispatchFormState {
  form: DispatchFormView | null;
  loading: boolean;
  error: { key: string; detail: string | null } | null;
  values: Record<string, string>;
  setValue: (name: string, value: string) => void;
  raw: string;
  setRaw: (text: string) => void;
  problems: InputProblem[];
  inputs: Record<string, string> | null;
  ready: boolean;
}

export function useDispatchForm(projectId: string, request: { repositoryId: string; workflow: string | null; ref: string; linkId?: string | null } | null, seed?: Record<string, string>): DispatchFormState {
  const [loaded, setLoaded] = useState<{ key: string; form: DispatchFormView | null; error: { key: string; detail: string | null } | null } | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [raw, setRaw] = useState(seed ? inputsText(seed) : '');
  const [seeded] = useState(seed ?? null);
  const repositoryId = request?.repositoryId ?? '';
  const workflow = request?.workflow ?? '';
  const ref = request?.ref ?? '';
  const linkId = request?.linkId ?? null;
  const key = repositoryId && workflow ? JSON.stringify([repositoryId, workflow, ref, linkId]) : null;

  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = window.setTimeout(() => {
      dispatchFormAction(projectId, { repositoryId, workflow, ref: ref || null, linkId })
        .then((result) => {
          if (!live) return;
          if ('error' in result) {
            setLoaded({ key, form: null, error: { key: result.error, detail: result.detail ?? null } });
            return;
          }
          setLoaded({ key, form: result, error: null });
          setValues((current) => {
            const next: Record<string, string> = {};
            if (result.spec.state === 'ok') for (const field of result.spec.fields) next[field.name] = current[field.name] ?? seeded?.[field.name] ?? result.values[field.name] ?? '';
            return next;
          });
          setRaw((current) => current || inputsText(result.values));
        })
        .catch(() => {
          if (live) setLoaded({ key, form: null, error: { key: 'delivery.error.unreachable', detail: null } });
        });
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [projectId, key, repositoryId, workflow, ref, linkId, seeded]);

  const current = key && loaded?.key === key ? loaded : null;
  const form = current?.form ?? null;
  const error = current?.error ?? null;
  const loading = Boolean(key) && !current;

  const checked = useMemo(() => {
    if (!form || form.spec.state === 'none') return { inputs: null, problems: [] as InputProblem[] };
    if (form.spec.state === 'invalid') return { inputs: parseInputs(raw), problems: [] as InputProblem[] };
    return checkInputs(form.spec.fields, values, form.environments);
  }, [form, values, raw]);

  return {
    form,
    loading,
    error,
    values,
    setValue: (name, value) => setValues((current) => ({ ...current, [name]: value })),
    raw,
    setRaw,
    problems: checked.problems,
    inputs: checked.inputs,
    ready: Boolean(form && form.spec.state !== 'none' && checked.inputs && !checked.problems.length && !loading),
  };
}

function FieldControl({ field, id, value, environments, onChange }: { field: DispatchField; id: string; value: string; environments: string[] | null; onChange: (value: string) => void }) {
  const t = useTranslator();
  if (field.type === 'boolean') {
    return (
      <label className="check">
        <input id={id} type="checkbox" checked={value === 'true'} onChange={(event) => onChange(event.target.checked ? 'true' : 'false')} />
        {value === 'true' ? t('delivery.dispatch.on') : t('delivery.dispatch.off')}
      </label>
    );
  }
  if (field.type === 'choice' && field.options.length) {
    return (
      <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value)}>
        {!field.required || !value ? <option value="">{field.default !== null ? t('delivery.dispatch.useDefault', { value: field.default }) : t('delivery.dispatch.choose')}</option> : null}
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </SelectBox>
    );
  }
  if (field.type === 'environment' && environments?.length) {
    return (
      <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{field.default !== null ? t('delivery.dispatch.useDefault', { value: field.default }) : t('delivery.dispatch.choose')}</option>
        {environments.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </SelectBox>
    );
  }
  return <input id={id} className="input mono" type={field.type === 'number' ? 'number' : 'text'} value={value} maxLength={1000} placeholder={field.default ?? ''} onChange={(event) => onChange(event.target.value)} />;
}

export function DispatchFields({ state, idPrefix }: { state: DispatchFormState; idPrefix: string }) {
  const t = useTranslator();
  const errorText = useErrorText();
  const { form } = state;
  if (state.error) return <Notice tone="crit">{errorText(state.error.key, state.error.detail)}</Notice>;
  if (!form) return state.loading ? <InlineSkeleton lines={2} /> : null;
  if (form.spec.state === 'none') return <Notice tone="warn">{t('delivery.dispatch.noDispatch', { file: form.workflow.file, ref: form.ref })}</Notice>;
  if (form.spec.state === 'invalid') {
    return (
      <div className="field">
        <Notice tone="warn">{t('delivery.dispatch.unreadable', { file: form.workflow.file })}</Notice>
        <label htmlFor={`${idPrefix}-raw`}>{t('delivery.field.inputs')}</label>
        <textarea id={`${idPrefix}-raw`} className="input mono" rows={4} value={state.raw} maxLength={20000} onChange={(event) => state.setRaw(event.target.value)} placeholder={'image_tag=v1.42.0\ndry_run=false'} />
        {!state.inputs ? <span className="error-text xs">{t('delivery.error.inputs')}</span> : null}
      </div>
    );
  }
  const problemOf = (name: string) => state.problems.find((problem) => problem.input === name) ?? null;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <span className="eyebrow">{t('delivery.dispatch.inputs', { file: form.workflow.file, ref: form.ref })}</span>
      {form.spec.fields.length ? (
        <div className="form-grid">
          {form.spec.fields.map((field) => {
            const id = `${idPrefix}-${field.name}`;
            const problem = problemOf(field.name);
            return (
              <div key={field.name} className="field">
                <label htmlFor={id} className="mono small">
                  {field.name}
                  {field.required ? <span className="error-text"> *</span> : null}
                  <span className="xs faint"> · {t(`delivery.dispatch.type.${field.type}`)}</span>
                </label>
                <FieldControl field={field} id={id} value={state.values[field.name] ?? ''} environments={form.environments} onChange={(value) => state.setValue(field.name, value)} />
                {field.description ? <span className="hint">{field.description}</span> : null}
                {problem ? <span className="error-text xs">{t(problem.key, { input: problem.input })}</span> : null}
              </div>
            );
          })}
        </div>
      ) : (
        <span className="small muted">{t('delivery.dispatch.noInputs')}</span>
      )}
      {form.ignored.length ? <span className="hint">{t('delivery.dispatch.ignored', { keys: form.ignored.join(', ') })}</span> : null}
    </div>
  );
}
