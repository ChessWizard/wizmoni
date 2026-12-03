'use client';

import { useState, useTransition } from 'react';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import { createFirstOwner, signIn } from '../actions';

export function LoginScreen({ firstRun, brand }: { firstRun: boolean; brand: BrandView }) {
  const t = useTranslator();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    start(async () => {
      setError(null);
      const result = firstRun ? await createFirstOwner({ name, email, password }) : await signIn({ email, password });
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
          <input
            id="password"
            className="input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={firstRun ? 'new-password' : 'current-password'}
            required
          />
          {firstRun ? <span className="hint">{t('auth.passwordRule')}</span> : null}
        </div>
        {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
        <button className="btn btn-primary" type="submit" disabled={pending}>
          {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
          {firstRun ? t('auth.firstRun.submit') : t('auth.submit')}
        </button>
      </form>
    </main>
  );
}
