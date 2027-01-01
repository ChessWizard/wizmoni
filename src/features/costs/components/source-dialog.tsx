'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { CostDetail, CostSourceInput, CostSourceKind } from '@/core/costs/clouds';
import { COST_DETAILS, COST_SOURCE_KINDS, SOURCE_CLOUD } from '@/core/costs/clouds';
import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Choices } from '@/shared/ui/choices';
import { Icon } from '@/shared/ui/icons';
import { CommandBlock, DialogButtons, Modal, Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { TechLogo } from '@/shared/ui/tech-logos';
import type { CostResult } from '../actions';
import { saveCostSourceAction, testCostSourceAction } from '../actions';

export interface CostSourceSettings {
  id: string;
  name: string;
  kind: CostSourceKind;
  credentialId: string | null;
  enabled: boolean;
  config: Record<string, unknown>;
}

export function ResultLine({ result }: { result: CostResult | null }) {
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

const NAMES: Record<CostSourceKind, string> = { 'gcp-billing-export': 'Google Cloud', 'aws-cost-explorer': 'AWS', 'azure-cost-management': 'Azure' };
const listOf = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

function draftOf(source: CostSourceSettings | null, connections: { id: string; kind: string }[]) {
  const config = source?.config ?? {};
  const text = (name: string, fallback = '') => (typeof config[name] === 'string' ? (config[name] as string) : fallback);
  const list = (name: string) => (Array.isArray(config[name]) ? (config[name] as string[]).join(', ') : '');
  const kind = source?.kind ?? COST_SOURCE_KINDS.find((item) => connections.some((connection) => cloudOfConnection(connection.kind) === SOURCE_CLOUD[item])) ?? COST_SOURCE_KINDS[0];
  return {
    kind,
    name: source?.name ?? '',
    credentialId: source?.credentialId ?? '',
    enabled: source?.enabled ?? true,
    backfillDays: String(config.backfillDays ?? 90),
    table: text('table'),
    jobProject: text('jobProject'),
    location: text('location'),
    projects: list('projects'),
    timeZone: text('timeZone', 'America/Los_Angeles'),
    maxGb: String(config.maxGb ?? 50),
    accounts: list('accounts'),
    detail: text('detail', 'service') as CostDetail,
    tag: text('tag'),
    subscriptions: list('subscriptions'),
    amortized: config.amortized === true,
  };
}

type Draft = ReturnType<typeof draftOf>;

function inputOf(draft: Draft, credentialId: string): CostSourceInput {
  const base = { name: draft.name || NAMES[draft.kind], credentialId, enabled: draft.enabled, backfillDays: Number(draft.backfillDays) || 90 };
  if (draft.kind === 'aws-cost-explorer') return { ...base, accounts: listOf(draft.accounts), detail: draft.detail, tag: draft.tag, amortized: draft.amortized };
  if (draft.kind === 'azure-cost-management') return { ...base, subscriptions: listOf(draft.subscriptions), amortized: draft.amortized };
  return { ...base, table: draft.table, jobProject: draft.jobProject || draft.table.split('.')[0] || '', location: draft.location, projects: listOf(draft.projects), timeZone: draft.timeZone, maxGb: Number(draft.maxGb) || 50 };
}

export function SourceDialog({ project, source, credentials, onDone, onClose }: { project: { id: string; slug: string }; source: CostSourceSettings | null; credentials: { id: string; name: string; kind: string }[]; onDone: () => void; onClose: () => void }) {
  const t = useTranslator();
  const [draft, setDraft] = useState(() => draftOf(source, credentials));
  const [result, setResult] = useState<CostResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<Draft>) => setDraft((value) => ({ ...value, ...patch }));
  const cloud = SOURCE_CLOUD[draft.kind];
  const own = credentials.filter((credential) => cloudOfConnection(credential.kind) === cloud);
  const credentialId = own.some((item) => item.id === draft.credentialId) ? draft.credentialId : (own[0]?.id ?? '');
  const field = (name: 'table' | 'jobProject' | 'location' | 'projects' | 'timeZone' | 'accounts' | 'tag' | 'subscriptions', options: { wide?: boolean; hint?: MessageKey; placeholder?: string; required?: boolean } = {}) => (
    <div className={options.wide ? 'field span-2' : 'field'}>
      <label htmlFor={`cs-${name}`}>{t(`costs.source.${name}`)}</label>
      <input id={`cs-${name}`} className="input mono" value={draft[name]} spellCheck={false} placeholder={options.placeholder} required={options.required} onChange={(event) => set({ [name]: event.target.value })} />
      {options.hint ? <span className="hint">{t(options.hint)}</span> : null}
    </div>
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={t(source ? 'costs.source.edit' : 'costs.source.add')}
      size="lg"
      footer={
        <DialogButtons form="billing-source" onCancel={onClose} pending={pending} icon="check" label={t('common.save')} disabled={!credentialId}>
          <button type="button" className="btn" disabled={pending || !credentialId} onClick={() => start(async () => setResult(await testCostSourceAction(project.id, draft.kind, inputOf(draft, credentialId))))}>
            <Icon name="zap" size={14} />
            {t(`costs.source.test.${cloud}`)}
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
            const outcome = await saveCostSourceAction(project.id, source?.id ?? null, draft.kind, inputOf(draft, credentialId));
            setResult(outcome);
            if ('ok' in outcome) onDone();
          });
        }}
      >
        {source ? null : (
          <Choices<CostSourceKind>
            name="cost-source-kind"
            label={t('costs.source.kind')}
            value={draft.kind}
            onChange={(kind) => set({ kind })}
            options={COST_SOURCE_KINDS.map((kind) => ({ value: kind, title: t(`provider.${SOURCE_CLOUD[kind]}`), about: t(`costs.source.about.${SOURCE_CLOUD[kind]}`), mark: <TechLogo tech={SOURCE_CLOUD[kind]} size={16} /> }))}
          />
        )}
        <div className="form-grid">
          <div className="field">
            <label htmlFor="cs-name">{t('costs.source.name')}</label>
            <input id="cs-name" className="input" value={draft.name} placeholder={NAMES[draft.kind]} onChange={(event) => set({ name: event.target.value })} maxLength={80} />
          </div>
          <div className="field">
            <label htmlFor="cs-credential">{t('resources.field.cloudConnection', { cloud: t(`provider.${cloud}`) })}</label>
            {own.length ? (
              <SelectBox id="cs-credential" className="select" value={credentialId} onChange={(event) => set({ credentialId: event.target.value })}>
                {own.map((credential) => (
                  <option key={credential.id} value={credential.id}>
                    {credential.name}
                  </option>
                ))}
              </SelectBox>
            ) : (
              <span className="hint">
                {t('costs.source.noCredential')} <Link href={`/p/${project.slug}/settings`}>{t('env.store.openSettings')}</Link>
              </span>
            )}
          </div>
          {cloud === 'gcp' ? (
            <>
              {field('table', { wide: true, required: true, hint: 'costs.source.tableHint', placeholder: 'billing-project.billing_export.gcp_billing_export_resource_v1_XXXXXX' })}
              {field('jobProject', { hint: 'costs.source.jobProjectHint', placeholder: draft.table.split('.')[0] || 'my-project' })}
              {field('location', { placeholder: 'EU / US / europe-west4' })}
              {field('projects', { wide: true, hint: 'costs.source.projectsHint', placeholder: 'project-a, project-b' })}
              {field('timeZone', { hint: 'costs.source.timeZoneHint' })}
            </>
          ) : null}
          {cloud === 'aws' ? (
            <>
              {field('accounts', { wide: true, hint: 'costs.source.accountsHint', placeholder: '111122223333, 444455556666' })}
              <div className="field span-2">
                <span className="label">{t('costs.source.detail')}</span>
                <Segmented<CostDetail> value={draft.detail} onChange={(detail) => set({ detail })} options={COST_DETAILS.map((detail) => ({ value: detail, label: t(`costs.source.detail.${detail}`) }))} />
                <span className="hint">{t(`costs.source.detail.${draft.detail}Hint`)}</span>
              </div>
              {draft.detail === 'tag' ? field('tag', { wide: true, required: true, hint: 'costs.source.tagHint', placeholder: 'aws:ecs:serviceName' }) : null}
            </>
          ) : null}
          {cloud === 'azure' ? field('subscriptions', { wide: true, hint: 'costs.source.subscriptionsHint' }) : null}
          <div className="field">
            <label htmlFor="cs-backfill">{t('costs.source.backfill')}</label>
            <input id="cs-backfill" className="input" type="number" min={7} max={cloud === 'gcp' ? 400 : 395} value={draft.backfillDays} onChange={(event) => set({ backfillDays: event.target.value })} />
          </div>
          {cloud === 'gcp' ? (
            <div className="field">
              <label htmlFor="cs-max">{t('costs.source.maxGb')}</label>
              <input id="cs-max" className="input" type="number" min={1} max={10000} value={draft.maxGb} onChange={(event) => set({ maxGb: event.target.value })} />
              <span className="hint">{t('costs.source.maxGbHint')}</span>
            </div>
          ) : (
            <label className="check span-2">
              <input type="checkbox" checked={draft.amortized} onChange={(event) => set({ amortized: event.target.checked })} />
              {t('costs.source.amortized')}
            </label>
          )}
          <label className="check span-2">
            <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
            {t(`costs.source.enabled.${cloud}`)}
          </label>
        </div>
        <ResultLine result={result} />
      </form>
    </Modal>
  );
}

const SETUP: Record<CloudId, { steps: MessageKey[]; command: string }> = {
  gcp: {
    steps: ['costs.setup.1', 'costs.setup.2', 'costs.setup.3', 'costs.setup.4'],
    command: 'gcloud projects add-iam-policy-binding JOB_PROJECT \\\n  --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.jobUser"\nbq add-iam-policy-binding \\\n  --member="serviceAccount:SA_EMAIL" --role="roles/bigquery.dataViewer" \\\n  BILLING_PROJECT:BILLING_DATASET',
  },
  aws: {
    steps: ['costs.setup.aws.1', 'costs.setup.aws.2', 'costs.setup.aws.3'],
    command:
      'aws iam put-user-policy --user-name USER --policy-name wizmoni-costs --policy-document \\\n  \'{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["ce:GetCostAndUsage","ce:GetCostAndUsageWithResources"],"Resource":"*"}]}\'',
  },
  azure: { steps: ['costs.setup.azure.1', 'costs.setup.azure.2'], command: 'az role assignment create --assignee APPLICATION_ID \\\n  --role "Cost Management Reader" --scope /subscriptions/SUBSCRIPTION_ID' },
};

/** How a cloud is made ready to give its bill, shown until the first one is connected. */
export function SourceSetup({ credentials }: { credentials: { kind: string }[] }) {
  const t = useTranslator();
  const [cloud, setCloud] = useState<CloudId>(() => COST_SOURCE_KINDS.map((kind) => SOURCE_CLOUD[kind]).find((item) => credentials.some((credential) => cloudOfConnection(credential.kind) === item)) ?? 'gcp');
  return (
    <div className="stack">
      <Segmented<CloudId> value={cloud} onChange={setCloud} options={COST_SOURCE_KINDS.map((kind) => ({ value: SOURCE_CLOUD[kind], label: t(`provider.${SOURCE_CLOUD[kind]}`) }))} />
      <p className="small muted">{t(`costs.setup.lede.${cloud}`)}</p>
      <ol className="plan-steps">
        {[...SETUP[cloud].steps, 'costs.setup.5' as const].map((step) => (
          <li key={step}>{t(step)}</li>
        ))}
      </ol>
      <CommandBlock command={SETUP[cloud].command} />
    </div>
  );
}
