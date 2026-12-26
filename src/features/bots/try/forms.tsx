'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { formFields } from '@/core/botflow/engine';
import type { FormField, StepOf } from '@/core/botflow/model';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';

export function CodeBox({ busy, onCode }: { busy: boolean; onCode: (code: string) => void }) {
  const t = useTranslator();
  const [code, setCode] = useState('');
  return (
    <form
      className="wa-code"
      onSubmit={(event) => {
        event.preventDefault();
        if (code.trim()) onCode(code.trim());
      }}
    >
      <span>{t('botflow.sim.verifyPage')}</span>
      <input className="input input-sm mono" inputMode="numeric" value={code} placeholder={t('botflow.verify.code')} aria-label={t('botflow.verify.code')} onChange={(event) => setCode(event.target.value)} />
      <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !code.trim()}>
        {t('botflow.verify.send')}
      </button>
    </form>
  );
}

export function FormBox({ step, onSend, onClose }: { step: StepOf<'form'> | null; onSend: (values: Record<string, unknown>) => void; onClose: () => void }) {
  const t = useTranslator();
  const [at, setAt] = useState(0);
  const screens = step?.screens.filter((screen) => screen.fields.length) ?? [];
  const screen = screens[at];
  const fields = step && screen ? formFields({ ...step, screens: [screen] }) : [];
  const last = at >= screens.length - 1;
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [raw, setRaw] = useState('{\n  "field": "value"\n}');
  const [wrong, setWrong] = useState(false);
  const set = (name: string, value: unknown) => setValues((before) => ({ ...before, [name]: value }));
  const missing = fields.some((field) => field.required && (field.type === 'consent' ? values[field.id] !== true : Array.isArray(values[field.id]) ? !(values[field.id] as string[]).length : !values[field.id]));
  const control = (field: FormField): ReactNode => {
    if (field.type === 'consent')
      return (
        <label className="check">
          <input type="checkbox" checked={values[field.id] === true} onChange={(event) => set(field.id, event.target.checked)} />
          {field.label}
        </label>
      );
    if (field.type === 'choice' || field.type === 'choices') {
      const chosen = field.type === 'choices' ? ((values[field.id] as string[] | undefined) ?? []) : [];
      return field.options.map((option) => (
        <label key={option.id} className="check">
          <input
            type={field.type === 'choice' ? 'radio' : 'checkbox'}
            name={field.id}
            checked={field.type === 'choice' ? values[field.id] === option.id : chosen.includes(option.id)}
            onChange={() => set(field.id, field.type === 'choice' ? option.id : chosen.includes(option.id) ? chosen.filter((item) => item !== option.id) : [...chosen, option.id])}
          />
          {option.label}
        </label>
      ));
    }
    const type = field.type === 'number' ? 'number' : field.type === 'email' ? 'email' : field.type === 'phone' ? 'tel' : field.type === 'date' ? 'date' : 'text';
    const value = String(values[field.id] ?? '');
    return field.type === 'paragraph' ? <textarea className="textarea is-text" rows={2} value={value} aria-label={field.label} onChange={(event) => set(field.id, event.target.value)} /> : <input className="input input-sm" type={type} value={value} aria-label={field.label} onChange={(event) => set(field.id, event.target.value)} />;
  };
  return (
    <form
      className="wa-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (fields.length) {
          if (missing) return;
          if (last) onSend(values);
          else setAt(at + 1);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
          onSend(parsed as Record<string, unknown>);
        } catch {
          setWrong(true);
        }
      }}
    >
      <div className="wa-form-head">
        {at > 0 ? (
          <button type="button" className="icon-btn" aria-label={t('botflow.sim.formBack')} onClick={() => setAt(at - 1)}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
          </button>
        ) : null}
        <b className="trunc">{screen?.title || t('botflow.sim.formTitle')}</b>
        {screens.length > 1 ? <small>{t('botflow.sim.formScreen', { number: at + 1, count: screens.length })}</small> : null}
        <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="wa-form-body">
        {screen?.text ? <p className="small">{screen.text}</p> : null}
        {fields.length ? (
          fields.map((field) => (
            <div key={field.id} className="field">
              {field.type === 'consent' ? null : (
                <span className="label">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
              )}
              {control(field)}
            </div>
          ))
        ) : (
          <div className="field">
            <span className="label">{t('botflow.sim.formJson')}</span>
            <textarea className="textarea" rows={5} value={raw} aria-invalid={wrong} aria-label={t('botflow.sim.formJson')} onChange={(event) => (setRaw(event.target.value), setWrong(false))} />
            {wrong ? <span className="error-text xs">{t('botflow.sim.formWrong')}</span> : null}
          </div>
        )}
      </div>
      <button type="submit" className="btn btn-sm btn-primary" disabled={fields.length > 0 && missing}>
        {screen?.button || t(last ? 'botflow.sim.sendForm' : 'botflow.sheet.word.next')}
      </button>
    </form>
  );
}

