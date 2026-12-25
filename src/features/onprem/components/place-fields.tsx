'use client';

import type { PlaceDraft, ServiceKind, ServiceName } from '@/core/onprem/tool';
import { DEFAULT_SCRIPT, SERVICE_KINDS, defaultFolder } from '@/core/onprem/tool';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';

const PLACEHOLDER: Record<ServiceKind, string> = { project: 'orders', stack: 'orders', container: 'orders-api', unit: 'orders-api.service' };

function Services({ id, services, wrong, kept, onChange }: { id: string; services: ServiceName[]; wrong: boolean; kept: boolean; onChange: (services: ServiceName[]) => void }) {
  const t = useTranslator();
  const set = (index: number, change: Partial<ServiceName>) => onChange(services.map((service, at) => (at === index ? { ...service, ...change } : service)));
  return (
    <details className="env-details field full" open={services.length > 0 || undefined}>
      <summary>{services.length ? t('onprem.script.servicesCount', { count: services.length }) : t('onprem.script.services')}</summary>
      <div className="stack">
        <p className="xs muted">{t(kept ? 'onprem.script.servicesKept' : 'onprem.script.servicesHint')}</p>
        {services.map((service, index) => (
          <div key={index} className="op-pair">
            <SelectBox id={`${id}-kind-${index}`} className="select" aria-label={t('onprem.script.kind')} value={service.kind} onChange={(event) => set(index, { kind: event.target.value as ServiceKind })}>
              {SERVICE_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`onprem.script.kind.${kind}`)}
                </option>
              ))}
            </SelectBox>
            <input className="input mono" aria-label={t('onprem.script.serviceName')} value={service.name} maxLength={200} placeholder={PLACEHOLDER[service.kind]} autoComplete="off" spellCheck={false} onChange={(event) => set(index, { name: event.target.value })} />
            <button type="button" className="icon-btn" aria-label={t('common.remove')} title={t('common.remove')} onClick={() => onChange(services.filter((_, at) => at !== index))}>
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
        {wrong ? <span className="xs error-text">{t('products.error.services')}</span> : null}
        <div>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange([...services, { kind: services.at(-1)?.kind ?? 'project', name: '' }])}>
            <Icon name="plus" size={14} />
            {t('onprem.script.serviceAdd')}
          </button>
        </div>
      </div>
    </details>
  );
}

export function PlaceFields({ id, slug, draft, wrong, services = 'new', onChange }: { id: string; slug: string; draft: PlaceDraft; wrong: readonly (keyof PlaceDraft)[]; services?: 'new' | 'kept' | 'none'; onChange: (draft: PlaceDraft) => void }) {
  const t = useTranslator();
  const bad = (field: keyof PlaceDraft) => wrong.includes(field);
  return (
    <div className="form-grid">
      <div className="field">
        <label htmlFor={`${id}-script`}>{t('onprem.script.name')}</label>
        <input id={`${id}-script`} className="input mono" value={draft.script} maxLength={120} placeholder={DEFAULT_SCRIPT} aria-invalid={bad('script') || undefined} autoComplete="off" spellCheck={false} onChange={(event) => onChange({ ...draft, script: event.target.value })} />
        <span className={bad('script') ? 'xs error-text' : 'xs muted'}>{t(bad('script') ? 'products.error.script' : 'onprem.script.nameHint')}</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-folder`}>{t('onprem.script.folder')}</label>
        <input id={`${id}-folder`} className="input mono" value={draft.folder} maxLength={200} placeholder={defaultFolder(slug)} aria-invalid={bad('folder') || undefined} autoComplete="off" spellCheck={false} onChange={(event) => onChange({ ...draft, folder: event.target.value })} />
        <span className={bad('folder') ? 'xs error-text' : 'xs muted'}>{t(bad('folder') ? 'products.error.folder' : 'onprem.script.folderHint')}</span>
      </div>
      {services === 'none' ? null : <Services id={id} services={draft.services} wrong={bad('services')} kept={services === 'kept'} onChange={(next) => onChange({ ...draft, services: next })} />}
    </div>
  );
}
