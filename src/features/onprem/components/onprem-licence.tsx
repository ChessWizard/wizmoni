'use client';

import type { ReactNode } from 'react';
import { useState } from 'react';
import { daysSince, daysUntil } from '@/core/onprem/dates';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InstallationView, LicenceView, OnpremView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { ButtonLink, Chip, Empty, Kv, Notice, Panel } from '@/shared/ui/primitives';
import type { MailRequest } from '../actions';
import { withdrawLicenceAction } from '../actions';
import { LicenceDialog } from './licence-dialog';
import { MailDialog } from './mail-dialog';
import type { Flash, Rights } from './onprem-bits';
import { DownloadButton, LicenceChip, Problem, ToolCommand, useRun } from './onprem-bits';

function share(from: number, to: number, at: number): number {
  return to <= from ? 1 : Math.min(1, Math.max(0, (at - from) / (to - from)));
}

function Span({ licence }: { licence: LicenceView }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  if (licence.expiresAt === null) return null;
  const left = daysUntil(licence.expiresAt, now);
  const tone = licence.state === 'expired' || left <= 7 ? 'crit' : licence.state === 'expiring' ? 'warn' : 'ok';
  const updates = licence.updatesUntil !== null && licence.updatesUntil !== licence.expiresAt ? share(licence.startsAt, licence.expiresAt, licence.updatesUntil) : null;
  return (
    <div className="op-span">
      <div className="meter" role="img" aria-label={t('onprem.licence.spanLabel', { from: format.day(licence.startsAt), to: format.day(licence.expiresAt) })}>
        <span className={`fill ${tone}`} style={{ width: `${share(licence.startsAt, licence.expiresAt, now) * 100}%` }} />
        {updates === null ? null : <span className="op-span-mark" style={{ left: `${updates * 100}%` }} title={t('onprem.licence.updatesMark', { date: format.day(licence.updatesUntil) })} />}
      </div>
      <div className="row spread xs muted">
        <span>{format.day(licence.startsAt)}</span>
        <strong>{licence.state === 'expired' ? t('onprem.licence.over', { count: daysSince(licence.expiresAt, now) }) : licence.state === 'waiting' ? t('onprem.licence.startsIn', { count: daysUntil(licence.startsAt, now) }) : t('onprem.licence.left', { count: left })}</strong>
        <span>{format.day(licence.expiresAt)}</span>
      </div>
    </div>
  );
}

function reachText(t: ReturnType<typeof useTranslator>, licence: LicenceView): string {
  if (licence.machines.length) return t('onprem.licence.onMachines', { names: licence.machines.map((machine) => machine.name).join(', ') });
  return licence.servers === null ? t('onprem.licence.anyServers') : t('onprem.licence.upTo', { count: licence.servers });
}

function WithdrawDialog({ projectId, licence, onClose, onDone }: { projectId: string; licence: LicenceView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [reason, setReason] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('onprem.licence.withdrawTitle', { serial: licence.serial })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-danger" disabled={pending || !reason.trim()} onClick={() => run(() => withdrawLicenceAction(projectId, licence.id, reason).then((outcome) => outcome ?? { ok: '' }), () => onDone({ tone: 'ok', text: t('onprem.saved.withdrawn') }))}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('onprem.licence.withdraw')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small muted">{t('onprem.licence.withdrawBody')}</p>
        <div className="field">
          <label htmlFor="op-withdraw">{t('onprem.licence.withdrawReason')}</label>
          <textarea id="op-withdraw" className="input" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

type Open = { kind: 'issue' } | { kind: 'withdraw' } | { kind: 'mail'; request: MailRequest } | null;

function Current({ installation, licence, onOpen }: { installation: InstallationView; licence: LicenceView; onOpen: (open: Open) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const file = installation.access !== 'connected';
  const never = t('onprem.licence.noEnd');
  const rows: [ReactNode, ReactNode][] = [
    [t('onprem.licence.serial'), <code key="serial">{licence.serial}</code>],
    [t('onprem.licence.plan'), licence.planName || t('onprem.licence.planCustom')],
    ...(licence.contract ? ([[t('onprem.licence.contract'), licence.contract]] as [ReactNode, ReactNode][]) : []),
    [t('onprem.licence.expires'), licence.expiresAt === null ? never : format.day(licence.expiresAt)],
    [t('onprem.licence.updates'), licence.updatesUntil === null ? never : format.day(licence.updatesUntil)],
    [t('onprem.licence.reach'), reachText(t, licence)],
    ...(licence.limits.length ? ([[t('onprem.licence.limits'), <span key="limits" className="row wrap">{licence.limits.map((limit) => <Chip key={limit.key}>{limit.key} · {format.number(limit.value)}</Chip>)}</span>]] as [ReactNode, ReactNode][]) : []),
    ...(licence.features.length ? ([[t('onprem.licence.features'), <span key="features" className="row wrap">{licence.features.map((feature) => <Chip key={feature}>{feature}</Chip>)}</span>]] as [ReactNode, ReactNode][]) : []),
    [t('onprem.licence.issued'), licence.createdBy ? t('onprem.licence.issuedBy', { date: format.date(licence.createdAt), name: licence.createdBy }) : format.date(licence.createdAt)],
  ];
  const missing = installation.servers.filter((server) => server.connected && !server.licenceCurrent);
  return (
    <Panel
      title={t('onprem.licence.current')}
      icon="shield"
      glow
      actions={
        <>
          <LicenceChip state={licence.state} />
          {allowed('onprem.licences') ? (
            <button type="button" className="btn btn-sm btn-primary" disabled={!installation.product.signs} onClick={() => onOpen({ kind: 'issue' })}>
              <Icon name="refresh" size={14} />
              {t('onprem.licence.renew')}
            </button>
          ) : null}
        </>
      }
    >
      <div className="stack-lg">
        <Span licence={licence} />
        <Kv items={rows} />
        <ul className="op-delivery">
          <li data-on={licence.deliveredAt !== null}>
            <Icon name={licence.deliveredAt === null ? 'clock' : 'check'} size={15} />
            <span className="small">{licence.deliveredAt === null ? t(file ? 'onprem.licence.notDeliveredFile' : 'onprem.licence.notDelivered') : t('onprem.licence.delivered', { date: format.date(licence.deliveredAt) })}</span>
          </li>
          <li data-on={licence.installedAt !== null}>
            <Icon name={licence.installedAt === null ? 'clock' : 'check'} size={15} />
            <span className="small">{licence.installedAt === null ? t(file ? 'onprem.licence.notInstalledFile' : 'onprem.licence.notInstalled') : missing.length ? t('onprem.licence.installedSome', { names: missing.map((server) => server.name).join(', ') }) : t('onprem.licence.installed', { date: format.date(licence.installedAt) })}</span>
          </li>
        </ul>
        {allowed('onprem.download') || allowed('onprem.mail') || allowed('onprem.licences') ? (
          <div className="row wrap">
            {allowed('onprem.download') ? (
              <DownloadButton path={`/api/installations/${installation.id}/licence`} name="licence.jwt" primary={file && licence.deliveredAt === null}>
                {t('onprem.licence.download')}
              </DownloadButton>
            ) : null}
            {allowed('onprem.mail') ? (
              <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'mail', request: { kind: 'licence' } })}>
                <Icon name="send" size={14} />
                {t('onprem.licence.mail')}
              </button>
            ) : null}
            {allowed('onprem.mail') && (licence.state === 'expiring' || licence.state === 'expired') ? (
              <button type="button" className="btn btn-sm" onClick={() => onOpen({ kind: 'mail', request: { kind: 'expiry' } })}>
                <Icon name="bell" size={14} />
                {t('onprem.licence.remind')}
              </button>
            ) : null}
            {allowed('onprem.licences') ? (
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => onOpen({ kind: 'withdraw' })}>
                <Icon name="x" size={14} />
                {t('onprem.licence.withdraw')}
              </button>
            ) : null}
          </div>
        ) : null}
        <p className="xs muted">{t(file ? 'onprem.licence.fileHelp' : 'onprem.licence.selfHelp')}</p>
        {file ? <ToolCommand installation={installation} lines={['licence install licence.jwt']} /> : null}
      </div>
    </Panel>
  );
}

function Before({ licences }: { licences: LicenceView[] }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <Panel title={t('onprem.licence.before')} icon="clock">
      <ul className="op-rows">
        {licences.map((licence) => (
          <li key={licence.id}>
            <LicenceChip state={licence.state} />
            <div className="grow">
              <div className="row wrap small">
                <code>{licence.serial}</code>
                <span className="muted">{licence.planName || t('onprem.licence.planCustom')}</span>
              </div>
              <p className="xs muted break">
                {licence.expiresAt === null ? t('onprem.licence.fromOn', { from: format.day(licence.startsAt) }) : t('onprem.licence.fromTo', { from: format.day(licence.startsAt), to: format.day(licence.expiresAt) })}
                {licence.reason ? ` · ${licence.reason}` : ''}
              </p>
            </div>
            <span className="xs muted">{licence.createdBy ? t('onprem.licence.issuedBy', { date: format.date(licence.createdAt), name: licence.createdBy }) : format.date(licence.createdAt)}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function OnpremLicence({ data, installation, rights, onFlash }: { data: OnpremView; installation: InstallationView; rights: Rights; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [open, setOpen] = useState<Open>(null);
  const { licence, product } = installation;
  const close = () => setOpen(null);
  const done = (flash: Flash) => {
    setOpen(null);
    onFlash(flash);
  };
  const before = installation.licences.filter((item) => item.id !== licence?.id);
  return (
    <>
      {!product.signs ? (
        <Notice tone="warn">
          <div className="row spread wrap">
            <span>{t('onprem.licence.noKey', { product: product.name })}</span>
            {rights.productSetup ? (
              <ButtonLink href={`/products/${product.id}?tab=keys`} small>
                {t('onprem.licence.openKeys')}
              </ButtonLink>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {licence ? (
        <Current installation={installation} licence={licence} onOpen={setOpen} />
      ) : (
        <div className="panel">
          <Empty
            title={t(installation.withdrawnLicence ? 'onprem.licence.gone' : 'onprem.licence.empty')}
            body={installation.withdrawnLicence ? t('onprem.licence.goneBody', { serial: installation.withdrawnLicence }) : t('onprem.licence.emptyBody')}
            action={
              allowed('onprem.licences') && product.signs ? (
                <button type="button" className="btn btn-primary" onClick={() => setOpen({ kind: 'issue' })}>
                  <Icon name="plus" size={16} />
                  {t('onprem.licence.create')}
                </button>
              ) : undefined
            }
          />
        </div>
      )}
      {before.length ? <Before licences={before} /> : null}
      {open?.kind === 'issue' ? <LicenceDialog data={data} installation={installation} onClose={close} onDone={done} /> : null}
      {open?.kind === 'withdraw' && licence ? <WithdrawDialog projectId={data.project.id} licence={licence} onClose={close} onDone={done} /> : null}
      {open?.kind === 'mail' ? <MailDialog data={data} request={open.request} onClose={close} onDone={done} /> : null}
    </>
  );
}
