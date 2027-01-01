'use client';

import { useState } from 'react';
import { dayOf, dayStart } from '@/core/onprem/dates';
import type { LicenceLimit, LicencePlan } from '@/core/onprem/licence';
import { renewalTerm, suggestedDates } from '@/core/onprem/licence';
import type { InstallationView, LicenceView, OnpremView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useNow } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';
import { Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { issueLicenceAction } from '../actions';
import type { Flash } from './onprem-bits';
import { Problem, useRun } from './onprem-bits';

export interface LimitDraft {
  key: string;
  value: string;
}

export const limitDrafts = (limits: readonly LicenceLimit[]): LimitDraft[] => limits.map((limit) => ({ key: limit.key, value: String(limit.value) }));
export const limitsFrom = (drafts: readonly LimitDraft[]): LicenceLimit[] => drafts.filter((draft) => draft.key.trim() || draft.value.trim()).map((draft) => ({ key: draft.key.trim(), value: draft.value.trim() ? Number(draft.value) : Number.NaN }));
export const wordsFrom = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

export function LimitRows({ limits, onChange }: { limits: LimitDraft[]; onChange: (limits: LimitDraft[]) => void }) {
  const t = useTranslator();
  const set = (index: number, change: Partial<LimitDraft>) => onChange(limits.map((limit, at) => (at === index ? { ...limit, ...change } : limit)));
  return (
    <div className="stack">
      {limits.map((limit, index) => (
        <div key={index} className="op-pair">
          <input className="input mono" aria-label={t('onprem.licence.limitKey')} placeholder="messages_per_month" value={limit.key} maxLength={60} spellCheck={false} autoComplete="off" onChange={(event) => set(index, { key: event.target.value })} />
          <input className="input mono" aria-label={t('onprem.licence.limitValue')} placeholder="100000" inputMode="numeric" value={limit.value} maxLength={13} autoComplete="off" onChange={(event) => set(index, { value: event.target.value.replace(/[^\d]/g, '') })} />
          <button type="button" className="icon-btn" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => onChange(limits.filter((_, at) => at !== index))}>
            <Icon name="x" size={14} />
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([...limits, { key: '', value: '' }])}>
          <Icon name="plus" size={14} />
          {t('onprem.licence.limitAdd')}
        </button>
      </div>
    </div>
  );
}

type Reach = 'any' | 'count' | 'machines';

interface Draft {
  plan: string;
  contract: string;
  startsOn: string;
  expiresOn: string;
  updatesOn: string;
  reach: Reach;
  servers: string;
  serverIds: string[];
  limits: LimitDraft[];
  features: string;
}

function planFields(plan: LicencePlan | null, countFrom: string): Pick<Draft, 'expiresOn' | 'updatesOn'> {
  const dates = suggestedDates(plan, countFrom);
  return { expiresOn: dates.expiresOn ?? '', updatesOn: dates.updatesOn ?? '' };
}

function draftOf(installation: InstallationView, current: LicenceView | null, today: string): Draft {
  const { plans } = installation.product;
  const plan = plans.find((item) => item.key === current?.plan) ?? (current ? null : (plans[0] ?? null));
  const term = renewalTerm(current, today);
  const known = current ? current.machines.map((machine) => machine.id).filter((id) => installation.servers.some((server) => server.id === id && server.machine)) : [];
  const count = current ? current.servers : (plan?.servers ?? null);
  return {
    plan: plan?.key ?? '',
    contract: current?.contract ?? '',
    startsOn: term.startsOn,
    ...planFields(plan, term.countFrom),
    reach: known.length ? 'machines' : count === null ? 'any' : 'count',
    servers: count === null ? '1' : String(count),
    serverIds: known,
    limits: limitDrafts(current ? current.limits : (plan?.limits ?? [])),
    features: (current ? current.features : (plan?.features ?? [])).join(', '),
  };
}

export function LicenceDialog({ data, installation, onClose, onDone }: { data: OnpremView; installation: InstallationView; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const today = dayOf(useNow());
  const { licence: current } = installation;
  const [draft, setDraft] = useState<Draft>(() => draftOf(installation, current, today));
  const { pending, failure, run } = useRun();
  const set = (change: Partial<Draft>) => setDraft((old) => ({ ...old, ...change }));
  const { plans } = installation.product;
  const plan = plans.find((item) => item.key === draft.plan) ?? null;
  const known = installation.servers.filter((server) => server.machine);
  const term = renewalTerm(current, today, draft.startsOn || today);
  const startsHint = term.gap ? t('onprem.licence.startsGap', { date: format.day(dayStart(term.startsOn)) }) : term.countFrom > term.startsOn ? t('onprem.licence.startsEarly', { date: format.day(current?.expiresAt) }) : t('onprem.licence.startsHint');
  const choosePlan = (key: string) => {
    const next = plans.find((item) => item.key === key) ?? null;
    set({
      plan: key,
      ...planFields(next, term.countFrom),
      ...(next ? { limits: limitDrafts(next.limits), features: next.features.join(', '), ...(draft.reach === 'machines' ? {} : { reach: next.servers === null ? ('any' as const) : ('count' as const), servers: String(next.servers ?? 1) }) } : {}),
    });
  };
  const save = () =>
    run(
      () =>
        issueLicenceAction(data.project.id, {
          plan: draft.plan,
          contract: draft.contract,
          startsOn: draft.startsOn,
          expiresOn: draft.expiresOn || null,
          updatesOn: draft.updatesOn || null,
          servers: draft.reach === 'count' ? Number(draft.servers) : null,
          serverIds: draft.reach === 'machines' ? draft.serverIds : [],
          limits: limitsFrom(draft.limits),
          features: wordsFrom(draft.features),
        }).then((outcome) => outcome ?? { ok: '' }),
      () => onDone({ tone: 'ok', text: t(current ? 'onprem.saved.renewed' : 'onprem.saved.licence') }),
    );
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={t(current ? 'onprem.licence.renewTitle' : 'onprem.licence.newTitle', { customer: installation.customer })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" form="op-licence" className="btn btn-primary" disabled={pending || (draft.reach === 'machines' && !draft.serverIds.length)}>
            <Icon name={pending ? 'refresh' : 'shield'} size={14} className={pending ? 'spin' : undefined} />
            {t(current ? 'onprem.licence.renew' : 'onprem.licence.create')}
          </button>
        </>
      }
    >
      <form
        id="op-licence"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {current ? <Notice>{t(installation.access === 'connected' ? 'onprem.licence.replacesSelf' : 'onprem.licence.replacesFile', { serial: current.serial })}</Notice> : null}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="op-plan">{t('onprem.licence.plan')}</label>
            <SelectBox id="op-plan" className="select" value={draft.plan} onChange={(event) => choosePlan(event.target.value)}>
              {plans.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.name}
                </option>
              ))}
              <option value="">{t('onprem.licence.planCustom')}</option>
            </SelectBox>
            <span className="xs muted">{plan ? t('onprem.licence.planHint', { months: plan.months === null ? t('onprem.licence.noEnd') : t('onprem.licence.months', { count: plan.months }) }) : t('onprem.licence.planCustomHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="op-contract">{t('onprem.licence.contract')}</label>
            <input id="op-contract" className="input" value={draft.contract} maxLength={120} autoComplete="off" onChange={(event) => set({ contract: event.target.value })} />
            <span className="xs muted">{t('onprem.licence.contractHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="op-starts">{t('onprem.licence.starts')}</label>
            <input id="op-starts" className="input" type="date" required value={draft.startsOn} onChange={(event) => set({ startsOn: event.target.value, ...(event.target.value ? planFields(plan, renewalTerm(current, today, event.target.value).countFrom) : {}) })} />
            <span className={term.gap ? 'xs error-text' : 'xs muted'}>{startsHint}</span>
          </div>
          <div className="field">
            <label htmlFor="op-expires">{t('onprem.licence.expires')}</label>
            <input id="op-expires" className="input" type="date" value={draft.expiresOn} min={draft.startsOn} onChange={(event) => set({ expiresOn: event.target.value })} />
            <span className="xs muted">{t('onprem.licence.expiresHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="op-updates">{t('onprem.licence.updates')}</label>
            <input id="op-updates" className="input" type="date" value={draft.updatesOn} min={draft.startsOn} onChange={(event) => set({ updatesOn: event.target.value })} />
            <span className="xs muted">{t('onprem.licence.updatesHint')}</span>
          </div>
          <Choices
            name="op-reach"
            label={t('onprem.licence.reach')}
            value={draft.reach}
            onChange={(reach) => set({ reach, ...(reach === 'machines' && !draft.serverIds.length ? { serverIds: known.map((server) => server.id) } : {}) })}
            options={[
              { value: 'any', title: t('onprem.licence.reach.any'), about: t('onprem.licence.reach.anyHint') },
              { value: 'count', title: t('onprem.licence.reach.count'), about: t('onprem.licence.reach.countHint') },
              { value: 'machines', title: t('onprem.licence.reach.machines'), about: t(known.length ? 'onprem.licence.reach.machinesHint' : 'onprem.licence.reach.machinesNone'), disabled: !known.length },
            ]}
          />
          {draft.reach === 'count' ? (
            <div className="field">
              <label htmlFor="op-servers">{t('onprem.licence.servers')}</label>
              <input id="op-servers" className="input" type="number" min={1} max={10000} required value={draft.servers} onChange={(event) => set({ servers: event.target.value })} />
            </div>
          ) : null}
          {draft.reach === 'machines' ? (
            <div className="field full">
              <span className="label">{t('onprem.licence.machines')}</span>
              <ul className="env-picks">
                {known.map((server) => (
                  <li key={server.id}>
                    <label className="check">
                      <input type="checkbox" checked={draft.serverIds.includes(server.id)} onChange={(event) => set({ serverIds: event.target.checked ? [...draft.serverIds, server.id] : draft.serverIds.filter((id) => id !== server.id) })} />
                      <span className="break">{server.name}</span>
                      <code className="xs muted">{server.machine}</code>
                    </label>
                  </li>
                ))}
              </ul>
              {draft.serverIds.length ? null : <span className="xs error-text">{t('onprem.licence.machinesPick')}</span>}
            </div>
          ) : null}
          <div className="field full">
            <span className="label">{t('onprem.licence.limits')}</span>
            <LimitRows limits={draft.limits} onChange={(limits) => set({ limits })} />
            <span className="xs muted">{t('onprem.licence.limitsHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="op-features">{t('onprem.licence.features')}</label>
            <input id="op-features" className="input mono" value={draft.features} placeholder="sso, audit-log" spellCheck={false} autoComplete="off" onChange={(event) => set({ features: event.target.value })} />
            <span className="xs muted">{t('onprem.licence.featuresHint')}</span>
          </div>
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}
