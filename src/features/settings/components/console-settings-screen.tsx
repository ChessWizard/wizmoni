'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { Claims } from '@/core/auth/claims';
import type { Role } from '@/core/auth/roles';
import { PASSWORD_MIN } from '@/core/auth/roles';
import type { ScopesInput } from '@/core/claude/scopes';
import type { StorageStatus } from '@/services/metrics/maintenance';
import { LOCALES } from '@/shared/i18n/config';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import type { ThemeChoice } from '@/shared/lib/preferences';
import { applyTheme, setPreferenceCookie } from '@/shared/lib/preferences';
import type { BrandView } from '@/shared/ui/brand';
import { BrandLockup } from '@/shared/ui/brand';
import { DropField } from '@/shared/ui/drop-field';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Kv, PageHead, Panel } from '@/shared/ui/primitives';
import type { FormResult } from '../actions';
import type { SettingsTab } from '../tabs';
import type { SecuritySettingsData } from './security-panel';
import { SecurityPanel } from './security-panel';
import { changePasswordAction, saveBrandingAction, saveConsoleAction, saveRetentionAction } from '../actions';
import type { MachineRow } from '@/features/agents/components/machines-panel';
import { MachinesPanel } from '@/features/agents/components/machines-panel';
import type { ApiPanelData } from './api-panel';
import { ApiPanel } from './api-panel';
import type { AssistantReadiness } from './assistant-panel';
import { AssistantPanel } from './assistant-panel';
import type { AppearanceData } from '@/features/appearance/components/appearance-screen';
import { AppearanceScreen } from '@/features/appearance/components/appearance-screen';
import { SearchPanel } from './search-panel';
import type { SearchView } from '@/services/knowledge/view';
import { FormResultLine } from './form-result';
import { StoragePanel } from './storage-panel';
import type { MailView } from '@/services/mail/settings';
import { MailPanel } from './mail-panel';
import { TabNav } from '@/shared/ui/tab-nav';
import type { PeopleData } from './people-screen';
import { PeopleScreen } from './people-screen';
import type { AccessCatalog } from './roles-panel';
import { AssistantRolesPanel, RolesPanel } from './roles-panel';
import { PasswordInput } from '@/shared/ui/password-input';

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

const TAB_ICON: Record<SettingsTab, IconName> = { general: 'settings', appearance: 'palette', people: 'users', roles: 'key', security: 'lock', assistant: 'assistant', api: 'code', mail: 'send', machines: 'server', data: 'layers', account: 'shield' };

export interface SettingsData {
  general?: { retention: { notificationDays: number }; console: { targetUtilization: number }; brand: BrandView & { faviconUrl: string | null }; storedBrand: { name: string; description: string } | null };
  appearance?: AppearanceData;
  people?: PeopleData;
  roles?: { catalog: AccessCatalog; own: Claims };
  assistant?: { assistant: ScopesInput; ready: AssistantReadiness; search?: SearchView };
  machines?: { machines: MachineRow[]; pendingPairing: { expiresAt: number } | null };
  data?: { retention: { rawDays: number; minuteDays: number; hourDays: number; notificationDays: number }; storage: StorageStatus };
  account?: { theme: ThemeChoice };
  mail?: { view: MailView };
  security?: SecuritySettingsData;
  api?: ApiPanelData;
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
      <PageHead eyebrow={t('nav.console')} title={t('settings.title')} lede={t('settings.lede')} />
      <TabNav label={t('settings.title')} skeleton="form" items={tabs.map((item) => ({ href: item === 'general' ? '/settings' : `/settings?tab=${item}`, label: t(`settings.tab.${item}`), icon: TAB_ICON[item], on: tab === item }))} />
      {tab === 'general' && data.general ? (
        <div className="stack-lg">
          {data.general.storedBrand ? <BrandingPanel brand={data.general.brand} stored={data.general.storedBrand} /> : null}
          <GeneralPanel retention={data.general.retention} general={data.general.console} canConfigure={canConfigure} />
        </div>
      ) : null}
      {tab === 'appearance' && data.appearance ? <AppearanceScreen data={data.appearance} /> : null}
      {tab === 'people' && data.people ? <PeopleScreen data={data.people} me={me} origin={panelUrl} /> : null}
      {tab === 'roles' && data.roles ? (
        <>
          <RolesPanel catalog={data.roles.catalog} own={data.roles.own} me={me} />
          <AssistantRolesPanel catalog={data.roles.catalog} me={me} />
        </>
      ) : null}
      {tab === 'security' && data.security ? <SecurityPanel data={data.security} /> : null}
      {tab === 'assistant' && data.assistant ? <AssistantPanel initial={data.assistant.assistant} ready={data.assistant.ready} canConfigure={canConfigure} /> : null}
      {tab === 'assistant' && data.assistant?.search ? <SearchPanel initial={data.assistant.search} /> : null}
      {tab === 'api' && data.api ? <ApiPanel data={data.api} /> : null}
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
