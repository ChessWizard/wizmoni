'use client';

import { useState, useTransition } from 'react';
import { SECRET_NAME } from '@/core/botflow/model';
import type { FlowSecretView } from '@/services/bots/flows';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal } from '@/shared/ui/interactive';
import type { FormResult } from '@/features/settings/actions';
import { FormResultLine } from '@/features/settings/components/form-result';
import { deleteFlowSecretAction, saveFlowSecretAction } from '../flow-actions';

export function FlowSecrets({ open, botId, secrets, onClose }: { open: boolean; botId: string; secrets: readonly (FlowSecretView | { name: string; updatedAt: number | null })[]; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const known = secrets.some((secret) => secret.name === name);
  const wrong = name !== '' && !SECRET_NAME.test(name);
  return (
    <Modal open={open} onClose={onClose} title={t('botflow.secrets.title')}>
      <div className="stack">
        <p className="small muted">{t('botflow.secrets.lede')}</p>
        {secrets.length ? (
          <ul className="bf-secrets">
            {secrets.map((secret) => (
              <li key={secret.name}>
                <Icon name="key" size={14} />
                <code>{`{{secret.${secret.name}}}`}</code>
                {secret.updatedAt ? <span className="faint xs">{t('botflow.secrets.updated', { ago: format.ago(secret.updatedAt) })}</span> : null}
                <span className="row">
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => (setName(secret.name), setValue(''), setResult(null))}>
                    {t('botflow.secrets.replace')}
                  </button>
                  <ConfirmButton small variant="ghost" icon="trash" label={t('common.delete')} title={t('botflow.secrets.deleteTitle', { name: secret.name })} body={t('botflow.secrets.deleteBody')} confirmLabel={t('common.delete')} onConfirm={async () => setResult(await deleteFlowSecretAction(botId, secret.name))} />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            start(async () => {
              const saved = await saveFlowSecretAction(botId, name, value);
              setResult(saved);
              if (saved && 'ok' in saved) {
                setName('');
                setValue('');
              }
            });
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="flow-secret-name">{t('botflow.secrets.name')}</label>
              <input id="flow-secret-name" className="input mono" value={name} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder="api_token" aria-invalid={wrong} onChange={(event) => setName(event.target.value.trim().slice(0, 40))} />
              {wrong ? <span className="error-text xs">{t('botflow.error.secretName')}</span> : null}
            </div>
            <div className="field">
              <label htmlFor="flow-secret-value">{t('botflow.secrets.value')}</label>
              <input id="flow-secret-value" className="input mono" type="password" value={value} autoComplete="new-password" onChange={(event) => setValue(event.target.value)} />
            </div>
          </div>
          <div className="row wrap spread">
            <span className="hint">{known ? t('botflow.secrets.replaces') : t('botflow.secrets.hint')}</span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending || !name || wrong || !value.trim()}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
              {t(known ? 'botflow.secrets.replace' : 'botflow.secrets.add')}
            </button>
          </div>
          <FormResultLine result={result} />
        </form>
      </div>
    </Modal>
  );
}
