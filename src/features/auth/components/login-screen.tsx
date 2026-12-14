'use client';

import { useState, useTransition } from 'react';
import type { MessageKey } from '@/shared/i18n/translate';
import { withBasePath } from '@/shared/lib/base-path';
import { useTranslator } from '@/shared/i18n/provider';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import { createFirstOwner, signIn } from '../actions';
import { PasswordInput } from '@/shared/ui/password-input';

export interface LoginSso {
  enabled: boolean;
  provider: 'google' | 'oidc';
  label: string;
  passwordLogin: 'all' | 'owner';
}

export function LoginScreen({ firstRun, brand, sso, initialError = null, next = null }: { firstRun: boolean; brand: BrandView; sso?: LoginSso; initialError?: string | null; next?: string | null }) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(initialError);
  const single = !firstRun && sso?.enabled;
  const [pending, start] = useTransition();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    start(async () => {
      setError(null);
      const result = firstRun ? await createFirstOwner({ name, email, password }) : await signIn({ email, password, next });
      if (result?.error) setError(result.error);
    });
  };

  return (
    <main className="auth-page">
      <div className="auth-corner">
        <LanguageSwitch />
      </div>
      <form className="panel auth-card stack-lg" onSubmit={submit}>
        <BrandLockup brand={brand} tagline={brand.description ?? t('auth.tagline')} />
        <div className="stack" style={{ gap: 4 }}>
          <h2>{firstRun ? t('auth.firstRun.title') : t('auth.title')}</h2>
          <p className="muted small">{firstRun ? t('auth.firstRun.body') : t('auth.body')}</p>
        </div>
        {firstRun ? (
          <div className="field">
            <label htmlFor="name">{t('auth.name')}</label>
            <input id="name" className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="email">{t('auth.email')}</label>
          <input id="email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
        </div>
        <div className="field">
          <label htmlFor="password">{t('auth.password')}</label>
          <PasswordInput
            id="password"
            className="input"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={firstRun ? 'new-password' : 'current-password'}
            required
          />
          {firstRun ? <span className="hint">{t('auth.passwordRule')}</span> : null}
        </div>
        {single ? (
          <a className="btn btn-primary" href={withBasePath(next ? `/api/auth/sso/start?next=${encodeURIComponent(next)}` : '/api/auth/sso/start')}>
            <Icon name={sso.provider === 'google' ? 'globe' : 'key'} size={14} />
            {sso.label || (sso.provider === 'google' ? t('sso.signInGoogle') : t('sso.signIn'))}
          </a>
        ) : null}
        {single ? <div className="xs faint" style={{ textAlign: 'center' }}>{sso.passwordLogin === 'owner' ? t('sso.ownerOnly') : t('sso.orPassword')}</div> : null}
        {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
        <button className={single ? 'btn' : 'btn btn-primary'} type="submit" disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
          {firstRun ? t('auth.firstRun.submit') : t('auth.submit')}
        </button>
      </form>
    </main>
  );
}
