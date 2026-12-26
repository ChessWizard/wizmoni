'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SecuritySettings } from '@/core/security/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Chip, Notice, Panel } from '@/shared/ui/primitives';
import type { SecurityResult } from '../actions';
import { scanSecurityAction } from '../actions';

export function InventoryPanel({ projectId, settings, accounts }: { projectId: string; settings: SecuritySettings; accounts: string[] }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<SecurityResult | null>(null);
  const scan = settings.lastScan;
  return (
    <Panel
      title={t('security.inventory.title')}
      icon="cloud"
      bodyClassName="stack"
      actions={
        allowed('security.scans.run') ? (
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
            {t('security.inventory.refresh')}
          </button>
        ) : null
      }
    >
      <p className="small muted">{t('security.inventory.lede', { warn: settings.warnDays, keys: settings.keyRotationDays })}</p>
      <div className="row wrap" style={{ gap: 8 }}>
        {scan ? <Chip tone={scan.errors.length ? 'warn' : 'ok'}>{t('security.lastScan', { ago: format.ago(scan.at) })}</Chip> : <Chip tone="muted">{t('security.never')}</Chip>}
        <span className="xs faint">{!settings.exposureScan ? t('security.exposureOff') : accounts.length ? t('security.accounts', { list: accounts.join(', ') }) : t('security.noAccounts')}</span>
      </div>
      {scan?.errors.length ? (
        <Notice tone="warn">
          <div className="stack" style={{ gap: 4 }}>
            <strong>{t('security.scanErrors')}</strong>
            {scan.errors.map((item) => (
              <div key={item.account} className="small break">
                <code>{item.account}</code> — {item.error}
              </div>
            ))}
            <div className="xs">{t('security.permissionHint')}</div>
          </div>
        </Notice>
      ) : null}
      {result ? (
        <div className={`small ${'error' in result ? 'error-text' : 'ok-text'}`}>
          {t(('error' in result ? result.error : result.ok) as MessageKey, { count: result.detail ?? '' })}
          {'error' in result && result.detail ? ` — ${result.detail}` : ''}
        </div>
      ) : null}
    </Panel>
  );
}
