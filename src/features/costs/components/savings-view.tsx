'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { SavingKind } from '@/core/costs/savings';
import { SAVING_KINDS } from '@/core/costs/savings';
import type { CostSettings, SavingsScan } from '@/core/costs/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import type { SavingRow } from '@/services/costs/savings';
import type { CostResult } from '../actions';
import { dismissSavingAction, restoreSavingAction, saveCostSettingsAction, scanSavingsAction } from '../actions';
import { useMoney } from './costs-screen';

const KIND_ICON: Record<SavingKind, IconName> = { 'idle-disk': 'database', 'idle-address': 'globe', 'stopped-vm': 'server', oversized: 'gauge' };

function consoleUrl(row: SavingRow): string | null {
  if (typeof row.detail.url === 'string') return row.detail.url;
  const project = `?project=${encodeURIComponent(row.account)}`;
  const zonal = /^[a-z]+-[a-z]+\d+-[a-z]$/.test(row.location);
  if (row.kind === 'idle-disk') return zonal ? `https://console.cloud.google.com/compute/disksDetail/zones/${encodeURIComponent(row.location)}/disks/${encodeURIComponent(row.name)}${project}` : `https://console.cloud.google.com/compute/disks${project}`;
  if (row.kind === 'idle-address') return `https://console.cloud.google.com/networking/addresses/list${project}`;
  if (row.kind === 'stopped-vm') return zonal ? `https://console.cloud.google.com/compute/instancesDetail/zones/${encodeURIComponent(row.location)}/instances/${encodeURIComponent(row.name)}${project}` : `https://console.cloud.google.com/compute/instances${project}`;
  return null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function Detail({ row }: { row: SavingRow }) {
  const t = useTranslator();
  const format = useFormat();
  const detail = row.detail;
  if (row.kind === 'idle-disk') {
    const size = num(detail.sizeGb);
    return (
      <span>
        {[size !== null ? `${format.number(size)} GB` : null, typeof detail.type === 'string' ? detail.type : null].filter(Boolean).join(' · ')}
        {detail.neverAttached === true ? ` · ${t('costs.savings.neverAttached')}` : ''}
      </span>
    );
  }
  if (row.kind === 'idle-address') return <span className="mono">{[detail.address, detail.tier].filter((item) => typeof item === 'string').join(' · ')}</span>;
  if (row.kind === 'stopped-vm') {
    const disks = Array.isArray(detail.disks) ? detail.disks : [];
    const gb = num(detail.diskGb);
    return (
      <span>
        {[typeof detail.machineType === 'string' ? detail.machineType : null, disks.length ? t('costs.savings.disks', { count: disks.length, list: disks.join(', ') }) : null, gb !== null ? `${format.number(gb)} GB` : null].filter(Boolean).join(' · ')}
      </span>
    );
  }
  const cpuPeak = num(detail.cpuPeak);
  const memoryPeak = num(detail.memoryPeak);
  const peaks = [cpuPeak !== null ? t('costs.savings.cpuPeak', { value: format.number(cpuPeak, 0) }) : null, memoryPeak !== null ? t('costs.savings.memoryPeak', { value: format.number(memoryPeak, 0) }) : null].filter(Boolean).join(' · ');
  let action = '';
  if (detail.action === 'instances') action = t('costs.savings.action.instances', { from: num(detail.from) ?? 0, to: num(detail.to) ?? 0 });
  else if (detail.action === 'minInstances') action = t('costs.savings.action.minInstances', { from: num(detail.from) ?? 0, to: num(detail.to) ?? 0 });
  else {
    const parts: string[] = [];
    const cpuFrom = num(detail.cpuFrom);
    const cpuTo = num(detail.cpuTo);
    const memoryFrom = num(detail.memoryFrom);
    const memoryTo = num(detail.memoryTo);
    if (cpuFrom !== null && cpuTo !== null) parts.push(t('costs.savings.action.cpu', { from: format.number(cpuFrom, 2), to: format.number(cpuTo, 2) }));
    if (memoryFrom !== null && memoryTo !== null) parts.push(t('costs.savings.action.memory', { from: format.bytes(memoryFrom), to: format.bytes(memoryTo) }));
    action = parts.join(' · ');
  }
  return (
    <span>
      <strong>{action}</strong>
      {peaks ? <span className="faint"> · {peaks}</span> : null}
    </span>
  );
}

function DismissDialog({ projectId, row, onClose }: { projectId: string; row: SavingRow; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [note, setNote] = useState('');
  const [result, setResult] = useState<CostResult | null>(null);
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('costs.savings.dismissTitle', { name: row.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const outcome = await dismissSavingAction(projectId, row.id, note);
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {t('costs.savings.dismiss')}
          </button>
        </>
      }
    >
      <p className="small muted">{t('costs.savings.dismissBody')}</p>
      <div className="field">
        <label htmlFor="saving-note">{t('costs.savings.note')}</label>
        <textarea id="saving-note" className="input" rows={3} maxLength={500} value={note} placeholder={t('costs.savings.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
      </div>
      {result && 'error' in result ? <div className="error-text small">{t(result.error as MessageKey)}</div> : null}
    </Modal>
  );
}

export function SavingsView({
  projectId,
  slug,
  rows,
  scan,
  accounts,
  settings,
}: {
  projectId: string;
  slug: string;
  rows: SavingRow[];
  scan: SavingsScan | null;
  accounts: string[];
  settings: CostSettings;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CostResult | null>(null);
  const [dismissing, setDismissing] = useState<SavingRow | null>(null);
  const [showDismissed, setShowDismissed] = useState(false);
  const [idleDays, setIdleDays] = useState(String(settings.idleDays));
  const active = rows.filter((row) => row.dismissedAt === null);
  const dismissed = rows.filter((row) => row.dismissedAt !== null);
  const currencies = new Map<string, number>();
  for (const row of active) if (row.monthly !== null && row.currency) currencies.set(row.currency, (currencies.get(row.currency) ?? 0) + row.monthly);
  const [currency, total] = [...currencies.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['USD', 0];
  const money = useMoney(currency);
  const unpriced = active.filter((row) => row.monthly === null).length;
  const shown = showDismissed ? rows : active;

  const scanNow = () =>
    start(async () => {
      const outcome = await scanSavingsAction(projectId);
      setResult(outcome);
      router.refresh();
    });

  const saveIdleDays = () =>
    start(async () => {
      const outcome = await saveCostSettingsAction(projectId, { volume: settings.volume, anomalyAlerts: settings.anomalyAlerts, idleDays: Number(idleDays) });
      setResult(outcome);
      router.refresh();
    });

  return (
    <div className="stack-lg">
      <Panel
        title={t('costs.savings.title')}
        icon="coins"
        bodyClassName="stack"
        actions={
          allowed('costs.savings.act') ? (
            <button type="button" className="btn btn-sm" disabled={pending} onClick={scanNow}>
              <Icon name="refresh" size={14} className={pending ? 'spin' : undefined} />
              {t('costs.savings.scan')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('costs.savings.lede', { days: settings.idleDays })}</p>
        <div className="row wrap" style={{ gap: 8 }}>
          {scan ? <Chip tone={scan.errors.length ? 'warn' : 'ok'}>{t('costs.savings.lastScan', { ago: format.ago(scan.at) })}</Chip> : <Chip tone="muted">{t('costs.savings.never')}</Chip>}
          {accounts.length ? <span className="xs faint">{t('costs.savings.accounts', { list: accounts.join(', ') })}</span> : <span className="xs faint">{t('costs.savings.noAccounts')}</span>}
        </div>
        {scan?.errors.length ? (
          <Notice tone="warn">
            <div className="stack" style={{ gap: 4 }}>
              <strong>{t('costs.savings.scanErrors')}</strong>
              {scan.errors.map((error) => (
                <span key={error.account} className="xs mono">
                  {error.account}: {error.message}
                </span>
              ))}
              <span className="xs">{t('costs.savings.permissionHint')}</span>
            </div>
          </Notice>
        ) : null}
        {result ? <div className={'error' in result ? 'error-text small' : 'ok-text small'}>{t(('error' in result ? result.error : result.ok) as MessageKey, { count: result.detail ?? '' })}</div> : null}
        {allowed('costs.settings') ? (
          <div className="row wrap" style={{ gap: 8, marginTop: 8 }}>
            <label htmlFor="idle-days" className="small">
              {t('costs.savings.idleDays')}
            </label>
            <input id="idle-days" className="input input-sm mono" style={{ width: 70 }} inputMode="numeric" value={idleDays} onChange={(event) => setIdleDays(event.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" disabled={pending || Number(idleDays) === settings.idleDays} onClick={saveIdleDays}>
              {t('common.save')}
            </button>
          </div>
        ) : null}
      </Panel>

      <div className="grid cols-4">
        <div className="panel tile ok">
          <div className="tile-label">{t('costs.savings.tile.monthly')}</div>
          <div className="tile-value">{money.short(total)}</div>
          <div className="tile-sub">{unpriced ? t('costs.savings.tile.unpriced', { count: unpriced }) : t('costs.savings.tile.priced')}</div>
        </div>
        {SAVING_KINDS.filter((kind) => kind !== 'oversized')
          .slice(0, 2)
          .map((kind) => (
            <div key={kind} className="panel tile">
              <div className="tile-label">{t(`costs.savings.kind.${kind}`)}</div>
              <div className="tile-value">{active.filter((row) => row.kind === kind).length}</div>
              <div className="tile-sub">{t(`costs.savings.kindHint.${kind}`)}</div>
            </div>
          ))}
        <div className="panel tile">
          <div className="tile-label">{t('costs.savings.tile.other')}</div>
          <div className="tile-value">{active.filter((row) => row.kind === 'stopped-vm' || row.kind === 'oversized').length}</div>
          <div className="tile-sub">{t('costs.savings.tile.otherHint')}</div>
        </div>
      </div>

      {SAVING_KINDS.map((kind) => {
        const list = shown.filter((row) => row.kind === kind);
        if (!list.length) return null;
        return (
          <Panel key={kind} title={t(`costs.savings.kind.${kind}`)} icon={KIND_ICON[kind]}>
            <p className="xs faint">{t(`costs.savings.fix.${kind}`)}</p>
            <div className="table-wrap">
              <table className="table compact">
                <thead>
                  <tr>
                    <th>{t('costs.savings.col.name')}</th>
                    <th className="hide-sm">{t('costs.savings.col.detail')}</th>
                    <th className="hide-sm">{kind === 'oversized' ? t('costs.savings.col.measured') : t('costs.savings.col.idle')}</th>
                    <th className="num">{kind === 'oversized' ? t('costs.savings.col.saving') : t('costs.savings.col.monthly')}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((row) => {
                    const url = consoleUrl(row);
                    const idleSince = num(row.detail.idleSince);
                    return (
                      <tr key={row.id} className={row.dismissedAt ? 'saving-row is-dismissed' : 'saving-row'}>
                        <td>
                          <div className="row" style={{ gap: 6, minWidth: 0 }}>
                            {row.resourceId ? (
                              <Link href={`/p/${slug}/resources/${row.resourceId}`} className="truncate">
                                {row.resourceName ?? row.name}
                              </Link>
                            ) : (
                              <span className="truncate mono small">{row.name}</span>
                            )}
                            {url ? (
                              <a className="faint" href={url} target="_blank" rel="noreferrer" title={t('costs.savings.openConsole')}>
                                <Icon name="external" size={12} />
                              </a>
                            ) : null}
                          </div>
                          <div className="xs faint">{[row.account, row.location].filter(Boolean).join(' · ')}</div>
                          {row.dismissedAt ? <div className="xs faint">{t('costs.savings.dismissedBy', { by: row.dismissedBy ?? '—', ago: format.ago(row.dismissedAt) })}{row.note ? ` · ${row.note}` : ''}</div> : null}
                        </td>
                        <td className="hide-sm small">
                          <Detail row={row} />
                        </td>
                        <td className="hide-sm small">{kind === 'oversized' ? t('costs.savings.days', { days: 14 }) : idleSince !== null ? format.ago(idleSince) : '—'}</td>
                        <td className="num">
                          {row.monthly !== null && row.currency ? (
                            <MoneyCell value={row.monthly} currency={row.currency} />
                          ) : kind === 'oversized' && num(row.detail.resourceMonthly) !== null ? (
                            <span className="xs faint" title={t('costs.savings.notEstimatedHint')}>
                              {t('costs.savings.notEstimated')}
                            </span>
                          ) : (
                            <span className="xs faint" title={t('costs.savings.noPriceHint')}>
                              {t('costs.savings.noPrice')}
                            </span>
                          )}
                          {kind === 'oversized' && num(row.detail.resourceMonthly) !== null && row.currency ? (
                            <div className="xs faint">
                              {t('costs.savings.ofMonthly')} <MoneyCell value={num(row.detail.resourceMonthly) ?? 0} currency={row.currency} />
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {allowed('costs.savings.act') ? (
                            row.dismissedAt ? (
                              <button
                                type="button"
                                className="btn btn-sm btn-ghost"
                                disabled={pending}
                                onClick={() =>
                                  start(async () => {
                                    setResult(await restoreSavingAction(projectId, row.id));
                                    router.refresh();
                                  })
                                }
                              >
                                {t('costs.savings.restore')}
                              </button>
                            ) : (
                              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDismissing(row)}>
                                {t('costs.savings.dismiss')}
                              </button>
                            )
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        );
      })}

      {!active.length ? <Empty title={scan ? t('costs.savings.none') : t('costs.savings.notScanned')} body={scan ? t('costs.savings.noneBody') : t('costs.savings.notScannedBody')} /> : null}
      {dismissed.length ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowDismissed(!showDismissed)}>
          <Icon name={showDismissed ? 'eye' : 'filter'} size={14} />
          {showDismissed ? t('costs.savings.hideDismissed') : t('costs.savings.showDismissed', { count: dismissed.length })}
        </button>
      ) : null}
      {dismissing ? <DismissDialog projectId={projectId} row={dismissing} onClose={() => setDismissing(null)} /> : null}
    </div>
  );
}

function MoneyCell({ value, currency }: { value: number; currency: string }) {
  const money = useMoney(currency);
  return <span>{money.full(value)}</span>;
}
