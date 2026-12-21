'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import type { Role } from '@/core/auth/roles';
import { canAssign, PASSWORD_MIN, ROLES } from '@/core/auth/roles';
import type { ScopesInput } from '@/core/claude/scopes';
import type { StorageStatus } from '@/services/metrics/maintenance';
import { LOCALES } from '@/shared/i18n/config';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { BASE_PATH, withBasePath } from '@/shared/lib/base-path';
import { useFormat } from '@/shared/lib/format';
import type { ThemeChoice } from '@/shared/lib/preferences';
import { applyTheme, setPreferenceCookie } from '@/shared/lib/preferences';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { DropField } from '@/shared/ui/drop-field';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Segmented } from '@/shared/ui/interactive';
import { Chip, Kv, PageHead, Panel } from '@/shared/ui/primitives';
import type { MessageKey } from '@/shared/i18n/translate';
import type { FormResult } from '../actions';
import type { SettingsTab } from '../tabs';
import type { SecuritySettingsData } from './security-panel';
import { SecurityPanel } from './security-panel';
import {
  addUserAction,
  changePasswordAction,
  createInvitationAction,
  resetPasswordAction,
  revokeInvitationAction,
  saveBrandingAction,
  saveConsoleAction,
  saveRetentionAction,
  setUserDisabledAction,
  setUserRoleAction,
} from '../actions';
import type { MachineRow } from '@/features/agents/components/machines-panel';
import { MachinesPanel } from '@/features/agents/components/machines-panel';
import type { AssistantReadiness } from './assistant-panel';
import { AssistantPanel } from './assistant-panel';
import { SearchPanel } from './search-panel';
import type { SearchView } from '@/services/knowledge/view';
import { FormResultLine } from './form-result';
import { StoragePanel } from './storage-panel';
import type { MailView } from '@/services/mail/settings';
import { MailPanel } from './mail-panel';
import { TabNav } from '@/shared/ui/tab-nav';
import type { ProjectRole } from '@/core/auth/access';
import type { ClaimOverrides } from '@/core/auth/claims';
import type { AssistantOverrides } from '@/core/claude/access';
import type { AccessCatalog } from './roles-panel';
import { AssistantRolesPanel, RolesPanel, UserAccessDialog } from './roles-panel';
import { PasswordInput } from '@/shared/ui/password-input';
import { SelectBox } from '@/shared/ui/select-box';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  disabled: boolean;
  lastLoginAt: number | null;
  claims: ClaimOverrides;
  assistant: AssistantOverrides;
  projects: { slug: string; role: ProjectRole }[];
}

function useForm() {
  const [result, setResult] = useState<FormResult | null>(null);
  const [pending, start] = useTransition();
  const submit = (action: () => Promise<FormResult>) => start(async () => setResult((await action()) ?? null));
  return { result, pending, submit };
}

function GeneralPanel({ retention, general, canConfigure }: { retention: { notificationDays: number }; general: { targetUtilization: number }; canConfigure: boolean }) {
  const t = useTranslator();
  const [notificationDays, setNotificationDays] = useState(retention.notificationDays);
  const [target, setTarget] = useState(Math.round(general.targetUtilization * 100));
  const form = useForm();
  return (
    <Panel title={t('settings.defaults')} icon="settings">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          form.submit(async () => {
            const first = await saveRetentionAction({ notificationDays });
            if (first && 'error' in first) return first;
            return saveConsoleAction({ targetUtilization: target / 100 });
          });
        }}
      >
        <fieldset disabled={!canConfigure} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="set-notifs">{t('settings.notificationDays')}</label>
              <input id="set-notifs" className="input" type="number" min={1} max={365} value={notificationDays} onChange={(event) => setNotificationDays(Number(event.target.value))} />
            </div>
            <div className="field full">
              <label htmlFor="set-target">{t('settings.targetUtilization', { pct: target })}</label>
              <input id="set-target" type="range" min={10} max={100} step={5} value={target} onChange={(event) => setTarget(Number(event.target.value))} />
              <span className="hint">{t('settings.targetUtilizationHint')}</span>
            </div>
          </div>
        </fieldset>
        <FormResultLine result={form.result} />
        {canConfigure ? (
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={form.pending}>
              <Icon name="check" size={16} />
              {t('common.save')}
            </button>
          </div>
        ) : null}
      </form>
    </Panel>
  );
}

/** What this installation is called and how it looks: a name, a line about it, and a logo and favicon uploaded from this computer. */
function BrandingPanel({ brand, stored }: { brand: BrandView & { faviconUrl: string | null }; stored: { name: string; description: string } }) {
  const t = useTranslator();
  const router = useRouter();
  const [name, setName] = useState(stored.name);
  const [description, setDescription] = useState(stored.description);
  const [logo, setLogo] = useState<File | null>(null);
  const [favicon, setFavicon] = useState<File | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [removeFavicon, setRemoveFavicon] = useState(false);
  const form = useForm();
  return (
    <Panel title={t('brand.title')} icon="eye">
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData();
          data.set('name', name);
          data.set('description', description);
          if (logo) data.set('logo', logo);
          if (favicon) data.set('favicon', favicon);
          data.set('removeLogo', String(removeLogo && !logo));
          data.set('removeFavicon', String(removeFavicon && !favicon));
          form.submit(async () => {
            const result = await saveBrandingAction(data);
            if (result && 'ok' in result) {
              setLogo(null);
              setFavicon(null);
              setRemoveLogo(false);
              setRemoveFavicon(false);
              router.refresh();
            }
            return result;
          });
        }}
      >
        <div className="brand-preview">
          <BrandLockup brand={brand} />
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="brand-name">{t('brand.name')}</label>
            <input id="brand-name" className="input" value={name} onChange={(event) => setName(event.target.value)} maxLength={60} />
            <span className="hint">{t('brand.nameHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="brand-description">{t('brand.description')}</label>
            <input id="brand-description" className="input" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={240} />
            <span className="hint">{t('brand.descriptionHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="brand-logo">{t('brand.logo')}</label>
            <DropField
              id="brand-logo"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              hint={t('brand.logoHint')}
              current={brand.logoUrl}
              fallback={withBasePath('/favicon.svg')}
              file={logo}
              onPick={(file) => {
                setLogo(file);
                if (file) setRemoveLogo(false);
              }}
              removing={removeLogo}
              onRemove={() => (logo ? setLogo(null) : setRemoveLogo(true))}
              disabled={form.pending}
            />
          </div>
          <div className="field">
            <label htmlFor="brand-favicon">{t('brand.favicon')}</label>
            <DropField
              id="brand-favicon"
              accept="image/png,image/svg+xml,image/x-icon,image/vnd.microsoft.icon"
              hint={t('brand.faviconHint')}
              current={brand.faviconUrl}
              fallback={withBasePath('/favicon.svg')}
              file={favicon}
              onPick={(file) => {
                setFavicon(file);
                if (file) setRemoveFavicon(false);
              }}
              removing={removeFavicon}
              onRemove={() => (favicon ? setFavicon(null) : setRemoveFavicon(true))}
              disabled={form.pending}
            />
          </div>
        </div>
        <FormResultLine result={form.result} />
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={form.pending}>
            <Icon name="check" size={16} />
            {t('common.save')}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function UserLine({ user, me, catalog }: { user: UserRow; me: { id: string; role: Role }; catalog: AccessCatalog }) {
  const t = useTranslator();
  const format = useFormat();
  const form = useForm();
  const [password, setPassword] = useState('');
  const [resetting, setResetting] = useState(false);
  const [access, setAccess] = useState(false);
  const editable = user.id !== me.id && user.role !== 'OWNER' && canAssign(me.role, user.role);
  const overrides = Object.keys(user.claims).length + Object.keys(user.assistant).length;
  return (
    <tr>
      <td>
        <div style={{ fontWeight: 600 }}>{user.name}</div>
        <div className="xs faint">{user.email}</div>
      </td>
      <td>
        {editable ? (
          <SelectBox className="select" value={user.role} onChange={(event) => form.submit(() => setUserRoleAction(user.id, event.target.value as Role))} disabled={form.pending}>
            {ROLES.filter((role) => canAssign(me.role, role)).map((role) => (
              <option key={role} value={role}>
                {t(`role.${role}`)}
              </option>
            ))}
          </SelectBox>
        ) : (
          <Chip tone={user.role === 'OWNER' ? 'accent' : 'muted'}>{t(`role.${user.role}`)}</Chip>
        )}
        {overrides ? <div className="xs faint">{t('claims.user.overrides', { count: overrides })}</div> : null}
      </td>
      <td className="small muted">{user.lastLoginAt ? format.ago(user.lastLoginAt) : t('users.never')}</td>
      <td>
        {editable ? (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row wrap">
              <button type="button" className="btn btn-sm" disabled={form.pending} onClick={() => form.submit(() => setUserDisabledAction(user.id, !user.disabled))}>
                {user.disabled ? t('users.enable') : t('users.disable')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setResetting(!resetting)}>
                <Icon name="key" size={14} />
                {t('users.resetPassword')}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAccess(true)}>
                <Icon name="shield" size={14} />
                {t('claims.user.open')}
              </button>
            </div>
            {access ? <UserAccessDialog user={user} catalog={catalog} me={me} open={access} onClose={() => setAccess(false)} /> : null}
            {resetting ? (
              <form
                className="row"
                onSubmit={(event) => {
                  event.preventDefault();
                  form.submit(async () => {
                    const outcome = await resetPasswordAction(user.id, password);
                    if (outcome && 'ok' in outcome) {
                      setPassword('');
                      setResetting(false);
                    }
                    return outcome;
                  });
                }}
              >
                <PasswordInput className="input" value={password} onChange={(event) => setPassword(event.target.value)} placeholder={t('users.newPassword', { min: PASSWORD_MIN })} autoComplete="new-password" />
                <button type="submit" className="btn btn-sm btn-primary" disabled={form.pending}>
                  {t('common.save')}
                </button>
              </form>
            ) : null}
            <FormResultLine result={form.result} />
          </div>
        ) : user.disabled ? (
          <Chip tone="warn">{t('users.disabled')}</Chip>
        ) : null}
      </td>
    </tr>
  );
}

function UsersPanel({ users, me, catalog }: { users: UserRow[]; me: { id: string; role: Role }; catalog: AccessCatalog }) {
  const t = useTranslator();
  const assignable = ROLES.filter((role) => canAssign(me.role, role));
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>(assignable.includes('VIEWER') ? 'VIEWER' : assignable[0]);
  const [password, setPassword] = useState('');
  const form = useForm();
  return (
    <Panel title={t('settings.users')} icon="users">
      <div className="stack-lg">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('users.person')}</th>
                <th>{t('users.role')}</th>
                <th>{t('users.lastLogin')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <UserLine key={user.id} user={user} me={me} catalog={catalog} />
              ))}
            </tbody>
          </table>
        </div>
        <div className="small muted">{t('users.rolesHint')}</div>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            form.submit(async () => {
              const outcome = await addUserAction({ email, name, role, password });
              if (outcome && 'ok' in outcome) {
                setEmail('');
                setName('');
                setPassword('');
              }
              return outcome;
            });
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="user-name">{t('users.name')}</label>
              <input id="user-name" className="input" value={name} onChange={(event) => setName(event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="user-email">{t('users.email')}</label>
              <input id="user-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="user-role">{t('users.role')}</label>
              <SelectBox id="user-role" className="select" value={role} onChange={(event) => setRole(event.target.value as Role)}>
                {assignable.map((option) => (
                  <option key={option} value={option}>
                    {t(`role.${option}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
            <div className="field">
              <label htmlFor="user-password">{t('users.password')}</label>
              <PasswordInput id="user-password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
              <span className="hint">{t('users.passwordHint', { min: PASSWORD_MIN })}</span>
            </div>
          </div>
          <FormResultLine result={form.result} />
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={form.pending}>
              <Icon name="plus" size={16} />
              {t('users.add')}
            </button>
          </div>
        </form>
      </div>
    </Panel>
  );
}

function AccountPanel({ me }: { me: { name: string; email: string; role: Role } }) {
  const t = useTranslator();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const form = useForm();
  return (
    <Panel title={t('settings.account')} icon="shield">
      <div className="stack-lg">
        <Kv
          items={[
            [t('users.name'), me.name],
            [t('users.email'), <span key="email" className="mono">{me.email}</span>],
            [t('users.role'), t(`role.${me.role}`)],
          ]}
        />
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            form.submit(async () => {
              const outcome = await changePasswordAction(current, next);
              if (outcome && 'ok' in outcome) {
                setCurrent('');
                setNext('');
              }
              return outcome;
            });
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="acc-current">{t('account.current')}</label>
              <PasswordInput id="acc-current" className="input" value={current} onChange={(event) => setCurrent(event.target.value)} autoComplete="current-password" required />
            </div>
            <div className="field">
              <label htmlFor="acc-next">{t('account.next')}</label>
              <PasswordInput id="acc-next" className="input" value={next} onChange={(event) => setNext(event.target.value)} autoComplete="new-password" required />
              <span className="hint">{t('users.passwordHint', { min: PASSWORD_MIN })}</span>
            </div>
          </div>
          <FormResultLine result={form.result} />
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={form.pending}>
              <Icon name="key" size={16} />
              {t('account.change')}
            </button>
          </div>
        </form>
      </div>
    </Panel>
  );
}

export interface InvitationRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  state: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdAt: number;
  expiresAt: number;
}

/** Invitations: create a one-time link for an address and a role, see which are open, withdraw one. */
function InvitationsPanel({ invitations, me, origin }: { invitations: InvitationRow[]; me: { role: Role }; origin: string | null }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const assignable = ROLES.filter((role) => canAssign(me.role, role));
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>(assignable.includes('VIEWER') ? 'VIEWER' : assignable[0]);
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const browserOrigin = useSyncExternalStore(
    () => () => undefined,
    () => `${window.location.origin}${BASE_PATH}`,
    () => '',
  );
  const base = origin ?? browserOrigin;
  const tone = { pending: 'info', accepted: 'ok', revoked: 'muted', expired: 'warn' } as const;
  return (
    <Panel title={t('invite.panel')} icon="send">
      <div className="stack-lg">
        <p className="muted small">{t('invite.lede')}</p>
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            start(async () => {
              setError(null);
              const result = await createInvitationAction({ email, name: name || undefined, role });
              if ('error' in result) setError(result.error);
              else {
                setLink({ url: `${base}/invite/${result.token}`, expiresAt: result.expiresAt });
                setEmail('');
                setName('');
                router.refresh();
              }
            });
          }}
        >
          <div className="form-grid">
            <div className="field">
              <label htmlFor="inv-email">{t('users.email')}</label>
              <input id="inv-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </div>
            <div className="field">
              <label htmlFor="inv-name">{t('invite.nameOptional')}</label>
              <input id="inv-name" className="input" value={name} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="inv-role">{t('users.role')}</label>
              <SelectBox id="inv-role" className="select" value={role} onChange={(event) => setRole(event.target.value as Role)}>
                {assignable.map((option) => (
                  <option key={option} value={option}>
                    {t(`role.${option}`)}
                  </option>
                ))}
              </SelectBox>
            </div>
          </div>
          {error ? <div className="error-text">{t(error as MessageKey)}</div> : null}
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={pending}>
              <Icon name="send" size={16} />
              {t('invite.create')}
            </button>
          </div>
        </form>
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
        {invitations.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{t('users.email')}</th>
                  <th>{t('users.role')}</th>
                  <th>{t('invite.state')}</th>
                  <th>{t('invite.expiresAt')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {invitations.map((invitation) => (
                  <tr key={invitation.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{invitation.email}</div>
                      {invitation.name ? <div className="xs faint">{invitation.name}</div> : null}
                    </td>
                    <td>{t(`role.${invitation.role}`)}</td>
                    <td>
                      <Chip tone={tone[invitation.state]}>{t(`invite.state.${invitation.state}`)}</Chip>
                    </td>
                    <td className="small muted">{format.dateTime(invitation.expiresAt)}</td>
                    <td>
                      {invitation.state === 'pending' ? (
                        <button type="button" className="btn btn-sm btn-ghost" disabled={pending} onClick={() => start(async () => void (await revokeInvitationAction(invitation.id), router.refresh()))}>
                          <Icon name="x" size={14} />
                          {t('invite.revoke')}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

/** This browser's own look and language; nothing here is saved on the server. */
function AppearancePanel({ theme }: { theme: ThemeChoice }) {
  const t = useTranslator();
  const locale = useLocale();
  const router = useRouter();
  const [choice, setChoice] = useState<ThemeChoice>(theme);
  const [, start] = useTransition();
  return (
    <Panel title={t('settings.appearance')} icon="sun">
      <div className="stack">
        <span className="muted small">{t('settings.appearanceLede')}</span>
        <div className="field">
          <span className="label">{t('settings.theme')}</span>
          <Segmented
            value={choice}
            onChange={(next) => {
              setChoice(next);
              applyTheme(next);
            }}
            options={(['light', 'dark', 'system'] as const).map((value) => ({ value, label: t(`settings.theme.${value}`) }))}
          />
        </div>
        <div className="field">
          <span className="label">{t('settings.language')}</span>
          <Segmented
            value={locale}
            onChange={(next) => {
              setPreferenceCookie('wizmoni_locale', next);
              start(() => router.refresh());
            }}
            options={LOCALES.map((value) => ({ value, label: value === 'en' ? 'English' : 'Türkçe' }))}
          />
        </div>
      </div>
    </Panel>
  );
}

const TAB_ICON: Record<SettingsTab, IconName> = { general: 'settings', people: 'users', roles: 'key', security: 'lock', assistant: 'assistant', mail: 'send', machines: 'server', data: 'layers', account: 'shield' };

export interface SettingsData {
  general?: { retention: { notificationDays: number }; console: { targetUtilization: number }; brand: BrandView & { faviconUrl: string | null }; storedBrand: { name: string; description: string } | null };
  people?: { users: UserRow[]; invitations: InvitationRow[]; catalog: AccessCatalog };
  roles?: { catalog: AccessCatalog };
  assistant?: { assistant: ScopesInput; ready: AssistantReadiness; search?: SearchView };
  machines?: { machines: MachineRow[]; pendingPairing: { expiresAt: number } | null };
  data?: { retention: { rawDays: number; minuteDays: number; hourDays: number; notificationDays: number }; storage: StorageStatus };
  account?: { theme: ThemeChoice };
  mail?: { view: MailView };
  security?: SecuritySettingsData;
}

/**
 * Console settings, one tab per concern so each reads on its own: the installation and its
 * defaults, the people who may sign in, the assistant, paired machines, stored data, and
 * the signed-in person's own account and appearance. The tab is in the address, so it
 * survives a reload and the back button.
 */
export function ConsoleSettingsScreen({
  tab,
  tabs,
  data,
  panelUrl,
  me,
  canConfigure,
  canPair,
}: {
  tab: SettingsTab;
  tabs: SettingsTab[];
  data: SettingsData;
  panelUrl: string | null;
  me: { id: string; name: string; email: string; role: Role };
  canConfigure: boolean;
  canPair: boolean;
}) {
  const t = useTranslator();
  return (
    <div className="page">
      <PageHead eyebrow={t('nav.consoleSettings')} title={t('settings.title')} lede={t('settings.lede')} />
      <TabNav label={t('settings.title')} skeleton="form" items={tabs.map((item) => ({ href: item === 'general' ? '/settings' : `/settings?tab=${item}`, label: t(`settings.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {tab === 'general' && data.general ? (
        <div className="stack-lg">
          {data.general.storedBrand ? <BrandingPanel brand={data.general.brand} stored={data.general.storedBrand} /> : null}
          <GeneralPanel retention={data.general.retention} general={data.general.console} canConfigure={canConfigure} />
        </div>
      ) : null}
      {tab === 'people' && data.people ? (
        <div className="stack-lg">
          <InvitationsPanel invitations={data.people.invitations} me={me} origin={panelUrl} />
          <UsersPanel users={data.people.users} me={me} catalog={data.people.catalog} />
        </div>
      ) : null}
      {tab === 'roles' && data.roles ? (
        <>
          <RolesPanel catalog={data.roles.catalog} me={me} />
          <AssistantRolesPanel catalog={data.roles.catalog} me={me} />
        </>
      ) : null}
      {tab === 'security' && data.security ? <SecurityPanel data={data.security} /> : null}
      {tab === 'assistant' && data.assistant ? <AssistantPanel initial={data.assistant.assistant} ready={data.assistant.ready} canConfigure={canConfigure} /> : null}
      {tab === 'assistant' && data.assistant?.search ? <SearchPanel initial={data.assistant.search} /> : null}
      {tab === 'mail' && data.mail ? <MailPanel initial={data.mail.view} /> : null}
      {tab === 'machines' && data.machines ? <MachinesPanel machines={data.machines.machines} pending={data.machines.pendingPairing} panelUrl={panelUrl} canPair={canPair} /> : null}
      {tab === 'data' && data.data ? <StoragePanel status={data.data.storage} retention={data.data.retention} canConfigure={canConfigure} /> : null}
      {tab === 'account' && data.account ? (
        <div className="split">
          <AccountPanel me={me} />
          <AppearancePanel theme={data.account.theme} />
        </div>
      ) : null}
    </div>
  );
}
