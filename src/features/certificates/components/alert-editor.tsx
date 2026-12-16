'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { ExpiryAlert, ExpirySteps } from '@/core/certs/types';
import { validateSteps } from '@/core/certs/types';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Segmented } from '@/shared/ui/interactive';

type Mode = ExpiryAlert['mode'];

const FIELDS = ['infoDays', 'warnDays', 'critDays', 'finalDays'] as const;

export function AlertEditor({
  value,
  defaults,
  slug,
  defaultsLabel,
  disabled,
  onSave,
}: {
  value: ExpiryAlert | null;
  defaults: ExpirySteps;
  slug: string;
  defaultsLabel: string;
  disabled: boolean;
  onSave: (alert: ExpiryAlert | null) => Promise<{ error?: string }>;
}) {
  const t = useTranslator();
  const [mode, setMode] = useState<Mode>(value?.mode ?? 'default');
  const [steps, setSteps] = useState<ExpirySteps>(value?.mode === 'custom' ? { infoDays: value.infoDays, warnDays: value.warnDays, critDays: value.critDays, finalDays: value.finalDays } : defaults);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; key: string } | null>(null);
  const [pending, start] = useTransition();
  const invalid = mode === 'custom' ? validateSteps(steps) : null;

  const save = () =>
    start(async () => {
      const alert: ExpiryAlert | null = mode === 'default' ? null : mode === 'off' ? { mode: 'off' } : { mode: 'custom', ...steps };
      const result = await onSave(alert);
      setMessage(result.error ? { tone: 'error', key: result.error } : { tone: 'ok', key: 'certs.alert.saved' });
    });

  return (
    <div className="stack">
      <Segmented<Mode>
        value={mode}
        onChange={(next) => {
          setMode(next);
          setMessage(null);
        }}
        options={[
          { value: 'default', label: t('certs.alert.mode.default') },
          { value: 'custom', label: t('certs.alert.mode.custom') },
          { value: 'off', label: t('certs.alert.mode.off') },
        ]}
      />
      {mode === 'default' ? <p className="small muted">{defaultsLabel}</p> : null}
      {mode === 'off' ? <p className="small muted">{t('certs.alert.offBody')}</p> : null}
      {mode === 'custom' ? (
        <div className="grid cols-4 cert-steps">
          {FIELDS.map((field) => (
            <div className="field" key={field}>
              <label htmlFor={`cert-step-${field}`}>{t(`certs.alert.${field}` as MessageKey)}</label>
              <input
                id={`cert-step-${field}`}
                className="input"
                type="number"
                min={0}
                max={3650}
                step={1}
                value={steps[field]}
                disabled={disabled}
                onChange={(event) => setSteps({ ...steps, [field]: Number(event.target.value) })}
              />
            </div>
          ))}
        </div>
      ) : null}
      {invalid ? <div className="error-text small">{t(invalid as MessageKey)}</div> : null}
      <p className="xs faint">
        {t('certs.alert.routing')} <Link href={`/p/${slug}/notifications`}>{t('certs.alert.notifications')}</Link> · <Link href={`/p/${slug}/insights?tab=rules`}>{t('certs.alert.rules')}</Link>
      </p>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={disabled || pending || Boolean(invalid)} onClick={save}>
          {t('certs.alert.save')}
        </button>
        {message ? <span className={message.tone === 'error' ? 'error-text small' : 'small muted'}>{t(message.key as MessageKey)}</span> : null}
      </div>
    </div>
  );
}
