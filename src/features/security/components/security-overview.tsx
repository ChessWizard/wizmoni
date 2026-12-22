'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SecuritySettings } from '@/core/security/settings';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import type { SecurityRow } from '@/services/security/scan';
import type { SecurityResult } from '../actions';
import { saveSecuritySettingsAction, scanSecurityAction } from '../actions';
import { AcceptControls, AcceptDialog, KIND_ICON, StateChip, useReason } from './shared';

function SettingsForm({ projectId, settings }: { projectId: string; settings: SecuritySettings }) {
  const t = useTranslator();
  const router = useRouter();
  const [values, setValues] = useState({ keyRotationDays: String(settings.keyRotationDays), secretRotationDays: String(settings.secretRotationDays), warnDays: String(settings.warnDays), critDays: String(settings.critDays) });
  const [exposureScan, setExposureScan] = useState(settings.exposureScan);
  const [result, setResult] = useState<SecurityResult | null>(null);
  const [pending, start] = useTransition();
  const field = (name: keyof typeof values) => (
    <div className="field" key={name}>
      <label htmlFor={`security-${name}`}>{t(`security.settings.${name}`)}</label>
      <input id={`security-${name}`} className="input" inputMode="numeric" value={values[name]} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
      <div className="xs faint">{t(`security.settings.${name}Hint`)}</div>
    </div>
  );
  return (
    <Panel title={t('security.settings.title')} icon="settings" bodyClassName="stack">
      <div className="grid cols-4">{(['keyRotationDays', 'secretRotationDays', 'warnDays', 'critDays'] as const).map(field)}</div>
      <label className="row" style={{ gap: 8 }}>
        <input type="checkbox" checked={exposureScan} onChange={(event) => setExposureScan(event.target.checked)} />
        <span>{t('security.settings.exposureScan')}</span>
      </label>
      <div className="xs faint">{t('security.settings.exposureScanHint')}</div>
      <div className="row" style={{ gap: 8 }}>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const outcome = await saveSecuritySettingsAction(projectId, { ...values, exposureScan });
              setResult(outcome);
              router.refresh();
            })
          }
        >
          {t('common.save')}
        </button>
        {result ? <span className={`small ${'error' in result ? 'error-text' : 'ok-text'}`}>{t(('error' in result ? result.error : result.ok) as MessageKey)}</span> : null}
      </div>
    </Panel>
  );
}

export function SecurityOverview({
  projectId,
  slug,
  rows,
  settings,
  accounts,
  canOperate,
  canConfigure,
}: {
  projectId: string;
  slug: string;
  rows: SecurityRow[];
  settings: SecuritySettings;
  accounts: string[];
  canOperate: boolean;
  canConfigure: boolean;
}) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const reason = useReason();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SecurityResult | null>(null);
  const [accepting, setAccepting] = useState<SecurityRow | null>(null);
  const open = rows.filter((row) => !row.accepted && row.severity !== 'OK');
  const critical = open.filter((row) => row.severity === 'CRIT').length;
  const exposed = open.filter((row) => row.state === 'exposed');
  const expiring = open.filter((row) => row.state === 'expired' || row.state === 'expiring');
  const rotation = open.filter((row) => row.state === 'rotation' || row.state === 'personal');
  const accepted = rows.filter((row) => row.accepted).length;
  const scan = settings.lastScan;
  const tabOf = (row: SecurityRow) => (row.kind === 'open-port' ? 'exposure' : 'keys');

  return (
    <div className="stack-lg">
      <Panel
        title={t('security.overview.title')}
        icon="shield"
        bodyClassName="stack"
        actions={
          canOperate ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setResult(await scanSecurityAction(projectId));
                  router.refresh();
                })
              }
            >
              <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
              {t('security.scan')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('security.overview.lede', { warn: settings.warnDays, keys: settings.keyRotationDays })}</p>
        <div className="row wrap" style={{ gap: 8 }}>
          {scan ? <Chip tone={scan.errors.length ? 'warn' : 'ok'}>{t('security.lastScan', { ago: format.ago(scan.at) })}</Chip> : <Chip tone="muted">{t('security.never')}</Chip>}
          {settings.exposureScan ? (
            accounts.length ? <span className="xs faint">{t('security.accounts', { list: accounts.join(', ') })}</span> : <span className="xs faint">{t('security.noAccounts')}</span>
          ) : (
            <span className="xs faint">{t('security.exposureOff')}</span>
          )}
        </div>
        {scan?.errors.length ? (
          <Notice tone="warn">
            <div className="stack" style={{ gap: 4 }}>
              <strong>{t('security.scanErrors')}</strong>
              {scan.errors.map((item) => (
                <div key={item.account} className="small">
                  <code>{item.account}</code> — {item.error}
                </div>
              ))}
              <div className="xs">{t('security.permissionHint')}</div>
            </div>
          </Notice>
        ) : null}
        {result ? <div className={`small ${'error' in result ? 'error-text' : 'ok-text'}`}>{t(('error' in result ? result.error : result.ok) as MessageKey, { count: result.detail ?? '' })}{'error' in result && result.detail ? ` — ${result.detail}` : ''}</div> : null}
      </Panel>

      <div className="grid cols-4">
        <div className={`panel tile ${critical ? 'crit' : open.length ? 'warn' : 'ok'}`}>
          <div className="tile-label">{t('security.tile.open')}</div>
          <div className="tile-value">{open.length}</div>
          <div className="tile-sub">{t('security.tile.openSub', { critical, accepted })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('security.tile.exposed')}</div>
          <div className="tile-value">{exposed.length}</div>
          <div className="tile-sub">{t('security.tile.exposedSub')}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('security.tile.expiring')}</div>
          <div className="tile-value">{expiring.length}</div>
          <div className="tile-sub">{t('security.tile.expiringSub', { days: settings.warnDays })}</div>
        </div>
        <div className="panel tile">
          <div className="tile-label">{t('security.tile.rotation')}</div>
          <div className="tile-value">{rotation.length}</div>
          <div className="tile-sub">{t('security.tile.rotationSub', { days: settings.keyRotationDays })}</div>
        </div>
      </div>

      <Panel title={t('security.attention.title')} icon="alert">
        {open.length ? (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('security.col.item')}</th>
                  <th>{t('security.col.why')}</th>
                  <th>{t('security.col.state')}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {open.slice(0, 15).map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <Icon name={KIND_ICON[row.kind]} size={14} />
                        <Link href={`/p/${slug}/security?tab=${tabOf(row)}`}>{row.name}</Link>
                      </div>
                      <div className="xs faint">
                        {t(`security.kind.${row.kind}`)} · {row.account}
                      </div>
                    </td>
                    <td className="small">{reason(row)}</td>
                    <td>
                      <StateChip row={row} />
                    </td>
                    <td className="right">
                      <AcceptControls projectId={projectId} row={row} canOperate={canOperate} onAccept={setAccepting} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {open.length > 15 ? <div className="xs faint">{t('security.attention.more', { count: open.length - 15 })}</div> : null}
          </div>
        ) : (
          <Empty title={t('security.attention.empty')} body={t('security.attention.emptyBody')} />
        )}
      </Panel>

      {canConfigure ? <SettingsForm projectId={projectId} settings={settings} /> : null}
      {accepting ? <AcceptDialog projectId={projectId} row={accepting} onClose={() => setAccepting(null)} /> : null}
    </div>
  );
}
