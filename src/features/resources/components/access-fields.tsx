'use client';

import type { ReactNode } from 'react';
import type { HttpAuthConfig, TlsConfig } from '@/core/resources/kinds';
import { useTranslator } from '@/shared/i18n/provider';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

/** A secret input that never shows what is stored: empty keeps it, typing replaces it. */
export function SecretInput({
  id,
  label,
  value,
  stored,
  onChange,
  multiline,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  stored: boolean;
  onChange: (value: string) => void;
  multiline?: boolean;
  hint?: ReactNode;
}) {
  const t = useTranslator();
  const placeholder = stored ? t('form.secretStored') : '';
  return (
    <div className={multiline ? 'field full' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea id={id} className="textarea" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} />
      ) : (
        <PasswordInput id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} autoComplete="off" />
      )}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

/** A private CA, a client certificate for mutual TLS and its key, the expected server name, and skipping verification for a test bench. */
export function TlsFields({
  prefix,
  value,
  onChange,
  keyValue,
  keyStored,
  onKey,
}: {
  prefix: string;
  value: TlsConfig;
  onChange: (value: TlsConfig) => void;
  keyValue: string;
  keyStored: boolean;
  onKey: (value: string) => void;
}) {
  const t = useTranslator();
  return (
    <>
      <div className="field full">
        <label htmlFor={`${prefix}-ca`}>{t('access.tls.ca')}</label>
        <textarea id={`${prefix}-ca`} className="textarea" value={value.ca} onChange={(event) => onChange({ ...value, ca: event.target.value })} placeholder="-----BEGIN CERTIFICATE-----" spellCheck={false} />
        <span className="hint">{t('access.tls.caHint')}</span>
      </div>
      <div className="field full">
        <label htmlFor={`${prefix}-cert`}>{t('access.tls.cert')}</label>
        <textarea id={`${prefix}-cert`} className="textarea" value={value.cert} onChange={(event) => onChange({ ...value, cert: event.target.value })} placeholder="-----BEGIN CERTIFICATE-----" spellCheck={false} />
      </div>
      <SecretInput id={`${prefix}-key`} label={t('access.tls.key')} value={keyValue} stored={keyStored} onChange={onKey} multiline hint={t('access.tls.keyHint')} />
      <div className="field">
        <label htmlFor={`${prefix}-sni`}>{t('access.tls.serverName')}</label>
        <input id={`${prefix}-sni`} className="input mono" value={value.serverName} onChange={(event) => onChange({ ...value, serverName: event.target.value })} />
      </div>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={value.insecure} onChange={(event) => onChange({ ...value, insecure: event.target.checked })} />
          {t('access.tls.insecure')}
        </label>
        <span className="hint">{t('access.tls.insecureHint')}</span>
      </div>
    </>
  );
}

/** Basic, bearer or a named header, the way a reverse proxy or an API asks for it. */
export function HttpAuthFields({
  prefix,
  value,
  onChange,
  secret,
  stored,
  onSecret,
}: {
  prefix: string;
  value: HttpAuthConfig;
  onChange: (value: HttpAuthConfig) => void;
  secret: { password: string; token: string; header: string };
  stored: { password: boolean; token: boolean; header: boolean };
  onSecret: (field: 'password' | 'token' | 'header', value: string) => void;
}) {
  const t = useTranslator();
  return (
    <>
      <div className="field">
        <label htmlFor={`${prefix}-auth`}>{t('access.auth')}</label>
        <SelectBox id={`${prefix}-auth`} className="select" value={value.mode} onChange={(event) => onChange({ ...value, mode: event.target.value as HttpAuthConfig['mode'] })}>
          <option value="none">{t('access.auth.none')}</option>
          <option value="basic">{t('access.auth.basic')}</option>
          <option value="bearer">{t('access.auth.bearer')}</option>
          <option value="header">{t('access.auth.header')}</option>
        </SelectBox>
      </div>
      {value.mode === 'basic' ? (
        <>
          <div className="field">
            <label htmlFor={`${prefix}-user`}>{t('access.auth.username')}</label>
            <input id={`${prefix}-user`} className="input" value={value.username} onChange={(event) => onChange({ ...value, username: event.target.value })} autoComplete="off" />
          </div>
          <SecretInput id={`${prefix}-pass`} label={t('access.auth.password')} value={secret.password} stored={stored.password} onChange={(text) => onSecret('password', text)} />
        </>
      ) : null}
      {value.mode === 'bearer' ? <SecretInput id={`${prefix}-token`} label={t('access.auth.token')} value={secret.token} stored={stored.token} onChange={(text) => onSecret('token', text)} /> : null}
      {value.mode === 'header' ? (
        <>
          <div className="field">
            <label htmlFor={`${prefix}-hname`}>{t('access.auth.headerName')}</label>
            <input id={`${prefix}-hname`} className="input mono" value={value.headerName} onChange={(event) => onChange({ ...value, headerName: event.target.value })} placeholder="X-Api-Key" />
          </div>
          <SecretInput id={`${prefix}-hvalue`} label={t('access.auth.headerValue')} value={secret.header} stored={stored.header} onChange={(text) => onSecret('header', text)} />
        </>
      ) : null}
    </>
  );
}

/** A collapsed group for settings most people never need, open when something in it is set. */
export function Advanced({ title, open, children }: { title: string; open: boolean; children: ReactNode }) {
  return (
    <details className="advanced" open={open}>
      <summary>{title}</summary>
      <div className="form-grid">{children}</div>
    </details>
  );
}

export function RemotePlaceField({ label, name, unit }: { label: string; name: string; unit?: boolean }) {
  const t = useTranslator();
  return (
    <div className="field full">
      <span className="label">{label}</span>
      <span>{t(unit ? 'remote.place.unit' : 'remote.place.container', { name })}</span>
      <span className="hint">{t('remote.place.fixed')}</span>
    </div>
  );
}
