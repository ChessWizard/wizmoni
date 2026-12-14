'use client';

import { useState, useTransition } from 'react';
import type { MailView } from '@/services/mail/settings';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import { saveMailAction, testMailAction } from '../mail-actions';
import { FormResultLine } from './form-result';
import { PasswordInput } from '@/shared/ui/password-input';

type Security = 'tls' | 'starttls' | 'none';
const DEFAULT_PORT: Record<Security, number> = { tls: 465, starttls: 587, none: 25 };

export function MailPanel({ initial }: { initial: MailView }) {
  const t = useTranslator();
  const [host, setHost] = useState(initial.host);
  const [port, setPort] = useState(initial.port);
  const [security, setSecurity] = useState<Security>(initial.security);
  const [user, setUser] = useState(initial.user);
  const [password, setPassword] = useState('');
  const [clearPassword, setClearPassword] = useState(false);
  const [from, setFrom] = useState(initial.from);
  const [fromName, setFromName] = useState(initial.fromName);
  const [rejectUnauthorized, setRejectUnauthorized] = useState(initial.rejectUnauthorized);
  const [result, setResult] = useState<FormResult | null>(null);
  const [testResult, setTestResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const save = () =>
    start(async () => {
      setTestResult(null);
      setResult(await saveMailAction({ host, port, security, user, password: clearPassword ? '' : password ? password : null, from, fromName, rejectUnauthorized }));
      setPassword('');
    });
  return (
    <Panel title={t('mail.title')} icon="send" actions={<Chip tone={initial.configured ? 'ok' : 'muted'}>{initial.configured ? t('mail.ready') : t('mail.notReady')}</Chip>}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className="small muted">{t('mail.lede')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="mail-host">{t('mail.field.host')}</label>
            <input id="mail-host" className="input mono" value={host} onChange={(event) => setHost(event.target.value)} placeholder="smtp.example.com" autoComplete="off" spellCheck={false} />
          </div>
          <div className="field">
            <span className="label">{t('mail.field.security')}</span>
            <Segmented<Security>
              value={security}
              onChange={(value) => {
                if (port === DEFAULT_PORT[security]) setPort(DEFAULT_PORT[value]);
                setSecurity(value);
              }}
              options={[
                { value: 'starttls', label: 'STARTTLS' },
                { value: 'tls', label: 'TLS' },
                { value: 'none', label: t('mail.security.none') },
              ]}
            />
            <span className="hint">{t(`mail.security.${security}Hint`)}</span>
          </div>
          <div className="field">
            <label htmlFor="mail-port">{t('mail.field.port')}</label>
            <input id="mail-port" className="input" type="number" min={1} max={65535} value={port} onChange={(event) => setPort(Math.max(1, Math.min(65535, Number(event.target.value) || 1)))} />
          </div>
          <div className="field">
            <label htmlFor="mail-user">{t('mail.field.user')}</label>
            <input id="mail-user" className="input mono" value={user} onChange={(event) => setUser(event.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor="mail-password">{t('mail.field.password')}</label>
            <PasswordInput id="mail-password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" disabled={clearPassword} placeholder={initial.hasPassword ? t('channel.keepSecret') : ''} />
            {initial.hasPassword ? (
              <label className="check small">
                <input type="checkbox" checked={clearPassword} onChange={(event) => setClearPassword(event.target.checked)} />
                {t('mail.clearPassword')}
              </label>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="mail-from">{t('mail.field.from')}</label>
            <input id="mail-from" className="input mono" type="email" value={from} onChange={(event) => setFrom(event.target.value)} placeholder="wizmoni@example.com" />
          </div>
          <div className="field">
            <label htmlFor="mail-from-name">{t('mail.field.fromName')}</label>
            <input id="mail-from-name" className="input" value={fromName} onChange={(event) => setFromName(event.target.value)} maxLength={120} />
          </div>
          <div className="field">
            <span className="label">{t('mail.field.certificate')}</span>
            <label className="check">
              <input type="checkbox" checked={rejectUnauthorized} onChange={(event) => setRejectUnauthorized(event.target.checked)} />
              {t('mail.field.verify')}
            </label>
            <span className="hint">{t('mail.field.verifyHint')}</span>
          </div>
        </div>
        <div className="row wrap">
          <button type="submit" className="btn btn-primary" disabled={pending}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('common.save')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={pending || !initial.configured}
            title={initial.configured ? undefined : t('mail.saveFirst')}
            onClick={() =>
              start(async () => {
                setTestResult(null);
                setTestResult(await testMailAction());
              })
            }
          >
            <Icon name="zap" size={14} />
            {t('mail.test.send')}
          </button>
        </div>
        <FormResultLine result={result} />
        <FormResultLine result={testResult} />
        <div className="notice small">{t('mail.usedFor')}</div>
      </form>
    </Panel>
  );
}
