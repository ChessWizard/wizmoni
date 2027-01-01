'use client';

import { useState } from 'react';
import { checkDraft, draftOf, scriptPath } from '@/core/onprem/tool';
import { useAllowed } from '@/features/access/components/access-provider';
import type { InstallationView, MailView, OnpremView } from '@/services/onprem/view';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Kv, Panel } from '@/shared/ui/primitives';
import { removeInstallationAction, saveOwnPlaceAction } from '../actions';
import { InstallationForm } from './installation-form';
import type { Flash } from './onprem-bits';
import { AccessMark, Problem, useRun, useSince, useWhen } from './onprem-bits';
import { PlaceFields } from './place-fields';

const MAIL_TONE: Record<MailView['kind'], Tone> = { licence: 'ok', expiry: 'warn', updates: 'warn', release: 'accent', approval: 'info', result: 'muted' };

function Mails({ mails }: { mails: MailView[] }) {
  const t = useTranslator();
  const since = useSince();
  const when = useWhen();
  return (
    <Panel title={t('onprem.mails.title')} icon="send">
      {mails.length ? (
        <ul className="op-rows op-history">
          {mails.map((mail) => (
            <li key={mail.id}>
              <Chip tone={mail.error ? 'crit' : MAIL_TONE[mail.kind]}>{t(`onprem.mails.kind.${mail.kind}`)}</Chip>
              <div className="grow">
                <span className="small break">{mail.subject}</span>
                <p className="xs muted break">
                  {mail.recipients.join(', ')}
                  {mail.sentBy ? ` · ${mail.sentBy}` : ` · ${t('onprem.mails.auto')}`}
                </p>
                {mail.error ? <p className="xs error-text break">{t('onprem.mails.failed', { error: mail.error })}</p> : null}
              </div>
              <span className="xs muted" title={when(mail.sentAt)}>
                {since(mail.sentAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">{t('onprem.mails.none')}</p>
      )}
    </Panel>
  );
}

function RemoveDialog({ projectId, customer, onClose, onDone }: { projectId: string; customer: string; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [typed, setTyped] = useState('');
  const { pending, failure, run } = useRun();
  return (
    <Modal
      open
      onClose={onClose}
      title={t('onprem.remove.title', { customer })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={pending || typed.trim() !== customer}
            onClick={() =>
              run(
                () => removeInstallationAction(projectId, typed).then((outcome) => outcome ?? { ok: '' }),
                () => onDone({ tone: 'ok', text: t('onprem.saved.removed') }),
              )
            }
          >
            <Icon name={pending ? 'refresh' : 'trash'} size={14} className={pending ? 'spin' : undefined} />
            {t('onprem.remove.confirm')}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="small">{t('onprem.remove.body')}</p>
        <div className="field">
          <label htmlFor="op-remove">{t('onprem.remove.type', { customer })}</label>
          <input id="op-remove" className="input" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} />
        </div>
        <Problem failure={failure} />
      </div>
    </Modal>
  );
}

function Facts({ installation }: { installation: InstallationView }) {
  const t = useTranslator();
  return (
    <Kv
      items={[
        [t('onprem.field.product'), installation.product.name],
        [t('onprem.field.customer'), installation.customer],
        [t('onprem.field.contacts'), installation.contacts.map((contact) => (contact.name ? `${contact.name} <${contact.email}>` : contact.email)).join(', ') || '—'],
        [t('onprem.field.access'), <AccessMark key="access" access={installation.access} />],
        [t('onprem.field.mode'), t(`onprem.mode.${installation.mode}`)],
        [t('onprem.field.channel'), t(`onprem.channel.${installation.channel}`)],
        [t('onprem.field.autoMail'), t((installation.autoMail ? 'onprem.field.on' : 'onprem.field.off') satisfies MessageKey)],
        [t('onprem.place.title'), <span key="script" className="mono break">{scriptPath(installation.place)}</span>],
      ]}
    />
  );
}

function OwnPlace({ projectId, installation, onSaved }: { projectId: string; installation: InstallationView; onSaved: (flash: Flash) => void }) {
  const t = useTranslator();
  const [which, setWhich] = useState<'product' | 'own'>(installation.ownPlace ? 'own' : 'product');
  const [draft, setDraft] = useState(() => draftOf(installation.place));
  const { pending, failure, run } = useRun();
  const { slug, place } = installation.product;
  const { wrong } = checkDraft(slug, draft);
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        run(
          () => saveOwnPlaceAction(projectId, which === 'own' ? draft : null).then((outcome) => outcome ?? { ok: '' }),
          () => onSaved({ tone: 'ok', text: t('form.saved') }),
        );
      }}
    >
      <p className="small muted">{t('onprem.place.about')}</p>
      <Choices
        name="op-place-which"
        label={t('onprem.place.which')}
        value={which}
        onChange={setWhich}
        options={[
          { value: 'product', title: t('onprem.place.product'), about: <span className="mono break">{scriptPath(place)}</span> },
          { value: 'own', title: t('onprem.place.own'), about: t('onprem.place.ownHint') },
        ]}
      />
      {which === 'own' ? <PlaceFields id="op-own" slug={slug} draft={draft} wrong={wrong} onChange={setDraft} /> : null}
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || (which === 'own' && wrong.length > 0)}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t('common.save')}
        </button>
      </div>
    </form>
  );
}

export function OnpremSettings({ data, installation, onFlash }: { data: OnpremView; installation: InstallationView; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <Panel title={t('onprem.settings.title')} icon="settings">
        {allowed('onprem.manage') ? <InstallationForm key={`${installation.id}:${installation.access}:${installation.mode}`} data={data} onSaved={onFlash} /> : <Facts installation={installation} />}
      </Panel>
      {allowed('onprem.manage') ? (
        <Panel title={t('onprem.place.title')} icon="terminal">
          <OwnPlace key={`${installation.product.id}:${installation.ownPlace}`} projectId={data.project.id} installation={installation} onSaved={onFlash} />
        </Panel>
      ) : null}
      <Mails mails={installation.mails} />
      {allowed('onprem.manage') ? (
        <Panel title={t('onprem.remove.panel')} icon="alert">
          <div className="row spread wrap">
            <p className="small muted op-lede">{t('onprem.remove.about')}</p>
            <button type="button" className="btn btn-danger" onClick={() => setRemoving(true)}>
              <Icon name="trash" size={15} />
              {t('onprem.remove.confirm')}
            </button>
          </div>
        </Panel>
      ) : null}
      {removing ? (
        <RemoveDialog
          projectId={data.project.id}
          customer={installation.customer}
          onClose={() => setRemoving(false)}
          onDone={(flash) => {
            setRemoving(false);
            onFlash(flash);
          }}
        />
      ) : null}
    </>
  );
}
