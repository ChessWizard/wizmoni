'use client';

import type { ReactNode } from 'react';
import { useState, useTransition } from 'react';
import { useTranslator } from '@/shared/i18n/provider';
import { DialogButtons, Modal } from '@/shared/ui/interactive';
import type { FormResult } from '../actions';
import { FormResultLine } from './form-result';

export interface ConnectionProps {
  projectId: string;
  title: string;
  onClose: () => void;
}

/** The dialog every connection form shares: it saves, shows what went wrong, and closes once the connection is stored. */
export function ConnectionDialog({ title, onClose, save, children }: { title: string; onClose: () => void; save: () => Promise<FormResult>; children: ReactNode }) {
  const t = useTranslator();
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal open onClose={onClose} title={title} size="lg" footer={<DialogButtons form="connection-form" onCancel={onClose} pending={pending} icon="plus" label={t('connection.add')} />}>
      <form
        id="connection-form"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await save();
            setResult(outcome ?? null);
            if (outcome && 'ok' in outcome) onClose();
          });
        }}
      >
        <div className="form-grid">{children}</div>
        <FormResultLine result={result} />
      </form>
    </Modal>
  );
}

export function TextField({ id, label, value, onChange, hint, mono = true, required, full, list, type = 'text', placeholder }: { id: string; label: string; value: string; onChange: (value: string) => void; hint?: ReactNode; mono?: boolean; required?: boolean; full?: boolean; list?: readonly string[]; type?: 'text' | 'password'; placeholder?: string }) {
  return (
    <div className={full ? 'field full' : 'field'}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} className={mono ? 'input mono' : 'input'} value={value} onChange={(event) => onChange(event.target.value)} required={required} autoComplete={type === 'password' ? 'new-password' : 'off'} spellCheck={false} list={list ? `${id}-list` : undefined} placeholder={placeholder} />
      {list ? (
        <datalist id={`${id}-list`}>
          {list.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      ) : null}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function KeyText({ id, label, value, onChange, hint, rows = 3, required }: { id: string; label: string; value: string; onChange: (value: string) => void; hint?: ReactNode; rows?: number; required?: boolean }) {
  return (
    <div className="field full">
      <label htmlFor={id}>{label}</label>
      <textarea id={id} className="textarea mono" rows={rows} value={value} onChange={(event) => onChange(event.target.value)} spellCheck={false} autoComplete="off" required={required} />
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}
