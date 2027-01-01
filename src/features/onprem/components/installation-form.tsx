'use client';

import { useState } from 'react';
import type { InstallAccess, UpgradeMode } from '@/core/onprem/access';
import { ACCESS_ABILITIES, INSTALL_ACCESS, UPGRADE_MODES, can, modeFor, modesFor } from '@/core/onprem/access';
import type { Contact, CustomerLanguage } from '@/core/onprem/model';
import type { Channel } from '@/core/onprem/release';
import { CHANNELS } from '@/core/onprem/release';
import type { OnpremView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { setUpInstallationAction, updateInstallationAction } from '../actions';
import type { Flash } from './onprem-bits';
import { ACCESS_ICON, Problem, useRun } from './onprem-bits';

interface Draft {
  productId: string;
  customer: string;
  contacts: Contact[];
  language: CustomerLanguage;
  access: InstallAccess;
  mode: UpgradeMode;
  channel: Channel;
  autoMail: boolean;
  notes: string;
  version: string;
}

function draftOf(data: OnpremView, language: CustomerLanguage): Draft {
  const { installation } = data;
  if (!installation) return { productId: data.products[0]?.id ?? '', customer: '', contacts: [{ name: '', email: '' }], language, access: 'connected', mode: 'customer', channel: 'stable', autoMail: false, notes: '', version: '' };
  return {
    productId: installation.product.id,
    customer: installation.customer,
    contacts: installation.contacts.length ? installation.contacts : [{ name: '', email: '' }],
    language: installation.language,
    access: installation.access,
    mode: installation.mode,
    channel: installation.channel,
    autoMail: installation.autoMail,
    notes: installation.notes,
    version: '',
  };
}

export function AbilityList({ access }: { access: InstallAccess }) {
  const t = useTranslator();
  return (
    <ul className="op-abilities">
      {ACCESS_ABILITIES.map((ability) => {
        const works = can(access, ability);
        return (
          <li key={ability} data-on={works}>
            <Icon name={works ? 'check' : 'edit'} size={14} />
            <span>
              <strong>{t(`onprem.ability.${ability}`)}</strong>
              <span className="xs muted">{t(works ? `onprem.ability.${ability}.self` : `onprem.ability.${ability}.hand`)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ContactRows({ contacts, onChange }: { contacts: Contact[]; onChange: (contacts: Contact[]) => void }) {
  const t = useTranslator();
  const set = (index: number, change: Partial<Contact>) => onChange(contacts.map((contact, at) => (at === index ? { ...contact, ...change } : contact)));
  return (
    <div className="field full">
      <span className="label">{t('onprem.field.contacts')}</span>
      <div className="stack">
        {contacts.map((contact, index) => (
          <div key={index} className="op-pair">
            <input className="input" aria-label={t('onprem.field.contactName')} placeholder={t('onprem.field.contactName')} value={contact.name} maxLength={80} autoComplete="off" onChange={(event) => set(index, { name: event.target.value })} />
            <input className="input" type="email" aria-label={t('onprem.field.contactEmail')} placeholder={t('onprem.field.contactEmail')} value={contact.email} maxLength={200} autoComplete="off" onChange={(event) => set(index, { email: event.target.value })} />
            <button type="button" className="icon-btn" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => onChange(contacts.filter((_, at) => at !== index))}>
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
        {contacts.length < 10 ? (
          <div>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([...contacts, { name: '', email: '' }])}>
              <Icon name="plus" size={14} />
              {t('onprem.field.contactAdd')}
            </button>
          </div>
        ) : null}
        <span className="xs muted">{t('onprem.field.contactsHint')}</span>
      </div>
    </div>
  );
}

export function InstallationForm({ data, onSaved }: { data: OnpremView; onSaved: (flash: Flash) => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState<Draft>(() => draftOf(data, t.locale));
  const { pending, failure, run } = useRun();
  const { installation } = data;
  const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
  const modes = modesFor(draft.access);
  const fixed = Boolean(installation?.licences.length);
  const save = () => {
    const input = { ...draft, contacts: draft.contacts.filter((contact) => contact.name.trim() || contact.email.trim()) };
    run(
      () => (installation ? updateInstallationAction(data.project.id, input) : setUpInstallationAction(data.project.id, input)).then((outcome) => outcome ?? { ok: '' }),
      () => onSaved({ tone: 'ok', text: t(installation ? 'form.saved' : 'onprem.saved.created') }),
    );
  };
  return (
    <form
      className="form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="op-product">{t('onprem.field.product')}</label>
          <SelectBox id="op-product" className="select" value={draft.productId} disabled={fixed} onChange={(event) => set({ productId: event.target.value })}>
            {data.products.map((product) => (
              <option key={product.id} value={product.id}>
                {product.name}
              </option>
            ))}
          </SelectBox>
          <span className="xs muted">{t(fixed ? 'onprem.field.productFixed' : 'onprem.field.productHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="op-customer">{t('onprem.field.customer')}</label>
          <input id="op-customer" className="input" value={draft.customer} maxLength={120} required autoComplete="off" onChange={(event) => set({ customer: event.target.value })} />
          <span className="xs muted">{t('onprem.field.customerHint')}</span>
        </div>
        <Choices
          name="op-access"
          label={t('onprem.field.access')}
          value={draft.access}
          onChange={(access) => set({ access, mode: modeFor(access, draft.mode) })}
          options={INSTALL_ACCESS.map((access) => ({ value: access, title: t(`onprem.access.${access}`), about: t(`onprem.access.${access}Hint`), icon: ACCESS_ICON[access] }))}
        />
        <div className="field full">
          <AbilityList access={draft.access} />
        </div>
        <Choices name="op-mode" label={t('onprem.field.mode')} value={draft.mode} onChange={(mode) => set({ mode })} options={UPGRADE_MODES.map((mode) => ({ value: mode, title: t(`onprem.mode.${mode}`), about: t(modes.includes(mode) ? `onprem.mode.${mode}Hint` : 'onprem.mode.needsConnection'), disabled: !modes.includes(mode) }))} />
        <Choices name="op-channel" label={t('onprem.field.channel')} value={draft.channel} onChange={(channel) => set({ channel })} options={CHANNELS.map((channel) => ({ value: channel, title: t(`onprem.channel.${channel}`), about: t(`onprem.channel.${channel}Hint`) }))} />
        <ContactRows contacts={draft.contacts} onChange={(contacts) => set({ contacts })} />
        <div className="field">
          <label htmlFor="op-language">{t('onprem.field.language')}</label>
          <SelectBox id="op-language" className="select" value={draft.language} onChange={(event) => set({ language: event.target.value as CustomerLanguage })}>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </SelectBox>
          <span className="xs muted">{t('onprem.field.languageHint')}</span>
        </div>
        {installation ? null : (
          <div className="field">
            <label htmlFor="op-version">{t('onprem.field.version')}</label>
            <input id="op-version" className="input mono" value={draft.version} maxLength={60} placeholder="1.5.0" autoComplete="off" spellCheck={false} onChange={(event) => set({ version: event.target.value })} />
            <span className="xs muted">{t('onprem.field.versionHint')}</span>
          </div>
        )}
        <div className="field full">
          <label className="env-switch">
            <input type="checkbox" checked={draft.autoMail} onChange={(event) => set({ autoMail: event.target.checked })} />
            <span>
              <strong>{t('onprem.field.autoMail')}</strong>
              <span className="xs muted">{t(data.mailReady ? 'onprem.field.autoMailHint' : 'onprem.field.autoMailNoServer')}</span>
            </span>
          </label>
        </div>
        <div className="field full">
          <label htmlFor="op-notes">{t('onprem.field.notes')}</label>
          <textarea id="op-notes" className="input" rows={3} value={draft.notes} maxLength={4000} placeholder={t('onprem.field.notesPlaceholder')} onChange={(event) => set({ notes: event.target.value })} />
        </div>
      </div>
      <Problem failure={failure} />
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={pending || !draft.productId || !draft.customer.trim()}>
          <Icon name={pending ? 'refresh' : 'check'} size={15} className={pending ? 'spin' : undefined} />
          {t(installation ? 'common.save' : 'onprem.setup.create')}
        </button>
      </div>
    </form>
  );
}
