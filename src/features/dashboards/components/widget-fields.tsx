'use client';

import { useEffect, useMemo, useState } from 'react';
import type { BoardPeriod, QueryDefinition, Widget, WidgetKind, WidgetOf } from '@/core/dashboards/model';
import { COST_PERIODS, EXPIRY_DAYS, LIST_MAX, LIST_ROWS, MAX_CHOSEN, MAX_METRIC_KEYS, METRIC_STYLES, PIPELINE_FILTERS, STATE_SCOPES, STAT_AGGREGATES, metricUnit } from '@/core/dashboards/model';
import { forResource, starterKeys, starterValue } from '@/core/dashboards/blank';
import { RANK_ROWS } from '@/core/dashboards/query';
import type { HeatDays } from '@/core/dashboards/shapes';
import { HEAT_AGGREGATES, HEAT_DAYS, HEAT_LAYOUTS } from '@/core/dashboards/shapes';
import { COST_GROUPS, COST_METRICS } from '@/core/costs/query';
import { groupMetrics } from '@/core/metrics/catalog';
import { isResourceKind } from '@/core/resources/kinds';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { SERIES_COLORS } from '@/shared/ui/charts';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { metricKeysAction } from '../actions';
import { Choice, CountField, NumberField, PickList, ScaleFields, ThresholdFields } from './field-parts';
import type { DashboardSources, MetricNames } from './labels';
import { metricText } from './labels';
import { QueryFields } from './query-editor';
import { ToolOption } from './table-settings';
import type { WidgetProject } from './widget-parts';

type KeySource = { resource: string } | { kind: string };

function useSeriesKeys(projectId: string, source: KeySource) {
  const wanted = 'kind' in source ? `kind:${source.kind}` : source.resource;
  const [state, setState] = useState<{ wanted: string; keys: string[]; error: string | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    metricKeysAction(projectId, wanted.startsWith('kind:') ? { kind: wanted.slice(5) } : { resource: wanted })
      .then((result) => {
        if (live) setState('keys' in result ? { wanted, keys: result.keys, error: null } : { wanted, keys: [], error: result.error });
      })
      .catch(() => {
        if (live) setState({ wanted, keys: [], error: 'dashboards.editor.keysFailed' });
      });
    return () => {
      live = false;
    };
  }, [projectId, wanted]);
  const found = state?.wanted === wanted ? state : null;
  return { keys: found?.keys ?? [], error: found?.error ?? null, loading: Boolean(wanted) && !found };
}

function KeyPicker({ projectId, source, chosen, multiple = false, names, about, onChange }: { projectId: string; source: KeySource; chosen: string[]; multiple?: boolean; names: MetricNames; about: string; onChange: (keys: string[]) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const [filter, setFilter] = useState('');
  const { keys, error, loading } = useSeriesKeys(projectId, source);
  const items = useMemo(() => [...new Set([...chosen, ...keys])].map((key) => metricText(locale, key, names)), [chosen, keys, locale, names]);
  const needle = filter.trim().toLowerCase();
  const shown = needle ? items.filter((item) => [item.key, item.label, item.hint, item.groupLabel].some((text) => text.toLowerCase().includes(needle))) : items;
  const groups = groupMetrics(shown);
  const units = new Set(chosen.map((key) => metricUnit(key)));
  return (
    <div className="field">
      <FieldLabel help={t(`dashboards.help.${about}` as MessageKey)} helpLabel={t('dashboards.help.aria')}>
        {multiple ? t('dashboards.editor.keys', { max: MAX_METRIC_KEYS }) : t('dashboards.editor.key')}
      </FieldLabel>
      {chosen.length ? (
        <div className="key-chosen">
          {chosen.map((key, index) => (
            <span key={key} className="key-chip" title={key}>
              {multiple ? <i style={{ background: SERIES_COLORS[index % SERIES_COLORS.length] }} /> : null}
              <span className="trunc">{metricText(locale, key, names).label}</span>
              <button type="button" className="icon-btn" aria-label={t('common.remove')} onClick={() => onChange(chosen.filter((item) => item !== key))}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {multiple && units.size > 1 ? <span className="hint warn-text">{t('dashboards.editor.mixedUnits')}</span> : null}
      <input className="input input-sm" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t('dashboards.editor.filterKeys')} aria-label={t('dashboards.editor.filterKeys')} />
      <div className="key-picker is-grouped" role="listbox" aria-multiselectable={multiple}>
        {loading ? (
          <div className="key-group">
            <InlineSkeleton lines={5} />
          </div>
        ) : null}
        {error ? <div className="xs error-text key-group">{hasKey(error) ? t(error as MessageKey) : error}</div> : null}
        {!loading && !error && !items.length ? <div className="xs faint key-group">{t('kind' in source ? 'dashboards.editor.noKindKeys' : 'dashboards.editor.noKeys')}</div> : null}
        {!loading && items.length && !shown.length ? <div className="xs faint key-group">{t('dashboards.editor.noMatch')}</div> : null}
        {groups.map((group) => (
          <div key={`${group.family}:${group.name ?? ''}`} className="key-group" role="group" aria-label={group.items[0].groupLabel}>
            <div className="key-group-head">{group.items[0].groupLabel}</div>
            {group.items.map((item) => {
              const on = chosen.includes(item.key);
              const blocked = multiple && !on && chosen.length >= MAX_METRIC_KEYS;
              return (
                <label key={item.key} className={cn('check key-option is-rich', on && 'is-on', blocked && 'is-disabled')} title={item.key}>
                  <input
                    type={multiple ? 'checkbox' : 'radio'}
                    name={multiple ? undefined : 'stat-key'}
                    checked={on}
                    disabled={blocked}
                    onChange={() => onChange(multiple ? (on ? chosen.filter((key) => key !== item.key) : [...chosen, item.key]) : [item.key])}
                  />
                  <span className="key-text">
                    <span className="key-name">{item.short}</span>
                    {item.hint ? <span className="key-hint">{item.hint}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

interface FieldsProps<K extends WidgetKind> {
  draft: WidgetOf<K>;
  project: WidgetProject;
  sources: DashboardSources;
  names: MetricNames;
  update: (patch: Partial<WidgetOf<K>>) => void;
}

function useKindName(): (kind: string) => string {
  const t = useTranslator();
  return (kind) => t(`kind.${kind}` as MessageKey);
}

function ResourceField({ value, sources, about = 'resource', whole = false, onChange }: { value: string | null; sources: DashboardSources; about?: string; whole?: boolean; onChange: (id: string | null) => void }) {
  const t = useTranslator();
  const kindName = useKindName();
  const options = sources.resources.map((resource) => ({ value: resource.id, label: `${resource.name} · ${kindName(resource.kind)}` }));
  return (
    <Choice
      id="widget-resource"
      label={t('dashboards.editor.resource')}
      about={about}
      value={value ?? ''}
      options={whole ? [{ value: '', label: t('dashboards.editor.allResources') }, ...options] : options}
      onChange={(id) => onChange(id || null)}
    />
  );
}

function AggregateField({ value, onChange }: { value: WidgetOf<'stat'>['aggregate']; onChange: (value: WidgetOf<'stat'>['aggregate']) => void }) {
  const t = useTranslator();
  return <Choice id="widget-aggregate" label={t('dashboards.editor.aggregate')} about="aggregate" value={value} options={STAT_AGGREGATES.map((how) => ({ value: how, label: t(`dashboards.aggregate.${how}`) }))} onChange={onChange} />;
}

type ListKind = 'findings' | 'incidents' | 'deploys' | 'pipelines' | 'certificates';

function LimitField({ value, onChange }: { value: number; onChange: (limit: number) => void }) {
  const t = useTranslator();
  return <CountField id="widget-limit" label={t('dashboards.editor.limit')} about="limit" value={value} min={LIST_ROWS.min} max={LIST_ROWS.max} onChange={onChange} />;
}

function ListOptions({ draft, onChange }: { draft: Pick<WidgetOf<ListKind>, 'search' | 'paging'>; onChange: (patch: { search?: boolean; paging?: boolean }) => void }) {
  const t = useTranslator();
  return (
    <div className="field">
      <div className="table-options">
        <ToolOption checked={draft.search} title={t('dashboards.editor.listSearch')} onChange={(search) => onChange({ search })} />
        <ToolOption checked={draft.paging} title={t('dashboards.editor.listPaging')} onChange={(paging) => onChange({ paging })} />
      </div>
      <span className="hint">{t('dashboards.editor.listToolsHint', { max: LIST_MAX })}</span>
    </div>
  );
}

function MetricFields({ draft, project, sources, names, update }: FieldsProps<'metric'>) {
  const t = useTranslator();
  const lines = draft.style === 'area' || draft.style === 'line';
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} onChange={(id) => update(forResource(sources, draft.resourceId, id ?? '', (kind) => ({ keys: starterKeys(kind) })))} />
      <KeyPicker projectId={project.id} source={{ resource: draft.resourceId }} chosen={draft.keys} multiple names={names} about="keys" onChange={(keys) => update({ keys })} />
      <div className="field">
        <FieldLabel help={t('dashboards.help.style')} helpLabel={t('dashboards.help.aria')}>
          {t('dashboards.editor.style')}
        </FieldLabel>
        <Segmented value={draft.style} options={METRIC_STYLES.map((style) => ({ value: style, label: t(`dashboards.style.${style}`) }))} onChange={(style) => update({ style })} />
      </div>
      <div className="table-options">
        {lines ? <ToolOption checked={draft.compare} title={t('dashboards.editor.compare')} hint={t('dashboards.editor.compareHint')} onChange={(compare) => update({ compare })} /> : null}
        <ToolOption checked={draft.summary} title={t('dashboards.editor.summary')} hint={t('dashboards.editor.summaryHint')} onChange={(summary) => update({ summary })} />
      </div>
      <div className="form-grid">
        <NumberField id="widget-warn" label={t('dashboards.editor.warnLine')} about="warnLine" value={draft.warn} onChange={(warn) => update({ warn })} />
        <NumberField id="widget-crit" label={t('dashboards.editor.critLine')} about="critLine" value={draft.crit} onChange={(crit) => update({ crit })} />
      </div>
    </>
  );
}

function StatFields({ draft, project, sources, names, update }: FieldsProps<'stat'>) {
  const t = useTranslator();
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} onChange={(id) => update(forResource(sources, draft.resourceId, id ?? '', starterValue))} />
      <KeyPicker projectId={project.id} source={{ resource: draft.resourceId }} chosen={draft.key ? [draft.key] : []} names={names} about="key" onChange={([key]) => update({ key: key ?? '' })} />
      <AggregateField value={draft.aggregate} onChange={(aggregate) => update({ aggregate })} />
      <div className="table-options">
        <ToolOption checked={draft.compare} title={t('dashboards.editor.compare')} hint={t('dashboards.editor.compareValueHint')} onChange={(compare) => update({ compare })} />
      </div>
      <ThresholdFields value={draft} onChange={update} />
    </>
  );
}

function GaugeFields({ draft, project, sources, names, update }: FieldsProps<'gauge'>) {
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} onChange={(id) => update(forResource(sources, draft.resourceId, id ?? '', starterValue))} />
      <KeyPicker projectId={project.id} source={{ resource: draft.resourceId }} chosen={draft.key ? [draft.key] : []} names={names} about="key" onChange={([key]) => update({ key: key ?? '' })} />
      <AggregateField value={draft.aggregate} onChange={(aggregate) => update({ aggregate })} />
      <ScaleFields min={draft.min} max={draft.max} onChange={update} />
      <ThresholdFields value={draft} onChange={update} />
    </>
  );
}

function RankingFields({ draft, project, sources, names, update }: FieldsProps<'ranking'>) {
  const t = useTranslator();
  const kindName = useKindName();
  const kinds = [...new Set([draft.resourceKind, ...sources.resources.map((resource) => resource.kind).filter(isResourceKind)])];
  const members = sources.resources.filter((resource) => resource.kind === draft.resourceKind);
  return (
    <>
      <Choice
        id="widget-kind"
        label={t('dashboards.editor.resourceKind')}
        about="resourceKind"
        value={draft.resourceKind}
        options={kinds.map((kind) => ({ value: kind, label: `${kindName(kind)} (${sources.resources.filter((resource) => resource.kind === kind).length})` }))}
        onChange={(resourceKind) => update({ resourceKind, key: starterValue(resourceKind).key, resourceIds: [] })}
      />
      <KeyPicker projectId={project.id} source={{ kind: draft.resourceKind }} chosen={draft.key ? [draft.key] : []} names={names} about="rankingKey" onChange={([key]) => update({ key: key ?? '' })} />
      <AggregateField value={draft.aggregate} onChange={(aggregate) => update({ aggregate })} />
      <div className="form-grid">
        <Choice id="widget-order" label={t('dashboards.editor.order')} about="order" value={draft.order} options={(['desc', 'asc'] as const).map((order) => ({ value: order, label: t(`dashboards.order.${order}`) }))} onChange={(order) => update({ order })} />
        <CountField id="widget-limit" label={t('dashboards.editor.limit')} about="top" value={draft.limit} min={RANK_ROWS.min} max={RANK_ROWS.max} onChange={(limit) => update({ limit })} />
      </div>
      {members.length > 1 ? (
        <PickList label={t('dashboards.editor.resources')} about="rankingResources" hint={t('dashboards.editor.everyResourceOfKind')} items={members} chosen={draft.resourceIds} max={MAX_CHOSEN} onChange={(resourceIds) => update({ resourceIds })} />
      ) : null}
    </>
  );
}

function HeatmapFields({ draft, project, sources, names, update }: FieldsProps<'heatmap'>) {
  const t = useTranslator();
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} onChange={(id) => update(forResource(sources, draft.resourceId, id ?? '', (kind) => ({ key: starterKeys(kind)[0] ?? '' })))} />
      <KeyPicker projectId={project.id} source={{ resource: draft.resourceId }} chosen={draft.key ? [draft.key] : []} names={names} about="heatKey" onChange={([key]) => update({ key: key ?? '' })} />
      <Choice id="widget-layout" label={t('dashboards.editor.heatLayout')} about="heatLayout" value={draft.layout} options={HEAT_LAYOUTS.map((layout) => ({ value: layout, label: t(`dashboards.heat.layout.${layout}`) }))} onChange={(layout) => update({ layout })} />
      <div className="form-grid">
        <Choice
          id="widget-days"
          label={t('dashboards.editor.heatDays')}
          about="heatDays"
          value={String(draft.days)}
          options={HEAT_DAYS.map((days) => ({ value: String(days), label: t('dashboards.editor.lastDays', { count: days }) }))}
          onChange={(days) => update({ days: Number(days) as HeatDays })}
        />
        <Choice id="widget-aggregate" label={t('dashboards.editor.aggregate')} about="heatAggregate" value={draft.aggregate} options={HEAT_AGGREGATES.map((how) => ({ value: how, label: t(`dashboards.aggregate.${how}`) }))} onChange={(aggregate) => update({ aggregate })} />
      </div>
    </>
  );
}

function ResourcesFields({ draft, sources, update }: FieldsProps<'resources'>) {
  const t = useTranslator();
  const kindName = useKindName();
  return (
    <>
      <PickList
        label={t('dashboards.editor.resources')}
        about="resources"
        hint={t('dashboards.editor.resourcesHint')}
        items={sources.resources.map((resource) => ({ id: resource.id, name: resource.name, detail: kindName(resource.kind) }))}
        chosen={draft.resourceIds}
        max={MAX_CHOSEN}
        onChange={(resourceIds) => update({ resourceIds })}
      />
      <ToolOption checked={draft.search} title={t('dashboards.editor.listSearch')} onChange={(search) => update({ search })} />
    </>
  );
}

function StatesFields({ draft, sources, update }: FieldsProps<'states'>) {
  const t = useTranslator();
  const kindName = useKindName();
  return (
    <>
      <Choice id="widget-scope" label={t('dashboards.editor.scope')} about="states" value={draft.scope} options={STATE_SCOPES.map((scope) => ({ value: scope, label: t(`dashboards.states.scope.${scope}`) }))} onChange={(scope) => update({ scope })} />
      {draft.scope === 'chosen' ? (
        <>
          <PickList
            label={t('dashboards.editor.resources')}
            about="statesResources"
            items={sources.resources.map((resource) => ({ id: resource.id, name: resource.name, detail: kindName(resource.kind) }))}
            chosen={draft.resourceIds}
            max={MAX_CHOSEN}
            onChange={(resourceIds) => update({ resourceIds })}
          />
          {sources.checks.length ? <PickList label={t('dashboards.editor.checks')} about="statesChecks" items={sources.checks} chosen={draft.checkIds} max={MAX_CHOSEN} onChange={(checkIds) => update({ checkIds })} /> : null}
        </>
      ) : null}
    </>
  );
}

function FindingsFields({ draft, sources, update }: FieldsProps<'findings'>) {
  const t = useTranslator();
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} about="findingsResource" whole onChange={(resourceId) => update({ resourceId })} />
      <div className="form-grid">
        <Choice
          id="widget-severity"
          label={t('dashboards.editor.severity')}
          about="severity"
          value={draft.severity}
          options={[
            { value: 'all', label: t('dashboards.editor.severity.all') },
            { value: 'CRIT', label: t('severity.CRIT') },
            { value: 'WARN', label: t('severity.WARN') },
          ]}
          onChange={(severity) => update({ severity })}
        />
        <LimitField value={draft.limit} onChange={(limit) => update({ limit })} />
      </div>
      <ListOptions draft={draft} onChange={update} />
    </>
  );
}

function IncidentsFields({ draft, update }: FieldsProps<'incidents'>) {
  const t = useTranslator();
  return (
    <>
      <div className="form-grid">
        <Choice id="widget-scope" label={t('dashboards.editor.scope')} about="scope" value={draft.scope} options={(['active', 'recent'] as const).map((scope) => ({ value: scope, label: t(`dashboards.editor.scope.${scope}`) }))} onChange={(scope) => update({ scope })} />
        <LimitField value={draft.limit} onChange={(limit) => update({ limit })} />
      </div>
      <ListOptions draft={draft} onChange={update} />
    </>
  );
}

function DeploysFields({ draft, sources, update }: FieldsProps<'deploys'>) {
  return (
    <>
      <ResourceField value={draft.resourceId} sources={sources} about="deploysResource" whole onChange={(resourceId) => update({ resourceId })} />
      <LimitField value={draft.limit} onChange={(limit) => update({ limit })} />
      <ListOptions draft={draft} onChange={update} />
    </>
  );
}

function PipelinesFields({ draft, update }: FieldsProps<'pipelines'>) {
  const t = useTranslator();
  return (
    <>
      <div className="form-grid">
        <Choice id="widget-filter" label={t('dashboards.editor.scope')} about="pipelines" value={draft.filter} options={PIPELINE_FILTERS.map((filter) => ({ value: filter, label: t(`delivery.filter.${filter}`) }))} onChange={(filter) => update({ filter })} />
        <LimitField value={draft.limit} onChange={(limit) => update({ limit })} />
      </div>
      <ListOptions draft={draft} onChange={update} />
    </>
  );
}

function CertificatesFields({ draft, update }: FieldsProps<'certificates'>) {
  const t = useTranslator();
  return (
    <>
      <div className="form-grid">
        <Choice
          id="widget-days"
          label={t('dashboards.editor.expiry')}
          about="expiry"
          value={String(draft.days ?? '')}
          options={[...EXPIRY_DAYS.map((days) => ({ value: String(days), label: t('dashboards.editor.withinDays', { count: days }) })), { value: '', label: t('dashboards.editor.everyExpiry') }]}
          onChange={(days) => update({ days: days ? (Number(days) as (typeof EXPIRY_DAYS)[number]) : null })}
        />
        <LimitField value={draft.limit} onChange={(limit) => update({ limit })} />
      </div>
      <ListOptions draft={draft} onChange={update} />
    </>
  );
}

function CostsFields({ draft, update }: FieldsProps<'costs'>) {
  const t = useTranslator();
  return (
    <div className="form-grid">
      <Choice id="widget-period" label={t('dashboards.editor.costPeriod')} about="costPeriod" value={draft.period} options={COST_PERIODS.map((period) => ({ value: period, label: t(`costs.range.${period}`) }))} onChange={(period) => update({ period })} />
      <Choice id="widget-group" label={t('dashboards.editor.costGroup')} about="costGroup" value={draft.groupBy} options={COST_GROUPS.map((group) => ({ value: group, label: t(`costs.group.${group}`) }))} onChange={(groupBy) => update({ groupBy })} />
      <Choice id="widget-metric" label={t('dashboards.editor.costMetric')} about="costMetric" value={draft.metric} options={COST_METRICS.map((metric) => ({ value: metric, label: t(`costs.metric.${metric}`) }))} onChange={(metric) => update({ metric })} />
    </div>
  );
}

function TextFields({ draft, update }: FieldsProps<'text'>) {
  const t = useTranslator();
  return (
    <div className="field">
      <FieldLabel htmlFor="widget-text" help={t('dashboards.help.markdown')} helpLabel={t('dashboards.help.aria')}>
        {t('dashboards.editor.markdown')}
      </FieldLabel>
      <textarea id="widget-text" className="textarea" rows={8} maxLength={4000} value={draft.markdown} onChange={(event) => update({ markdown: event.target.value })} placeholder={t('dashboards.editor.markdownPlaceholder')} />
    </div>
  );
}

/** What can be set for a widget beside its title and size. */
export function WidgetFields({
  draft,
  range,
  applied,
  onRun,
  ...shared
}: {
  draft: Widget;
  project: WidgetProject;
  range: BoardPeriod;
  sources: DashboardSources;
  names: MetricNames;
  applied: QueryDefinition | null;
  update: (patch: Partial<Widget>) => void;
  onRun: (definition: QueryDefinition | null) => void;
}) {
  const t = useTranslator();
  const { sources, update } = shared;
  const named = (items: readonly { id: string; name: string }[]) => items.map((item) => ({ value: item.id, label: item.name }));
  switch (draft.kind) {
    case 'metric':
      return <MetricFields draft={draft} {...shared} />;
    case 'stat':
      return <StatFields draft={draft} {...shared} />;
    case 'gauge':
      return <GaugeFields draft={draft} {...shared} />;
    case 'ranking':
      return <RankingFields draft={draft} {...shared} />;
    case 'heatmap':
      return <HeatmapFields draft={draft} {...shared} />;
    case 'resources':
      return <ResourcesFields draft={draft} {...shared} />;
    case 'states':
      return <StatesFields draft={draft} {...shared} />;
    case 'check':
      return <Choice id="widget-check" label={t('dashboards.kind.check')} about="check" value={draft.checkId} options={named(sources.checks)} onChange={(checkId) => update({ checkId })} />;
    case 'slo':
      return <Choice id="widget-slo" label={t('dashboards.kind.slo')} about="slo" value={draft.sloId} options={named(sources.slos)} onChange={(sloId) => update({ sloId })} />;
    case 'findings':
      return <FindingsFields draft={draft} {...shared} />;
    case 'incidents':
      return <IncidentsFields draft={draft} {...shared} />;
    case 'oncall':
      return <PickList label={t('dashboards.editor.schedules')} about="schedules" hint={t('dashboards.editor.everySchedule')} items={sources.schedules} chosen={draft.scheduleIds} max={MAX_CHOSEN} onChange={(scheduleIds) => update({ scheduleIds })} />;
    case 'deploys':
      return <DeploysFields draft={draft} {...shared} />;
    case 'pipelines':
      return <PipelinesFields draft={draft} {...shared} />;
    case 'security':
      return <ResourceField value={draft.resourceId} sources={sources} about="securityResource" whole onChange={(resourceId) => update({ resourceId })} />;
    case 'certificates':
      return <CertificatesFields draft={draft} {...shared} />;
    case 'costs':
      return <CostsFields draft={draft} {...shared} />;
    case 'budget':
      return <Choice id="widget-budget" label={t('dashboards.kind.budget')} about="budget" value={draft.budgetId} options={named(sources.budgets)} onChange={(budgetId) => update({ budgetId })} />;
    case 'query':
      return <QueryFields draft={draft} range={range} applied={applied} onRun={onRun} project={shared.project} sources={sources} update={update} />;
    case 'text':
      return <TextFields draft={draft} {...shared} />;
  }
}
