'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import type { BudgetInput, BudgetScope } from '@/core/costs/budgets';
import { BUDGET_SCOPES, DEFAULT_THRESHOLDS } from '@/core/costs/budgets';
import { monthEnd } from '@/core/costs/query';
import type { CostSettings } from '@/core/costs/settings';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { useFormat } from '@/shared/lib/format';
import { AreaChart } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { ConfirmButton, Modal, Segmented } from '@/shared/ui/interactive';
import type { Tone } from '@/shared/ui/primitives';
import { Chip, Empty, Notice, Panel } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import type { BudgetRow } from '@/services/costs/budgets';
import type { CostResult } from '../actions';
import { deleteBudgetAction, saveBudgetAction, saveCostSettingsAction } from '../actions';
import { useMoney } from './costs-screen';
import type { PickableResource } from './resource-picker';

const LEVEL_TONE: Record<BudgetRow['status']['level'], Tone> = { crit: 'crit', warn: 'warn', ok: 'ok', none: 'muted' };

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

type Draft = { name: string; amount: string; currency: string; scope: BudgetScope; resourceId: string; service: string; thresholds: string; forecast: boolean; enabled: boolean };

function draftOf(budget: BudgetRow | null, currency: string): Draft {
  return {
    name: budget?.name ?? '',
    amount: budget ? String(budget.amount) : '',
    currency: budget?.currency ?? currency,
    scope: budget?.scope ?? 'project',
    resourceId: budget?.resourceId ?? '',
    service: budget?.service ?? '',
    thresholds: (budget?.thresholds ?? DEFAULT_THRESHOLDS).join(', '),
    forecast: budget?.forecast ?? true,
    enabled: budget?.enabled ?? true,
  };
}

function BudgetEditor({ projectId, budget, currency, resources, services, onClose }: { projectId: string; budget: BudgetRow | null; currency: string; resources: PickableResource[]; services: string[]; onClose: () => void }) {
  const t = useTranslator();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => draftOf(budget, currency));
  const [result, setResult] = useState<CostResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<Draft>) => setDraft((value) => ({ ...value, ...patch }));
  const input = (): BudgetInput => ({
    name: draft.name,
    amount: Number(draft.amount.replace(',', '.')),
    currency: draft.currency,
    scope: draft.scope,
    resourceId: draft.scope === 'resource' ? draft.resourceId || null : null,
    service: draft.scope === 'service' ? draft.service || null : null,
    thresholds: draft.thresholds
      .split(/[\s,;%]+/)
      .map((item) => Number(item))
      .filter((item) => Number.isFinite(item) && item > 0),
    forecast: draft.forecast,
    enabled: draft.enabled,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={budget ? t('costs.budget.edit', { name: budget.name }) : t('costs.budget.add')}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const outcome = await saveBudgetAction(projectId, budget?.id ?? null, input());
                setResult(outcome);
                if ('ok' in outcome) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {pending ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span-2">
          <label htmlFor="budget-name">{t('costs.budget.name')}</label>
          <input id="budget-name" className="input" value={draft.name} maxLength={80} placeholder={t('costs.budget.namePlaceholder')} onChange={(event) => set({ name: event.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="budget-amount">{t('costs.budget.amount')}</label>
          <input id="budget-amount" className="input" inputMode="decimal" value={draft.amount} onChange={(event) => set({ amount: event.target.value })} />
          <span className="hint">{t('costs.budget.amountHint')}</span>
        </div>
        <div className="field">
          <label htmlFor="budget-currency">{t('costs.rate.currency')}</label>
          <input id="budget-currency" className="input mono" maxLength={3} value={draft.currency} onChange={(event) => set({ currency: event.target.value.toUpperCase() })} />
          <span className="hint">{t('costs.budget.currencyHint')}</span>
        </div>
        <div className="field span-2">
          <span className="label">{t('costs.budget.scope')}</span>
          <Segmented<BudgetScope> value={draft.scope} onChange={(scope) => set({ scope })} options={BUDGET_SCOPES.map((value) => ({ value, label: t(`costs.budget.scope.${value}`) }))} />
          <span className="hint">{t(`costs.budget.scopeHint.${draft.scope}`)}</span>
        </div>
        {draft.scope === 'resource' ? (
          <div className="field span-2">
            <label htmlFor="budget-resource">{t('costs.rate.resource')}</label>
            <SelectBox id="budget-resource" className="select" value={draft.resourceId} onChange={(event) => set({ resourceId: event.target.value })}>
              <option value="">{t('costs.budget.chooseResource')}</option>
              {resources.map((resource) => (
                <option key={resource.id} value={resource.id}>
                  {resource.name}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {draft.scope === 'service' ? (
          <div className="field span-2">
            <label htmlFor="budget-service">{t('costs.group.service')}</label>
            <input id="budget-service" className="input" list="budget-services" value={draft.service} onChange={(event) => set({ service: event.target.value })} placeholder={services[0] ?? 'Cloud Run'} />
            <datalist id="budget-services">
              {services.map((service) => (
                <option key={service} value={service} />
              ))}
            </datalist>
            <span className="hint">{t('costs.budget.serviceHint')}</span>
          </div>
        ) : null}
        <div className="field span-2">
          <label htmlFor="budget-thresholds">{t('costs.budget.thresholds')}</label>
          <input id="budget-thresholds" className="input mono" value={draft.thresholds} onChange={(event) => set({ thresholds: event.target.value })} />
          <span className="hint">{t('costs.budget.thresholdsHint')}</span>
        </div>
        <label className="check span-2">
          <input type="checkbox" checked={draft.forecast} onChange={(event) => set({ forecast: event.target.checked })} />
          <span>
            {t('costs.budget.forecastAlert')}
            <span className="hint" style={{ display: 'block' }}>
              {t('costs.budget.forecastAlertHint')}
            </span>
          </span>
        </label>
        <label className="check span-2">
          <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
          <span>{t('costs.budget.enabled')}</span>
        </label>
      </div>
      <ResultLine result={result} />
    </Modal>
  );
}

function BudgetCard({ projectId, budget, onEdit }: { projectId: string; budget: BudgetRow; onEdit: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const money = useMoney(budget.currency);
  const status = budget.status;
  const tone = LEVEL_TONE[status.level];
  const width = Math.min(100, Math.max(0, status.share * 100));
  const forecastAt = status.forecastShare === null ? null : Math.min(100, status.forecastShare * 100);
  const format = useFormat();
  const scopeLabel = budget.scope === 'resource' ? (budget.resourceName ?? t('costs.budget.scope.resource')) : budget.scope === 'service' ? (budget.service ?? '') : t('costs.budget.scope.project');
  const end = monthEnd(`${status.month}-01`);
  const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
  const spent = status.cumulative.map((point) => ({ at: at(point.day), value: point.value }));
  const last = status.cumulative[status.cumulative.length - 1];
  const projection = last && status.forecast !== null && last.day < end ? [{ at: at(last.day), value: last.value }, { at: at(end), value: status.forecast }] : [];
  return (
    <div className="budget-card">
      <div className="row spread wrap">
        <div className="row wrap" style={{ gap: 8, minWidth: 0 }}>
          <strong className="truncate">{budget.name}</strong>
          <Chip tone="muted">{scopeLabel}</Chip>
          <Chip tone={tone}>{t(`costs.budget.level.${status.level}`)}</Chip>
          {!budget.enabled ? <Chip tone="muted">{t('costs.budget.paused')}</Chip> : null}
        </div>
        {allowed('costs.budgets.manage') ? (
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onEdit}>
              <Icon name="edit" size={14} />
              {t('common.edit')}
            </button>
            <ConfirmButton
              small
              variant="ghost"
              icon="trash"
              label={t('common.delete')}
              title={t('costs.budget.deleteTitle', { name: budget.name })}
              body={t('costs.budget.deleteBody')}
              confirmLabel={t('common.delete')}
              onConfirm={async () => {
                await deleteBudgetAction(projectId, budget.id);
                router.refresh();
              }}
            />
          </div>
        ) : null}
      </div>
      <div className={`budget-bar${status.level === 'crit' ? ' is-crit' : status.level === 'warn' ? ' is-warn' : ''}`} role="img" aria-label={t('costs.budget.barLabel', { share: Math.round(status.share * 100) })}>
        <i style={{ width: `${width}%` }} />
        {budget.thresholds
          .filter((threshold) => threshold < 100)
          .map((threshold) => (
            <span key={threshold} className="budget-tick" style={{ left: `${threshold}%` }} />
          ))}
        {forecastAt !== null && budget.forecast ? <span className="budget-forecast" style={{ left: 0, width: `${forecastAt}%` }} /> : null}
      </div>
      <div className="budget-figures">
        <div>
          <div className="label">{t('costs.budget.spent', { month: status.month })}</div>
          <div className="value">{money.full(status.spent)}</div>
          <div className="xs faint">{t('costs.budget.ofAmount', { share: Math.round(status.share * 100), amount: money.full(budget.amount) })}</div>
        </div>
        <div>
          <div className="label">{t('costs.budget.forecast')}</div>
          <div className="value">{status.forecast === null ? '—' : money.full(status.forecast)}</div>
          <div className="xs faint">{status.forecastShare === null ? t('costs.budget.noForecast') : t('costs.budget.forecastShare', { share: Math.round(status.forecastShare * 100) })}</div>
        </div>
        <div>
          <div className="label">{status.remaining >= 0 ? t('costs.budget.remaining') : t('costs.budget.over')}</div>
          <div className="value">{money.full(Math.abs(status.remaining))}</div>
          <div className="xs faint">{status.perDayLeft !== null ? t('costs.budget.perDayLeft', { value: money.full(status.perDayLeft), days: status.daysLeft + 1 }) : t('costs.budget.daysLeft', { days: status.daysLeft })}</div>
        </div>
        <div>
          <div className="label">{t('costs.budget.runRate')}</div>
          <div className="value">{status.runRate === null ? '—' : money.full(status.runRate)}</div>
          <div className="xs faint">{t('costs.budget.lastMonth', { value: money.full(status.lastMonth) })}</div>
        </div>
      </div>
      {spent.length > 1 ? (
        <AreaChart
          height={150}
          format={(value) => money.short(value)}
          empty={t('costs.noData')}
          window={{ from: at(`${status.month}-01`), to: at(end) }}
          series={[
            { label: t('costs.budget.series.spent'), color: 'var(--chart-1)', points: spent },
            ...(projection.length ? [{ label: t('costs.budget.series.forecast'), color: 'var(--warn)', points: projection, dashed: true, fill: false }] : []),
          ]}
          lines={[{ value: budget.amount, label: t('costs.budget.series.budget', { value: money.short(budget.amount) }), tone: 'crit' }]}
        />
      ) : null}
      <div className="xs faint">
        {t('costs.budget.alertsAt', { list: budget.thresholds.map((threshold) => format.percent(threshold / 100, 0)).join(', ') })}
        {budget.forecast ? ` · ${t('costs.budget.forecastOn')}` : ''}
        {status.lastDataDay ? ` · ${t('costs.lastData', { day: status.lastDataDay })}` : ''}
      </div>
      {status.otherCurrencies.length ? <Notice tone="warn">{t('costs.budget.currencyMismatch', { currency: budget.currency, list: status.otherCurrencies.join(', ') })}</Notice> : null}
    </div>
  );
}

export function BudgetsView({
  projectId,
  budgets,
  resources,
  services,
  currency,
  settings,
}: {
  projectId: string;
  budgets: BudgetRow[];
  resources: PickableResource[];
  services: string[];
  currency: string;
  settings: CostSettings;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const router = useRouter();
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CostResult | null>(null);
  const counts = { crit: budgets.filter((budget) => budget.status.level === 'crit').length, warn: budgets.filter((budget) => budget.status.level === 'warn').length };
  return (
    <div className="stack-lg">
      <Panel
        title={t('costs.budgets')}
        icon="target"
        bodyClassName="stack"
        actions={
          allowed('costs.budgets.manage') ? (
            <button type="button" className="btn btn-sm" onClick={() => setEditing({ id: null })}>
              <Icon name="plus" size={14} />
              {t('costs.budget.add')}
            </button>
          ) : null
        }
      >
        <p className="small muted">{t('costs.budget.lede')}</p>
        {budgets.length ? (
          <>
            {counts.crit || counts.warn ? <Notice tone={counts.crit ? 'crit' : 'warn'}>{t('costs.budget.summary', { crit: counts.crit, warn: counts.warn })}</Notice> : null}
            <div className="stack">
              {budgets.map((budget) => (
                <BudgetCard key={budget.id} projectId={projectId} budget={budget} onEdit={() => setEditing({ id: budget.id })} />
              ))}
            </div>
          </>
        ) : (
          <Empty title={t('costs.budget.empty')} body={t('costs.budget.emptyBody')} />
        )}
      </Panel>
      <Panel title={t('costs.alerts')} icon="bell" bodyClassName="stack">
        <label className="check">
          <input
            type="checkbox"
            checked={settings.anomalyAlerts}
            disabled={!allowed('costs.settings') || pending}
            onChange={(event) =>
              start(async () => {
                const outcome = await saveCostSettingsAction(projectId, { volume: settings.volume, anomalyAlerts: event.target.checked, idleDays: settings.idleDays });
                setResult(outcome);
                router.refresh();
              })
            }
          />
          <span>
            {t('costs.alerts.anomaly')}
            <span className="hint" style={{ display: 'block' }}>
              {t('costs.alerts.anomalyHint')}
            </span>
          </span>
        </label>
        <p className="xs faint">{t('costs.alerts.routing')}</p>
        <ResultLine result={result} />
      </Panel>
      {editing ? (
        <BudgetEditor
          projectId={projectId}
          budget={editing.id ? (budgets.find((budget) => budget.id === editing.id) ?? null) : null}
          currency={currency}
          resources={resources}
          services={services}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
