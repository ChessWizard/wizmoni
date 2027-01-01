'use client';

import { useState } from 'react';
import type { UpgradeKind } from '@/core/onprem/upgrade';
import type { InstallationView, OnpremView, UpgradeView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { planUpgradeAction, recordApprovalAction, renewApprovalAction } from '../actions';
import type { Flash } from './onprem-bits';
import { Problem, useRun, useWhen } from './onprem-bits';

function localInput(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function tomorrowNight(now: number): number {
  const at = new Date(now);
  at.setDate(at.getDate() + 1);
  at.setHours(22, 0, 0, 0);
  return at.getTime();
}

interface Sent {
  url: string | null;
  mail: 'sent' | 'none' | 'failed';
}

function SentLink({ sent }: { sent: Sent }) {
  const t = useTranslator();
  return (
    <div className="stack">
      <Notice tone={sent.mail === 'sent' ? 'ok' : sent.mail === 'failed' ? 'warn' : 'info'}>{t(`onprem.plan.mail.${sent.mail}`)}</Notice>
      {sent.url ? (
        <>
          <p className="small muted">{t('onprem.plan.linkHint')}</p>
          <div className="env-token">
            <code className="small break">{sent.url}</code>
            <CopyButton text={sent.url} />
          </div>
        </>
      ) : (
        <Notice tone="warn">{t('onprem.plan.noAddress')}</Notice>
      )}
    </div>
  );
}

function MailSwitch({ data, installation, checked, onChange }: { data: OnpremView; installation: InstallationView; checked: boolean; onChange: (checked: boolean) => void }) {
  const t = useTranslator();
  const ready = data.mailReady && installation.contacts.length > 0;
  return (
    <label className={ready ? 'env-switch' : 'env-switch is-disabled'}>
      <input type="checkbox" checked={ready && checked} disabled={!ready} onChange={(event) => onChange(event.target.checked)} />
      <span>
        <strong>{t('onprem.plan.sendMail')}</strong>
        <span className="xs muted">{ready ? t('onprem.plan.sendMailTo', { recipients: installation.contacts.map((contact) => contact.email).join(', ') }) : t(data.mailReady ? 'onprem.mail.noContacts' : 'onprem.mail.noServer')}</span>
      </span>
    </label>
  );
}

export function PlanDialog({ data, installation, kind, version, onClose, onDone }: { data: OnpremView; installation: InstallationView; kind: UpgradeKind; version: string; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const now = useNow();
  const [startsAt, setStartsAt] = useState(() => localInput(tomorrowNight(now)));
  const [hours, setHours] = useState('2');
  const [asking, setAsking] = useState<'ask' | 'agreed'>('ask');
  const [approvedBy, setApprovedBy] = useState('');
  const [note, setNote] = useState('');
  const [mail, setMail] = useState(true);
  const [sent, setSent] = useState<Sent | null>(null);
  const { pending, failure, run } = useRun();
  const servers = installation.servers.filter((server) => server.connected).map((server) => server.name);
  const finish = () => onDone({ tone: 'ok', text: t('onprem.saved.planned') });
  const title = t(kind === 'rollback' ? 'onprem.plan.titleBack' : 'onprem.plan.title', { version });
  if (sent)
    return (
      <Modal
        open
        onClose={finish}
        title={title}
        footer={
          <button type="button" className="btn btn-primary" onClick={finish}>
            {t('common.close')}
          </button>
        }
      >
        <SentLink sent={sent} />
      </Modal>
    );
  return (
    <Modal open size="lg" onClose={onClose} title={title} footer={<DialogButtons form="op-plan" onCancel={onClose} pending={pending} icon="calendar" label={t(asking === 'ask' ? 'onprem.plan.ask' : 'onprem.plan.save')} />}>
      <form
        id="op-plan"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => planUpgradeAction(data.project.id, kind, { version, startsAt: new Date(startsAt).getTime(), hours: Number(hours), note, ask: asking === 'ask', approvedBy }, mail && data.mailReady && installation.contacts.length > 0),
            (outcome) => (asking === 'ask' ? setSent({ url: outcome.url, mail: outcome.mail }) : finish()),
          );
        }}
      >
        <Notice>{t(kind === 'rollback' ? 'onprem.plan.whatBack' : 'onprem.plan.what', { from: installation.version ?? '—', version, servers: servers.join(' → ') })}</Notice>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="op-starts-at">{t('onprem.plan.startsAt')}</label>
            <input id="op-starts-at" className="input" type="datetime-local" required value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
            <span className="xs muted">{t('onprem.plan.startsAtHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="op-hours">{t('onprem.plan.hours')}</label>
            <input id="op-hours" className="input" type="number" min={0.5} max={72} step={0.5} required value={hours} onChange={(event) => setHours(event.target.value)} />
            <span className="xs muted">{t('onprem.plan.hoursHint')}</span>
          </div>
          <Choices
            name="op-ask"
            label={t('onprem.plan.approval')}
            value={asking}
            onChange={setAsking}
            options={[
              { value: 'ask', title: t('onprem.plan.approval.ask'), about: t('onprem.plan.approval.askHint'), icon: 'send' },
              { value: 'agreed', title: t('onprem.plan.approval.agreed'), about: t('onprem.plan.approval.agreedHint'), icon: 'check' },
            ]}
          />
          {asking === 'ask' ? (
            <div className="field full">
              <MailSwitch data={data} installation={installation} checked={mail} onChange={setMail} />
            </div>
          ) : (
            <div className="field full">
              <label htmlFor="op-approved-by">{t('onprem.plan.approvedBy')}</label>
              <input id="op-approved-by" className="input" required maxLength={120} autoComplete="off" value={approvedBy} onChange={(event) => setApprovedBy(event.target.value)} />
              <span className="xs muted">{t('onprem.plan.approvedByHint')}</span>
            </div>
          )}
          <div className="field full">
            <label htmlFor="op-plan-note">{t('onprem.plan.note')}</label>
            <textarea id="op-plan-note" className="input" rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
            <span className="xs muted">{t('onprem.plan.noteHint')}</span>
          </div>
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

export function ApprovalDialog({ data, installation, upgrade, onClose, onDone }: { data: OnpremView; installation: InstallationView; upgrade: UpgradeView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const when = useWhen();
  const [name, setName] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal open onClose={onClose} title={t('onprem.approve.title', { version: upgrade.to })} footer={<DialogButtons form="op-approve" onCancel={onClose} pending={pending} disabled={!name.trim()} icon="check" label={t('onprem.approve.save')} />}>
      <form
        id="op-approve"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => recordApprovalAction(data.project.id, upgrade.id, name).then((outcome) => outcome ?? { ok: '' }),
            () => onDone({ tone: 'ok', text: t('onprem.saved.approved') }),
          );
        }}
      >
        <p className="small muted">{t('onprem.approve.body', { customer: installation.customer, version: upgrade.to, start: upgrade.startsAt ? when(upgrade.startsAt) : '—' })}</p>
        <div className="field">
          <label htmlFor="op-approve-name">{t('onprem.plan.approvedBy')}</label>
          <input id="op-approve-name" className="input" required maxLength={120} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

export function AskAgainDialog({ data, installation, upgrade, onClose, onDone }: { data: OnpremView; installation: InstallationView; upgrade: UpgradeView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [mail, setMail] = useState(true);
  const [sent, setSent] = useState<Sent | null>(null);
  const { pending, failure, run } = useRun();
  const finish = () => onDone({ tone: 'ok', text: t('onprem.saved.asked') });
  return (
    <Modal
      open
      onClose={sent ? finish : onClose}
      title={t('onprem.askAgain.title', { version: upgrade.to })}
      footer={
        sent ? (
          <button type="button" className="btn btn-primary" onClick={finish}>
            {t('common.close')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {t('common.cancel')}
            </button>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => renewApprovalAction(data.project.id, upgrade.id, mail && data.mailReady && installation.contacts.length > 0), (outcome) => setSent({ url: outcome.url, mail: outcome.mail }))}>
              <Icon name={pending ? 'refresh' : 'link'} size={14} className={pending ? 'spin' : undefined} />
              {t('onprem.askAgain.create')}
            </button>
          </>
        )
      }
    >
      {sent ? (
        <SentLink sent={sent} />
      ) : (
        <div className="stack">
          <p className="small muted">{t('onprem.askAgain.body')}</p>
          <MailSwitch data={data} installation={installation} checked={mail} onChange={setMail} />
          <Problem failure={failure} />
        </div>
      )}
    </Modal>
  );
}
