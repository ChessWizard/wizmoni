'use client';

import { useEffect, useState, useTransition } from 'react';
import type { ShareAccess } from '@/core/dashboards/share';
import { SHARE_ACCESS, SHARE_EXPIRY_DAYS, SHARE_PASSWORD_MAX, SHARE_PASSWORD_MIN, parseNetwork } from '@/core/dashboards/share';
import type { ShareView } from '@/services/dashboards/share';
import type { DomainCheck } from '@/services/status/domains';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { DomainResult } from '@/features/status/components/status-settings';
import { checkDashboardShareDomainAction, dashboardShareAction, removeDashboardShareAction, rotateDashboardShareAction, saveDashboardShareAction } from '../actions';

const ACCESS_ICON: Record<ShareAccess, IconName> = { off: 'x', organization: 'users', network: 'shield', public: 'globe' };
const DAY_MS = 86_400_000;

interface Draft {
  access: ShareAccess;
  networks: string;
  domain: string;
  expiry: 'keep' | `${(typeof SHARE_EXPIRY_DAYS)[number]}`;
  allowRange: boolean;
  allowExport: boolean;
  protect: boolean;
  password: string;
}

function draftOf(share: ShareView | null): Draft {
  return {
    access: share?.access ?? 'organization',
    networks: share?.networks.join('\n') ?? '',
    domain: share?.domain ?? '',
    expiry: share?.expiresAt ? 'keep' : '0',
    allowRange: share?.allowRange ?? true,
    allowExport: share?.allowExport ?? false,
    protect: share?.passwordSet ?? false,
    password: '',
  };
}

function linkOf(share: ShareView): string {
  if (share.url) return share.url;
  return typeof window === 'undefined' ? share.path : `${window.location.origin}${withBasePath(share.path)}`;
}

export function ShareModal({ projectId, dashboardId, ownersRights, onClose }: { projectId: string; dashboardId: string; ownersRights: boolean; onClose: () => void }) {
  const t = useTranslator();
  const format = useFormat();
  const [loaded, setLoaded] = useState(false);
  const [share, setShare] = useState<ShareView | null>(null);
  const [yourIp, setYourIp] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(draftOf(null));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState<'rotate' | 'remove' | null>(null);
  const [check, setCheck] = useState<DomainCheck | { error: string } | null>(null);
  const [busy, start] = useTransition();
  const [checking, startCheck] = useTransition();

  useEffect(() => {
    let live = true;
    void dashboardShareAction(projectId, dashboardId).then((result) => {
      if (!live) return;
      setLoaded(true);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setShare(result.share);
      setYourIp(result.yourIp);
      setDraft(draftOf(result.share));
    });
    return () => {
      live = false;
    };
  }, [projectId, dashboardId]);

  const set = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setSaved(false);
    setError(null);
  };
  const networks = draft.networks
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const badNetworks = networks.filter((item) => !parseNetwork(item));
  const domainAllowed = draft.access === 'network' || draft.access === 'public';
  const message = (key: string) => (hasKey(key) ? t(key as MessageKey) : key);
  const passwordShort = draft.protect && draft.password.length > 0 && draft.password.length < SHARE_PASSWORD_MIN;
  const passwordMissing = draft.protect && draft.access !== 'off' && !share?.passwordSet && !draft.password;
  const passwordValue = !draft.protect ? (share?.passwordSet ? null : undefined) : draft.password || undefined;

  const save = () =>
    start(async () => {
      const expiresAt = draft.expiry === 'keep' ? (share?.expiresAt ?? null) : draft.expiry === '0' ? null : Date.now() + Number(draft.expiry) * DAY_MS;
      const result = await saveDashboardShareAction(projectId, dashboardId, {
        access: draft.access,
        networks: draft.access === 'network' ? networks : share?.networks ?? [],
        domain: domainAllowed ? draft.domain.trim() || null : null,
        expiresAt,
        allowRange: draft.allowRange,
        allowExport: draft.allowExport,
        password: passwordValue,
      });
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setShare(result.share);
      setDraft(draftOf(result.share));
      setSaved(true);
      setCheck(null);
    });

  const rotate = () =>
    start(async () => {
      const result = await rotateDashboardShareAction(projectId, dashboardId);
      setConfirm(null);
      if ('error' in result) setError(result.error);
      else setShare(result.share);
    });

  const remove = () =>
    start(async () => {
      const result = await removeDashboardShareAction(projectId, dashboardId);
      setConfirm(null);
      if ('error' in result) setError(result.error);
      else {
        setShare(null);
        setDraft(draftOf(null));
      }
    });

  const footer = (
    <>
      {share && confirm === null ? (
        <button type="button" className="btn btn-ghost share-remove" onClick={() => setConfirm('remove')} disabled={busy}>
          <Icon name="trash" size={14} />
          {t('dashboards.share.remove')}
        </button>
      ) : null}
      <span className="grow" />
      {saved ? (
        <span className="xs ok-text">
          <Icon name="check" size={13} /> {t('dashboards.share.saved')}
        </span>
      ) : null}
      <button type="button" className="btn" onClick={onClose}>
        {t('common.close')}
      </button>
      <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !loaded || passwordShort || passwordMissing || (draft.access === 'network' && (!networks.length || badNetworks.length > 0))}>
        {busy ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
        {share ? t('common.save') : t('dashboards.share.create')}
      </button>
    </>
  );

  return (
    <Modal open onClose={onClose} title={t('dashboards.share.title')} size="lg" footer={footer} className="share-modal">
      {!loaded ? (
        <InlineSkeleton lines={4} />
      ) : (
        <div className="stack share-body">
          <p className="small muted">{t('dashboards.share.lede')}</p>
          <div className="share-modes" role="radiogroup" aria-label={t('dashboards.share.access')}>
            {SHARE_ACCESS.map((access) => (
              <button key={access} type="button" role="radio" aria-checked={draft.access === access} className={cn('share-mode', draft.access === access && 'is-on')} onClick={() => set({ access })}>
                <Icon name={ACCESS_ICON[access]} size={16} />
                <span className="share-mode-text">
                  <b>{t(`dashboards.share.access.${access}`)}</b>
                  <span className="xs muted">{t(`dashboards.share.access.${access}.hint`)}</span>
                </span>
              </button>
            ))}
          </div>

          {draft.access === 'network' ? (
            <div className="field">
              <label htmlFor="share-networks">{t('dashboards.share.networks')}</label>
              <textarea id="share-networks" className="textarea mono" rows={3} value={draft.networks} placeholder={'10.0.0.0/8\n192.168.1.0/24'} onChange={(event) => set({ networks: event.target.value })} />
              <span className="hint">{t('dashboards.share.networksHint')}</span>
              {badNetworks.length ? <span className="xs error-text">{t('dashboards.share.error.networkList', { items: badNetworks.join(', ') })}</span> : null}
              {yourIp ? (
                <button type="button" className="btn btn-sm share-ip" disabled={networks.includes(yourIp)} onClick={() => set({ networks: [...networks, yourIp].join('\n') })}>
                  <Icon name="plus" size={13} />
                  {t('dashboards.share.addMine', { ip: yourIp })}
                </button>
              ) : null}
            </div>
          ) : null}

          {share && share.access !== 'off' ? (
            <div className="share-link">
              <span className="xs faint">{t('dashboards.share.link')}</span>
              <div className="share-link-row">
                <code className="mono trunc grow" title={linkOf(share)}>
                  {linkOf(share)}
                </code>
                <CopyButton text={linkOf(share)} />
                <a className="icon-btn" href={linkOf(share)} target="_blank" rel="noreferrer" aria-label={t('dashboards.share.open')} title={t('dashboards.share.open')}>
                  <Icon name="external" size={14} />
                </a>
              </div>
              <span className="xs faint">
                {t('dashboards.share.views', { count: share.views })}
                {share.lastViewedAt ? ` · ${t('dashboards.share.lastViewed', { ago: format.ago(share.lastViewedAt) })}` : ''}
                {share.expiresAt ? ` · ${t('dashboards.share.expires', { time: format.dateTime(share.expiresAt) })}` : ''}
                {share.passwordSet ? ` · ${t('dashboards.share.passwordOn')}` : ''}
              </span>
              {confirm === 'rotate' ? (
                <div className="share-confirm">
                  <span className="small">{t('dashboards.share.rotateConfirm')}</span>
                  <button type="button" className="btn btn-sm btn-danger" onClick={rotate} disabled={busy}>
                    {t('dashboards.share.rotate')}
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setConfirm(null)}>
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <button type="button" className="btn btn-sm share-rotate" onClick={() => setConfirm('rotate')} disabled={busy}>
                  <Icon name="refresh" size={13} />
                  {t('dashboards.share.rotate')}
                </button>
              )}
            </div>
          ) : share && share.access === 'off' ? (
            <Notice tone="info">{t('dashboards.share.offNotice')}</Notice>
          ) : null}

          {confirm === 'remove' ? (
            <div className="share-confirm">
              <span className="small">{t('dashboards.share.removeConfirm')}</span>
              <button type="button" className="btn btn-sm btn-danger" onClick={remove} disabled={busy}>
                {t('dashboards.share.remove')}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setConfirm(null)}>
                {t('common.cancel')}
              </button>
            </div>
          ) : null}

          {draft.access !== 'off' ? (
            <div className="form-grid share-options">
              <div className="field">
                <label htmlFor="share-expiry">{t('dashboards.share.expiry')}</label>
                <SelectBox id="share-expiry" className="select" value={draft.expiry} onChange={(event) => set({ expiry: event.target.value as Draft['expiry'] })}>
                  {share?.expiresAt ? <option value="keep">{t('dashboards.share.expiryKeep', { time: format.dateTime(share.expiresAt) })}</option> : null}
                  {SHARE_EXPIRY_DAYS.map((days) => (
                    <option key={days} value={String(days)}>
                      {days === 0 ? t('dashboards.share.expiryNever') : t('dashboards.share.expiryDays', { days })}
                    </option>
                  ))}
                </SelectBox>
              </div>
              <div className="field share-checks">
                <label className="check">
                  <input type="checkbox" checked={draft.allowRange} onChange={(event) => set({ allowRange: event.target.checked })} />
                  <span>{t('dashboards.share.allowRange')}</span>
                </label>
                <label className="check">
                  <input type="checkbox" checked={draft.allowExport} onChange={(event) => set({ allowExport: event.target.checked })} />
                  <span>{t('dashboards.share.allowExport')}</span>
                </label>
                <label className="check">
                  <input type="checkbox" checked={draft.protect} onChange={(event) => set({ protect: event.target.checked, password: '' })} />
                  <span>{t('dashboards.share.protect')}</span>
                </label>
              </div>
            </div>
          ) : null}

          {draft.access !== 'off' && draft.protect ? (
            <div className="field">
              <label htmlFor="share-password">{t('dashboards.share.password')}</label>
              <input
                id="share-password"
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={SHARE_PASSWORD_MIN}
                maxLength={SHARE_PASSWORD_MAX}
                value={draft.password}
                placeholder={share?.passwordSet ? t('dashboards.share.passwordKeep') : undefined}
                aria-invalid={passwordShort ? true : undefined}
                onChange={(event) => set({ password: event.target.value })}
              />
              <span className="hint">{t('dashboards.share.passwordHint', { min: SHARE_PASSWORD_MIN })}</span>
              {passwordShort ? <span className="xs error-text">{t('dashboards.share.error.passwordShort')}</span> : null}
            </div>
          ) : null}

          {domainAllowed ? (
            <div className="field">
              <label htmlFor="share-domain">{t('dashboards.share.domain')}</label>
              <input id="share-domain" className="input mono" value={draft.domain} maxLength={253} placeholder="dashboard.example.com" onChange={(event) => set({ domain: event.target.value })} />
              <span className="hint">{t('dashboards.share.domainHint')}</span>
              {share?.domain && share.domain === draft.domain.trim().toLowerCase() ? (
                <div className="stack share-domain">
                  <ol className="small stack share-steps">
                    <li>{t('statusPage.domain.step1', { domain: share.domain })}</li>
                    <li>{t('statusPage.domain.step2', { domain: share.domain, target: share.url ? new URL(share.url).host : t('statusPage.domain.consoleHost') })}</li>
                    <li>{t('statusPage.domain.step3')}</li>
                  </ol>
                  <div className="row wrap">
                    <code className="small">{share.domainUrl}</code>
                    {share.domainUrl ? <CopyButton text={share.domainUrl} /> : null}
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={checking}
                      onClick={() =>
                        startCheck(async () => {
                          setCheck(null);
                          const result = await checkDashboardShareDomainAction(projectId, dashboardId);
                          setCheck('error' in result ? result : result.check);
                        })
                      }
                    >
                      {checking ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
                      {t('statusPage.domain.check')}
                    </button>
                  </div>
                  {check ? <DomainResult check={check} /> : null}
                </div>
              ) : draft.domain.trim() ? (
                <span className="hint">{t('statusPage.domain.saveFirst')}</span>
              ) : null}
            </div>
          ) : null}

          {ownersRights && draft.access !== 'off' ? <Notice tone="warn">{t('dashboards.share.queryWarning')}</Notice> : null}
          {draft.access === 'public' ? <Notice tone="warn">{t('dashboards.share.publicWarning')}</Notice> : null}
          {draft.access === 'network' ? <Notice tone="info">{t('dashboards.share.networkNote')}</Notice> : null}
          {error ? <Notice tone="crit">{message(error)}</Notice> : null}
        </div>
      )}
    </Modal>
  );
}
