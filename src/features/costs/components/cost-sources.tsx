'use client';

import { useState, useTransition } from 'react';
import type { BillingSourceInput } from '@/core/costs/billing';
import type { CostSplit } from '@/core/costs/rates';
import { COST_SPLITS } from '@/core/costs/rates';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { ActionButton, CommandBlock, ConfirmButton, DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { CostSourceStatus } from '@/services/costs/read';
import type { PickableResource } from '@/features/costs/components/resource-picker';
import type { CostRateInput, CostResult } from '../actions';
import { deleteCostRateAction, deleteCostSourceAction, saveBillingSourceAction, saveCostRateAction, syncCostSourceAction, testBillingSourceAction, unassignCostAction } from '../actions';

export interface CostsManage {
  sources: { id: string; name: string; credentialId: string | null; enabled: boolean; config: { table: string; jobProject: string; location: string; projects: string[]; timeZone: string; backfillDays: number; maxGb: number } }[];
  rates: { id: string; name: string; resourceId: string | null; credentialId: string | null; monthly: number; currency: string; split: string; startsOn: string | null; endsOn: string | null; note: string | null }[];
  assignments: { key: string; resourceId: string; resourceName: string }[];
  credentials: { id: string; name: string; kind: string }[];
  currency: string;
}

const GCP_KINDS = ['gcp-service-account', 'gcp-adc', 'gcp-metadata'];

function ResultLine({ result }: { result: CostResult | null }) {
  const t = useTranslator();
  if (!result) return null;
  const failed = 'error' in result;
  return (
    <div className={failed ? 'error-text small' : 'ok-text small'}>
      {t((failed ? result.error : result.ok) as MessageKey)}
      {result.detail ? <span className="mono xs"> · {result.detail}</span> : null}
    </div>
  );
}

type SourceDraft = { name: string; credentialId: string; table: string; jobProject: string; location: string; projects: string; timeZone: string; backfillDays: string; maxGb: string; enabled: boolean };

function SourceDialog({ projectId, initial, id, credentials, onDone, onClose }: { projectId: string; initial: SourceDraft; id: string | null; credentials: CostsManage['credentials']; onDone: () => void; onClose: () => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<CostResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<SourceDraft>) => setDraft((value) => ({ ...value, ...patch }));
  const input = (): BillingSourceInput => ({
    name: draft.name,
    credentialId: draft.credentialId,
    table: draft.table,
    jobProject: draft.jobProject || draft.table.split('.')[0] || '',
    location: draft.location,
    projects: draft.projects
      .split(/[\s,]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    timeZone: draft.timeZone,
    backfillDays: Number(draft.backfillDays) || 90,
    maxGb: Number(draft.maxGb) || 50,
    enabled: draft.enabled,
  });
  const gcp = credentials.filter((credential) => GCP_KINDS.includes(credential.kind));
  return (
    <Modal
      open
      onClose={onClose}
      title={t(id ? 'costs.source.edit' : 'costs.source.add')}
      size="lg"
      footer={
        <DialogButtons form="billing-source" onCancel={onClose} pending={pending} icon="check" label={t('common.save')}>
          <button type="button" className="btn" disabled={pending} onClick={() => start(async () => setResult(await testBillingSourceAction(projectId, input())))}>
            <Icon name="zap" size={14} />
            {t('costs.source.test')}
          </button>
        </DialogButtons>
      }
    >
      <form
        id="billing-source"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const outcome = await saveBillingSourceAction(projectId, id, input());
            setResult(outcome);
            if ('ok' in outcome) onDone();
          });
        }}
      >
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cs-name">{t('costs.source.name')}</label>
            <input id="cs-name" className="input" value={draft.name} onChange={(event) => set({ name: event.target.value })} required maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="cs-credential">{t('costs.source.credential')}</label>
            <SelectBox id="cs-credential" className="select" value={draft.credentialId} onChange={(event) => set({ credentialId: event.target.value })} required>
              <option value="">{t('costs.source.chooseCredential')}</option>
              {gcp.map((credential) => (
                <option key={credential.id} value={credential.id}>
                  {credential.name}
                </option>
              ))}
            </SelectBox>
            {!gcp.length ? <span className="hint">{t('costs.source.noCredential')}</span> : null}
          </div>
          <div className="field span-2">
            <label htmlFor="cs-table">{t('costs.source.table')}</label>
            <input id="cs-table" className="input mono" value={draft.table} onChange={(event) => set({ table: event.target.value.trim() })} placeholder="billing-project.billing_export.gcp_billing_export_resource_v1_XXXXXX_XXXXXX_XXXXXX" required />
            <span className="hint">{t('costs.source.tableHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cs-job">{t('costs.source.jobProject')}</label>
            <input id="cs-job" className="input mono" value={draft.jobProject} onChange={(event) => set({ jobProject: event.target.value.trim() })} placeholder={draft.table.split('.')[0] || 'my-project'} />
            <span className="hint">{t('costs.source.jobProjectHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cs-location">{t('costs.source.location')}</label>
            <input id="cs-location" className="input mono" value={draft.location} onChange={(event) => set({ location: event.target.value.trim() })} placeholder="EU / US / europe-west4" />
          </div>
          <div className="field span-2">
            <label htmlFor="cs-projects">{t('costs.source.projects')}</label>
            <input id="cs-projects" className="input mono" value={draft.projects} onChange={(event) => set({ projects: event.target.value })} placeholder="project-a, project-b" />
            <span className="hint">{t('costs.source.projectsHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cs-tz">{t('costs.source.timeZone')}</label>
            <input id="cs-tz" className="input mono" value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value.trim() })} />
            <span className="hint">{t('costs.source.timeZoneHint')}</span>
          </div>
          <div className="field">
            <label htmlFor="cs-backfill">{t('costs.source.backfill')}</label>
            <input id="cs-backfill" className="input" type="number" min={7} max={400} value={draft.backfillDays} onChange={(event) => set({ backfillDays: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="cs-max">{t('costs.source.maxGb')}</label>
            <input id="cs-max" className="input" type="number" min={1} max={10000} value={draft.maxGb} onChange={(event) => set({ maxGb: event.target.value })} />
            <span className="hint">{t('costs.source.maxGbHint')}</span>
          </div>
          <label className="check">
            <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
            {t('costs.source.enabled')}
          </label>
        </div>
        <ResultLine result={result} />
      </form>
    </Modal>
  );
}

type RateDraft = { name: string; target: 'resource' | 'connection' | 'none'; resourceId: string; credentialId: string; monthly: string; currency: string; split: CostSplit; startsOn: string; endsOn: string; note: string };

function RateDialog({ projectId, initial, id, resources, credentials, onDone, onClose }: { projectId: string; initial: RateDraft; id: string | null; resources: PickableResource[]; credentials: CostsManage['credentials']; onDone: () => void; onClose: () => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState(initial);
  const [result, setResult] = useState<CostResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<RateDraft>) => setDraft((value) => ({ ...value, ...patch }));
  return (
    <Modal open onClose={onClose} title={t(id ? 'costs.rate.edit' : 'costs.rate.add')} size="lg" footer={<DialogButtons form="cost-rate" onCancel={onClose} pending={pending} icon="check" label={t('common.save')} />}>
      <form
        id="cost-rate"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          const input: CostRateInput = {
            name: draft.name,
            target: draft.target,
            resourceId: draft.resourceId || null,
            credentialId: draft.credentialId || null,
            monthly: Number(draft.monthly),
            currency: draft.currency.toUpperCase(),
            split: draft.split,
            startsOn: draft.startsOn || null,
            endsOn: draft.endsOn || null,
            note: draft.note,
          };
          start(async () => {
            const outcome = await saveCostRateAction(projectId, id, input);
            setResult(outcome);
            if ('ok' in outcome) onDone();
          });
        }}
      >
        <div className="form-grid">
          <div className="field span-2">
            <label htmlFor="cr-name">{t('costs.rate.name')}</label>
            <input id="cr-name" className="input" value={draft.name} onChange={(event) => set({ name: event.target.value })} required maxLength={80} placeholder={t('costs.rate.namePlaceholder')} />
          </div>
          <div className="field span-2">
            <span className="label">{t('costs.rate.target')}</span>
            <Segmented<RateDraft['target']>
              value={draft.target}
              onChange={(target) => set({ target })}
              options={[
                { value: 'resource', label: t('costs.rate.target.resource') },
                { value: 'connection', label: t('costs.rate.target.connection') },
                { value: 'none', label: t('costs.rate.target.none') },
              ]}
            />
            <span className="hint">{t(`costs.rate.target.${draft.target}Hint` as MessageKey)}</span>
          </div>
          {draft.target === 'resource' ? (
            <div className="field span-2">
              <label htmlFor="cr-resource">{t('costs.rate.resource')}</label>
              <SelectBox id="cr-resource" className="select" value={draft.resourceId} onChange={(event) => set({ resourceId: event.target.value })} required>
                <option value="">—</option>
                {resources.map((resource) => (
                  <option key={resource.id} value={resource.id}>
                    {resource.name}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : null}
          {draft.target === 'connection' ? (
            <>
              <div className="field">
                <label htmlFor="cr-connection">{t('costs.rate.connection')}</label>
                <SelectBox id="cr-connection" className="select" value={draft.credentialId} onChange={(event) => set({ credentialId: event.target.value })} required>
                  <option value="">—</option>
                  {credentials.map((credential) => (
                    <option key={credential.id} value={credential.id}>
                      {credential.name} · {credential.kind}
                    </option>
                  ))}
                </SelectBox>
              </div>
              <div className="field">
                <label htmlFor="cr-split">{t('costs.rate.split')}</label>
                <SelectBox id="cr-split" className="select" value={draft.split} onChange={(event) => set({ split: event.target.value as CostSplit })}>
                  {COST_SPLITS.map((split) => (
                    <option key={split} value={split}>
                      {t(`costs.rate.split.${split}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </div>
            </>
          ) : null}
          <div className="field">
            <label htmlFor="cr-monthly">{t('costs.rate.monthly')}</label>
            <input id="cr-monthly" className="input" type="number" min={0} step="any" value={draft.monthly} onChange={(event) => set({ monthly: event.target.value })} required />
          </div>
          <div className="field">
            <label htmlFor="cr-currency">{t('costs.rate.currency')}</label>
            <input id="cr-currency" className="input mono" value={draft.currency} maxLength={3} onChange={(event) => set({ currency: event.target.value.toUpperCase() })} required />
          </div>
          <div className="field">
            <label htmlFor="cr-start">{t('costs.rate.startsOn')}</label>
            <input id="cr-start" className="input" type="date" value={draft.startsOn} onChange={(event) => set({ startsOn: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="cr-end">{t('costs.rate.endsOn')}</label>
            <input id="cr-end" className="input" type="date" value={draft.endsOn} onChange={(event) => set({ endsOn: event.target.value })} />
          </div>
          <div className="field span-2">
            <label htmlFor="cr-note">{t('costs.rate.note')}</label>
            <input id="cr-note" className="input" value={draft.note} onChange={(event) => set({ note: event.target.value })} maxLength={500} />
          </div>
        </div>
        <ResultLine result={result} />
      </form>
    </Modal>
  );
}

const SETUP_STEPS = ['costs.setup.1', 'costs.setup.2', 'costs.setup.3', 'costs.setup.4', 'costs.setup.5'] as const;

export function CostSources({
  projectId,
  manage,
  status,
  resources,
  onChanged,
}: {
  projectId: string;
  manage: CostsManage;
  status: CostSourceStatus[];
  resources: PickableResource[];
  onChanged: () => void;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const format = useFormat();
  const [editing, setEditing] = useState<{ type: 'source' | 'rate'; id: string | null } | null>(null);
  const [syncResult, setSyncResult] = useState<CostResult | null>(null);
  const done = () => {
    setEditing(null);
    onChanged();
  };
  const stateOf = new Map(status.map((item) => [item.id, item]));
  const resourceName = new Map(resources.map((resource) => [resource.id, resource.name]));
  const credentialName = new Map(manage.credentials.map((credential) => [credential.id, credential.name]));
  const source = editing?.type === 'source' && editing.id ? manage.sources.find((item) => item.id === editing.id) : null;
  const rate = editing?.type === 'rate' && editing.id ? manage.rates.find((item) => item.id === editing.id) : null;

  return (
    <div className="grid cols-2 align-start">
      <Panel
        title={t('costs.sources')}
        icon="cloud"
        actions={
          allowed('costs.sources') ? (
            <button type="button" className="btn btn-sm" onClick={() => setEditing({ type: 'source', id: null })}>
              <Icon name="plus" size={14} />
              {t('costs.source.add')}
            </button>
          ) : null
        }
      >
        {manage.sources.length ? (
          <div className="stack">
            {manage.sources.map((item) => {
              const state = stateOf.get(item.id);
              return (
                <div key={item.id} className="cost-source">
                  <div className="row spread wrap">
                    <b className="small">{item.name}</b>
                    <span className="row" style={{ gap: 6 }}>
                      {!item.enabled ? <Chip>{t('costs.source.disabled')}</Chip> : state?.lastError ? <Chip tone="crit">{t('costs.source.failing')}</Chip> : state?.lastSyncAt ? <Chip tone="ok">{t('costs.source.ok')}</Chip> : <Chip tone="info">{t('costs.source.pending')}</Chip>}
                    </span>
                  </div>
                  <div className="mono xs faint truncate" title={item.config.table}>
                    {item.config.table}
                  </div>
                  <div className="xs muted">
                    {t('costs.source.status', {
                      at: state?.lastSyncAt ? format.ago(state.lastSyncAt) : '—',
                      bytes: state?.lastBytes ? format.bytes(state.lastBytes) : '—',
                      credential: item.credentialId ? (credentialName.get(item.credentialId) ?? '—') : '—',
                    })}
                  </div>
                  {state?.lastError ? <div className="error-text xs">{state.lastError}</div> : null}
                  <div className="row wrap" style={{ gap: 6 }}>
                    {allowed('costs.sync') ? (
                      <>
                        <ActionButton small icon="refresh" action={async () => { setSyncResult(await syncCostSourceAction(projectId, item.id, 'recent')); onChanged(); }}>
                          {t('costs.source.syncRecent')}
                        </ActionButton>
                        <ActionButton small variant="ghost" action={async () => { setSyncResult(await syncCostSourceAction(projectId, item.id, 'full')); onChanged(); }}>
                          {t('costs.source.syncFull')}
                        </ActionButton>
                      </>
                    ) : null}
                    {allowed('costs.sources') ? (
                      <>
                        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setEditing({ type: 'source', id: item.id })}>
                          <Icon name="settings" size={14} />
                          {t('common.edit')}
                        </button>
                        <ConfirmButton
                          small
                          variant="ghost"
                          icon="trash"
                          label={t('common.delete')}
                          title={t('costs.source.deleteTitle', { name: item.name })}
                          body={t('costs.source.deleteBody')}
                          confirmLabel={t('common.delete')}
                          onConfirm={async () => {
                            await deleteCostSourceAction(projectId, item.id);
                            onChanged();
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
              );
            })}
            <ResultLine result={syncResult} />
          </div>
        ) : (
          <div className="stack">
            <p className="small muted">{t('costs.setup.lede')}</p>
            <ol className="plan-steps">
              {SETUP_STEPS.map((step) => (
                <li key={step}>{t(step)}</li>
              ))}
            </ol>
            <CommandBlock command={'gcloud projects add-iam-policy-binding JOB_PROJECT \\\n  --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.jobUser"\nbq add-iam-policy-binding \\\n  --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.dataViewer" \\\n  BILLING_PROJECT:BILLING_DATASET'} />
          </div>
        )}
        {manage.assignments.length ? (
          <div className="stack" style={{ marginTop: 12 }}>
            <div className="eyebrow">{t('costs.assignments')}</div>
            {manage.assignments.map((item) => (
              <div key={item.key} className="row spread wrap">
                <span className="mono xs truncate" title={item.key}>
                  {item.key.split('/').pop()} → {item.resourceName}
                </span>
                {allowed('costs.rates') ? (
                  <ActionButton small variant="ghost" icon="x" action={async () => { await unassignCostAction(projectId, item.key); onChanged(); }}>
                    {t('costs.unassign')}
                  </ActionButton>
                ) : null}
              </div>
            ))}
          </div>
        ) : null}
      </Panel>

      <Panel
        title={t('costs.rates')}
        icon="server"
        actions={
          allowed('costs.rates') ? (
            <button type="button" className="btn btn-sm" onClick={() => setEditing({ type: 'rate', id: null })}>
              <Icon name="plus" size={14} />
              {t('costs.rate.add')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('costs.rates.lede')}</p>
        {manage.rates.length ? (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>{t('costs.rate.name')}</th>
                  <th>{t('costs.rate.target')}</th>
                  <th className="num">{t('costs.rate.monthly')}</th>
                  {allowed('costs.rates') ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {manage.rates.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="small">{item.name}</div>
                      {item.startsOn || item.endsOn ? <div className="xs faint">{`${item.startsOn ?? '…'} → ${item.endsOn ?? '…'}`}</div> : null}
                    </td>
                    <td className="small">
                      {item.resourceId
                        ? (resourceName.get(item.resourceId) ?? '—')
                        : item.credentialId
                          ? `${credentialName.get(item.credentialId) ?? '—'} · ${t(`costs.rate.split.${item.split}` as MessageKey)}`
                          : t('costs.rate.target.none')}
                    </td>
                    <td className="num">{`${format.number(item.monthly, 2)} ${item.currency}`}</td>
                    {allowed('costs.rates') ? (
                      <td>
                        <span className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
                          <button type="button" className="icon-btn" onClick={() => setEditing({ type: 'rate', id: item.id })} aria-label={t('common.edit')}>
                            <Icon name="settings" size={14} />
                          </button>
                          <ConfirmButton
                            small
                            variant="ghost"
                            icon="trash"
                            label=""
                            title={t('costs.rate.deleteTitle', { name: item.name })}
                            body={t('costs.rate.deleteBody')}
                            confirmLabel={t('common.delete')}
                            onConfirm={async () => {
                              await deleteCostRateAction(projectId, item.id);
                              onChanged();
                            }}
                          />
                        </span>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={t('costs.rates.none')} body={t('costs.rates.noneBody')} />
        )}
      </Panel>

      {editing?.type === 'source' ? (
        <SourceDialog
          projectId={projectId}
          id={source?.id ?? null}
          credentials={manage.credentials}
          onDone={done}
          onClose={() => setEditing(null)}
          initial={{
            name: source?.name ?? 'GCP billing',
            credentialId: source?.credentialId ?? manage.credentials.find((credential) => GCP_KINDS.includes(credential.kind))?.id ?? '',
            table: source?.config.table ?? '',
            jobProject: source?.config.jobProject ?? '',
            location: source?.config.location ?? '',
            projects: source?.config.projects.join(', ') ?? '',
            timeZone: source?.config.timeZone ?? 'America/Los_Angeles',
            backfillDays: String(source?.config.backfillDays ?? 90),
            maxGb: String(source?.config.maxGb ?? 50),
            enabled: source?.enabled ?? true,
          }}
        />
      ) : null}
      {editing?.type === 'rate' ? (
        <RateDialog
          projectId={projectId}
          id={rate?.id ?? null}
          resources={resources}
          credentials={manage.credentials}
          onDone={done}
          onClose={() => setEditing(null)}
          initial={{
            name: rate?.name ?? '',
            target: rate ? (rate.resourceId ? 'resource' : rate.credentialId ? 'connection' : 'none') : 'connection',
            resourceId: rate?.resourceId ?? '',
            credentialId: rate?.credentialId ?? '',
            monthly: rate ? String(rate.monthly) : '',
            currency: rate?.currency ?? manage.currency,
            split: (rate?.split as CostSplit) ?? 'equal',
            startsOn: rate?.startsOn ?? '',
            endsOn: rate?.endsOn ?? '',
            note: rate?.note ?? '',
          }}
        />
      ) : null}
    </div>
  );
}
