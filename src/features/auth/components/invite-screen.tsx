'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN } from '@/core/auth/roles';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { Icon } from '@/shared/ui/icons';
import { Notice } from '@/shared/ui/primitives';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import { PasswordInput } from '@/shared/ui/password-input';

/**
 * Accepting an invitation: the address it was sent for, the role it gives, and the name
 * and password the new person chooses. Someone already signed in is told that accepting
 * signs them in as the new account instead.
 */
export function InviteScreen({
  token,
  brand,
  invitation,
  signedInAs,
}: {
  token: string;
  brand: BrandView;
  invitation: { email: string; name: string; role: Role; state: 'pending' | 'accepted' | 'revoked' | 'expired'; expiresAt: number } | null;
  signedInAs: string | null;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [name, setName] = useState(invitation?.name ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const usable = invitation?.state === 'pending';

  return (
    <main className="auth-page">
      <div className="auth-corner">
        <LanguageSwitch />
      </div>
      <form
        className="panel auth-card stack-lg"
        onSubmit={(event) => {
          event.preventDefault();
          if (password !== confirm) {
            setError('invite.error.mismatch');
            return;
          }
          start(async () => {
            setError(null);
            const response = await fetch(withBasePath('/api/invitations/accept'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, name, password }) });
            const result = (await response.json().catch(() => ({ error: 'invite.error.failed' }))) as { ok?: boolean; error?: string };
            if (result.ok) router.replace('/projects');
            else setError(result.error ?? 'invite.error.failed');
          });
        }}
      >
        <BrandLockup brand={brand} />
        <div className="stack" style={{ gap: 4 }}>
          <h2>{t('invite.title')}</h2>
          <p className="muted small">{usable ? t('invite.body', { email: invitation.email, role: t(`role.${invitation.role}`) }) : t('invite.unusable')}</p>
        </div>
        {!invitation ? <Notice tone="crit">{t('invite.error.invalid')}</Notice> : null}
        {invitation && !usable ? <Notice tone="warn">{t(`invite.error.${invitation.state}` as MessageKey)}</Notice> : null}
        {usable && signedInAs ? <Notice tone="warn">{t('invite.signedIn', { email: signedInAs })}</Notice> : null}
        {usable ? (
          <>
            <div className="field">
              <label htmlFor="invite-email">{t('auth.email')}</label>
              <input id="invite-email" className="input" value={invitation.email} readOnly />
            </div>
            <div className="field">
              <label htmlFor="invite-name">{t('auth.name')}</label>
              <input id="invite-name" className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required />
            </div>
            <div className="field">
              <label htmlFor="invite-password">{t('auth.password')}</label>
              <PasswordInput id="invite-password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={PASSWORD_MIN} />
              <span className="hint">{t('users.passwordHint', { min: PASSWORD_MIN })}</span>
            </div>
            <div className="field">
              <label htmlFor="invite-confirm">{t('invite.confirm')}</label>
              <PasswordInput id="invite-confirm" className="input" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" required />
            </div>
            <span className="xs faint">{t('invite.expires', { at: format.dateTime(invitation.expiresAt) })}</span>
            {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
            <button className="btn btn-primary" type="submit" disabled={pending}>
              {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={16} />}
              {t('invite.submit')}
            </button>
          </>
        ) : (
          <a className="btn" href={withBasePath('/login')}>
            {t('invite.toLogin')}
          </a>
        )}
      </form>
    </main>
  );
}
