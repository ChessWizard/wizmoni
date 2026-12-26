'use client';

import { useState } from 'react';
import type { LicencePlan } from '@/core/onprem/licence';
import { useAllowed } from '@/features/access/components/access-provider';
import type { ProductView } from '@/services/onprem/view';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, DialogButtons, Modal } from '@/shared/ui/interactive';
import { Chip, Empty } from '@/shared/ui/primitives';
import type { LimitDraft } from '@/features/onprem/components/licence-dialog';
import { LimitRows, limitDrafts, limitsFrom, wordsFrom } from '@/features/onprem/components/licence-dialog';
import type { Flash } from '@/features/onprem/components/onprem-bits';
import { Problem, useConfirmed, useRun } from '@/features/onprem/components/onprem-bits';
import { savePlansAction } from '../actions';

interface Draft {
  name: string;
  key: string;
  months: string;
  updatesMonths: string;
  servers: string;
  limits: LimitDraft[];
  features: string;
}

const text = (value: number | null) => (value === null ? '' : String(value));
const number = (value: string) => (value.trim() ? Number(value) : null);
const keyFrom = (name: string) =>
  name
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

function draftOf(plan: LicencePlan | null): Draft {
  return plan ? { name: plan.name, key: plan.key, months: text(plan.months), updatesMonths: text(plan.updatesMonths), servers: text(plan.servers), limits: limitDrafts(plan.limits), features: plan.features.join(', ') } : { name: '', key: '', months: '12', updatesMonths: '12', servers: '', limits: [], features: '' };
}

function PlanEditor({ product, plan, onClose, onDone }: { product: ProductView; plan: LicencePlan | null; onClose: () => void; onDone: (flash: Flash) => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState<Draft>(() => draftOf(plan));
  const { pending, failure, run } = useRun();
  const set = (change: Partial<Draft>) => setDraft((old) => ({ ...old, ...change }));
  const save = () => {
    const next = { key: draft.key.trim() || keyFrom(draft.name), name: draft.name, months: number(draft.months), updatesMonths: number(draft.updatesMonths), servers: number(draft.servers), limits: limitsFrom(draft.limits), features: wordsFrom(draft.features) };
    const plans = plan ? product.plans.map((item) => (item.key === plan.key ? next : item)) : [...product.plans, next];
    run(
      () => savePlansAction(product.id, plans).then((outcome) => outcome ?? { ok: '' }),
      () => onDone({ tone: 'ok', text: t('form.saved') }),
    );
  };
  return (
    <Modal open size="lg" onClose={onClose} title={t(plan ? 'products.plan.editTitle' : 'products.plan.newTitle', { name: plan?.name ?? '' })} footer={<DialogButtons form="product-plan" onCancel={onClose} pending={pending} disabled={!draft.name.trim()} icon="check" label={t('common.save')} />}>
      <form
        id="product-plan"
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="plan-name">{t('products.plan.name')}</label>
            <input id="plan-name" className="input" required maxLength={60} value={draft.name} placeholder="Enterprise" autoComplete="off" onChange={(event) => set({ name: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="plan-key">{t('products.plan.key')}</label>
            <input id="plan-key" className="input mono" maxLength={48} value={draft.key} placeholder={keyFrom(draft.name) || 'enterprise'} spellCheck={false} autoComplete="off" onChange={(event) => set({ key: event.target.value })} />
            <span className="xs muted">{t('products.plan.keyHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="plan-months">{t('products.plan.months')}</label>
            <input id="plan-months" className="input" type="number" min={1} max={120} value={draft.months} onChange={(event) => set({ months: event.target.value })} />
            <span className="xs muted">{t('products.plan.monthsHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="plan-updates">{t('products.plan.updates')}</label>
            <input id="plan-updates" className="input" type="number" min={1} max={120} value={draft.updatesMonths} onChange={(event) => set({ updatesMonths: event.target.value })} />
            <span className="xs muted">{t('products.plan.updatesHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="plan-servers">{t('products.plan.servers')}</label>
            <input id="plan-servers" className="input" type="number" min={1} max={10000} value={draft.servers} onChange={(event) => set({ servers: event.target.value })} />
            <span className="xs muted">{t('products.plan.serversHint')}</span>
          </div>
          <div className="field full">
            <span className="label">{t('onprem.licence.limits')}</span>
            <LimitRows limits={draft.limits} onChange={(limits) => set({ limits })} />
            <span className="xs muted">{t('onprem.licence.limitsHint')}</span>
          </div>
          <div className="field full">
            <label htmlFor="plan-features">{t('onprem.licence.features')}</label>
            <input id="plan-features" className="input mono" value={draft.features} placeholder="sso, audit-log" spellCheck={false} autoComplete="off" onChange={(event) => set({ features: event.target.value })} />
            <span className="xs muted">{t('onprem.licence.featuresHint')}</span>
          </div>
        </div>
        <Problem failure={failure} />
      </form>
    </Modal>
  );
}

export function ProductPlans({ product, onFlash }: { product: ProductView; onFlash: (flash: Flash) => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const confirmed = useConfirmed();
  const [editing, setEditing] = useState<{ plan: LicencePlan | null } | null>(null);
  const add = allowed('products.plans') ? (
    <button type="button" className="btn btn-primary" onClick={() => setEditing({ plan: null })}>
      <Icon name="plus" size={16} />
      {t('products.plan.new')}
    </button>
  ) : null;
  return (
    <>
      <div className="env-tools">
        <p className="small muted op-lede">{t('products.plan.lede')}</p>
        {product.plans.length ? add : null}
      </div>
      {product.plans.length ? (
        <div className="grid cols-3">
          {product.plans.map((plan) => (
            <article key={plan.key} className="panel pad stack">
              <div className="row spread">
                <h3 className="break">{plan.name}</h3>
                <code className="xs muted">{plan.key}</code>
              </div>
              <div className="row wrap">
                <Chip tone="accent">{plan.months === null ? t('onprem.licence.noEnd') : t('onprem.licence.months', { count: plan.months })}</Chip>
                <Chip>{plan.updatesMonths === null ? t('products.plan.updatesNever') : t('products.plan.updatesFor', { count: plan.updatesMonths })}</Chip>
                <Chip>{plan.servers === null ? t('onprem.licence.anyServers') : t('onprem.licence.upTo', { count: plan.servers })}</Chip>
              </div>
              {plan.limits.length ? (
                <ul className="op-limits small">
                  {plan.limits.map((limit) => (
                    <li key={limit.key}>
                      <code className="break">{limit.key}</code>
                      <span className="num">{format.number(limit.value)}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {plan.features.length ? (
                <div className="row wrap">
                  {plan.features.map((feature) => (
                    <Chip key={feature}>{feature}</Chip>
                  ))}
                </div>
              ) : null}
              {allowed('products.plans') ? (
                <div className="row wrap">
                  <button type="button" className="btn btn-sm" onClick={() => setEditing({ plan })}>
                    <Icon name="edit" size={14} />
                    {t('common.edit')}
                  </button>
                  <ConfirmButton
                    label={t('common.remove')}
                    title={t('products.plan.removeTitle', { name: plan.name })}
                    body={t('products.plan.removeBody')}
                    confirmLabel={t('common.remove')}
                    icon="trash"
                    small
                    variant="danger"
                    onConfirm={async () => {
                      await confirmed(savePlansAction(product.id, product.plans.filter((item) => item.key !== plan.key)));
                      onFlash({ tone: 'ok', text: t('form.saved') });
                    }}
                  />
                </div>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <div className="panel">
          <Empty title={t('products.plan.empty')} body={t('products.plan.emptyBody')} action={add} />
        </div>
      )}
      {editing ? (
        <PlanEditor
          product={product}
          plan={editing.plan}
          onClose={() => setEditing(null)}
          onDone={(flash) => {
            setEditing(null);
            onFlash(flash);
          }}
        />
      ) : null}
    </>
  );
}
