'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN, ROLES, canAssign } from '@/core/auth/roles';
import { useTranslator } from '@/shared/i18n/provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { BASE_PATH } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';
import type { FormResult } from '../actions';
import { addUserAction, createInvitationAction, revokeInvitationAction } from '../actions';
import { FormResultLine } from './form-result';

export interface InvitationRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  state: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdAt: number;
  expiresAt: number;
}

function RoleField({ id, role, options, onChange }: { id: string; role: Role; options: readonly Role[]; onChange: (role: Role) => void }) {
  const t = useTranslator();
  return (
    <div className="field full">
      <label htmlFor={id}>{t('users.role')}</label>
      <SelectBox id={id} className="select" value={role} onChange={(event) => onChange(event.target.value as Role)}>
        {options.map((option) => (
          <option key={option} value={option}>
            {t(`role.${option}`)}
          </option>
        ))}
      </SelectBox>
      <span className="hint">{t(`claims.roleHint.${role}`)}</span>
    </div>
  );
}

export function AddPersonDialog({ me, origin, open, onClose }: { me: { role: Role }; origin: string | null; open: boolean; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const assignable = ROLES.filter((role) => canAssign(me.role, role));
  const [way, setWay] = useState<'invite' | 'password'>('invite');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>(assignable.includes('VIEWER') ? 'VIEWER' : assignable[0]);
  const [password, setPassword] = useState('');
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const browserOrigin = useSyncExternalStore(
    () => () => undefined,
    () => `${window.location.origin}${BASE_PATH}`,
    () => '',
  );
  const clear = () => {
    setEmail('');
    setName('');
    setPassword('');
  };
  const submit = () =>
    start(async () => {
      setResult(null);
      if (way === 'invite') {
        const done = await createInvitationAction({ email, name: name || undefined, role });
        if ('error' in done) return setResult({ error: done.error });
        setLink({ url: `${origin ?? browserOrigin}/invite/${done.token}`, expiresAt: done.expiresAt });
      } else {
        const done = await addUserAction({ email, name, role, password });
        setResult(done ?? null);
        if (!done || 'error' in done) return;
      }
      clear();
      router.refresh();
    });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('people.add.title')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.close')}
          </button>
          <button type="submit" form="people-add" className="btn btn-primary" disabled={pending}>
            <Icon name={way === 'invite' ? 'send' : 'plus'} size={14} />
            {way === 'invite' ? t('invite.create') : t('users.add')}
          </button>
        </>
      }
    >
      <form
        id="people-add"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Segmented
          value={way}
          onChange={(next) => {
            setWay(next);
            setResult(null);
            setLink(null);
          }}
          options={[
            { value: 'invite', label: t('people.add.invite') },
            { value: 'password', label: t('people.add.password') },
          ]}
        />
        <p className="small muted">{way === 'invite' ? t('invite.lede') : t('people.add.passwordHint')}</p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="add-email">{t('users.email')}</label>
            <input id="add-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="add-name">{way === 'invite' ? t('invite.nameOptional') : t('users.name')}</label>
            <input id="add-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required={way === 'password'} />
          </div>
          <RoleField id="add-role" role={role} options={assignable} onChange={setRole} />
          {way === 'password' ? (
            <div className="field full">
              <label htmlFor="add-password">{t('users.password')}</label>
              <PasswordInput id="add-password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
              <span className="hint">{t('users.passwordHint', { min: PASSWORD_MIN })}</span>
            </div>
          ) : null}
        </div>
        <FormResultLine result={result} />
        {link ? (
          <div className="notice ok stack" style={{ gap: 8 }}>
            <b className="small">{t('invite.linkReady')}</b>
            <div className="command">
              <pre className="mono">{link.url}</pre>
              <CopyButton text={link.url} />
            </div>
            <span className="xs">{t('invite.linkHint', { at: format.dateTime(link.expiresAt) })}</span>
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

export function InvitationList({ invitations, me }: { invitations: InvitationRow[]; me: { role: Role } }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const waiting = invitations.filter((item) => item.state === 'pending');
  const shown = all ? invitations : waiting;
  const tone = { pending: 'info', accepted: 'ok', revoked: 'muted', expired: 'warn' } as const;
  if (!invitations.length) return null;
  return (
    <div className="people-invites">
      <div className="row spread">
        <span className="eyebrow">{t('invite.panel')}</span>
        {invitations.length > waiting.length ? (
          <button type="button" className="link-btn" onClick={() => setAll((value) => !value)}>
            {all ? t('people.invites.waiting') : t('people.invites.all')}
          </button>
        ) : null}
      </div>
      {shown.length ? (
        <ul>
          {shown.map((item) => (
            <li key={item.id}>
              <div className="people-invite-text">
                <span className="truncate small">{item.name ? `${item.name} · ${item.email}` : item.email}</span>
                <span className="xs muted">
                  {t(`role.${item.role}`)} · {item.state === 'pending' ? t('invite.expires', { at: format.dateTime(item.expiresAt) }) : <Chip tone={tone[item.state]}>{t(`invite.state.${item.state}`)}</Chip>}
                </span>
              </div>
              {item.state === 'pending' && canAssign(me.role, item.role) ? (
                <button
                  type="button"
                  className="icon-btn"
                  title={t('invite.revoke')}
                  aria-label={t('invite.revoke')}
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const done = await revokeInvitationAction(item.id);
                      setError(done && 'error' in done ? done.error : null);
                      router.refresh();
                    })
                  }
                >
                  <Icon name="x" size={14} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <span className="xs faint">{t('people.invites.none')}</span>
      )}
      {error ? <span className="error-text xs">{t(error as MessageKey)}</span> : null}
    </div>
  );
}
