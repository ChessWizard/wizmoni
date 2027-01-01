'use client';

import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { useId, useState, useTransition } from 'react';
import { repairFacts } from '@/core/cloudsec/repairs';
import { useAllowed } from '@/features/access/components/access-provider';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, DialogButtons, Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { RepairOffer } from '@/services/cloudsec';
import type { CloudActionResult } from '../cloud-actions';
import { acceptCloudAction, repairCloudAction } from '../cloud-actions';
import { useDynamic } from './scan-bits';
import { ACCEPT_OPTIONS } from './shared';

export interface CloudPlace {
  projectId: string;
  account: string;
  ownAddress: string | null;
  /** Called with what was said once something changed, so that the account is read again. */
  onDone: (result: CloudActionResult) => void;
}

export function CloudOutcome({ result }: { result: CloudActionResult | null }) {
  const say = useDynamic();
  if (!result) return null;
  return 'error' in result ? <Notice tone="crit">{say(result.error, result.params, result.error)}</Notice> : <Notice tone="ok">{say(result.ok, result.params, result.ok)}</Notice>;
}

function RepairDialog({ at, issue, offer, name, about, onClose }: { at: CloudPlace; issue: string; offer: RepairOffer; name: string; about?: string; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState('');
  const [result, setResult] = useState<CloudActionResult | null>(null);
  const [pending, start] = useTransition();
  const { words, needs, undo, asks, care } = repairFacts(offer.id);
  const sources = text.split(/[\s,;]+/).filter(Boolean);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    start(async () => {
      const outcome = await repairCloudAction(at.projectId, { account: at.account, issue, repair: offer.id, sources });
      setResult(outcome);
      if ('error' in outcome) return;
      at.onDone(outcome);
      router.refresh();
      onClose();
    });
  };
  return (
    <Modal open onClose={onClose} title={t(`cloudsec.fix.${words}.label`)} footer={<DialogButtons form={id} onCancel={onClose} pending={pending} disabled={asks === 'sources' && !sources.length} icon="wrench" label={t(`cloudsec.fix.${words}.label`)} />}>
      <form id={id} className="stack" onSubmit={submit}>
        <p className="small break">
          <b>{name}</b>
        </p>
        {about ? <p className="small muted">{about}</p> : null}
        <p className="small">{t(`cloudsec.fix.${words}.confirm`, { name })}</p>
        {asks === 'sources' ? (
          <div className="field">
            <label htmlFor={`${id}-sources`}>{t('cloudsec.sources')}</label>
            <textarea id={`${id}-sources`} className="input mono" rows={4} value={text} placeholder={'203.0.113.10\n198.51.100.0/24'} spellCheck={false} onChange={(event) => setText(event.target.value)} />
            <span className="hint">{t('cloudsec.sourcesHint')}</span>
            {at.ownAddress && !sources.includes(at.ownAddress) ? (
              <button type="button" className="btn btn-sm btn-ghost sec-add" onClick={() => setText([...sources, at.ownAddress].join('\n'))}>
                <Icon name="plus" size={14} />
                {t('cloudsec.sourcesOwn', { address: at.ownAddress })}
              </button>
            ) : null}
          </div>
        ) : null}
        {care ? <Notice tone="warn">{t('cloudsec.fix.care')}</Notice> : null}
        <p className="small muted">{undo ? t('cloudsec.fix.undoable') : t('cloudsec.fix.final')}</p>
        <p className="xs faint break">{t('cloudsec.fix.needs', { needs })}</p>
        <CloudOutcome result={result} />
      </form>
    </Modal>
  );
}

/** The buttons that repair one thing; people who may only look get the command instead. */
export function RepairButtons({ at, issue, offers, name, about }: { at: CloudPlace; issue: string; offers: readonly RepairOffer[]; name: string; about?: string }) {
  const t = useTranslator();
  const allowed = useAllowed();
  const [open, setOpen] = useState<RepairOffer | null>(null);
  if (!offers.length || !allowed('security.cloud.change')) return null;
  return (
    <>
      {offers.map((offer, index) => (
        <button key={offer.id} type="button" className={`btn btn-sm${index ? '' : ' btn-primary'}`} onClick={() => setOpen(offer)}>
          <Icon name="wrench" size={14} />
          {t(`cloudsec.fix.${repairFacts(offer.id).words}.label`)}
        </button>
      ))}
      {open ? <RepairDialog at={at} issue={issue} offer={open} name={name} about={about} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

export function RepairCommands({ offers }: { offers: readonly { command: string }[] }) {
  const t = useTranslator();
  const commands = [...new Set(offers.map((offer) => offer.command).filter(Boolean))];
  if (!commands.length) return null;
  return (
    <details className="sec-details">
      <summary>{t('cloudsec.byHand')}</summary>
      <div className="stack" style={{ gap: 6 }}>
        {commands.map((command) => (
          <CommandBlock key={command} command={command} />
        ))}
      </div>
    </details>
  );
}

export function AcceptIssue({ at, issue, name, onClose }: { at: CloudPlace; issue: string; name: string; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const id = useId();
  const [note, setNote] = useState('');
  const [days, setDays] = useState('90');
  const [result, setResult] = useState<CloudActionResult | null>(null);
  const [pending, start] = useTransition();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    start(async () => {
      const outcome = await acceptCloudAction(at.projectId, { account: at.account, issue, note, days: days === 'never' ? null : Number(days) });
      setResult(outcome);
      if ('error' in outcome) return;
      at.onDone(outcome);
      router.refresh();
      onClose();
    });
  };
  return (
    <Modal open onClose={onClose} title={t('security.accept.title', { name })} footer={<DialogButtons form={id} onCancel={onClose} pending={pending} disabled={note.trim().length < 3} icon="check" label={t('security.accept.submit')} />}>
      <form id={id} className="stack" onSubmit={submit}>
        <p className="small muted">{t('cloudsec.accept.body')}</p>
        <div className="field">
          <label htmlFor={`${id}-note`}>{t('security.accept.note')}</label>
          <textarea id={`${id}-note`} className="input" rows={3} maxLength={500} value={note} placeholder={t('security.accept.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={`${id}-days`}>{t('security.accept.until')}</label>
          <SelectBox id={`${id}-days`} className="select" value={days} onChange={(event) => setDays(event.target.value)}>
            {ACCEPT_OPTIONS.map((option) => (
              <option key={option ?? 'never'} value={option === null ? 'never' : String(option)}>
                {option === null ? t('security.accept.never') : t('security.accept.days', { days: option })}
              </option>
            ))}
          </SelectBox>
        </div>
        <CloudOutcome result={result} />
      </form>
    </Modal>
  );
}
