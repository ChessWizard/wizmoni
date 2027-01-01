'use client';

import { useState } from 'react';
import type { BoardPeriod, QueryDefinition, WidgetOf } from '@/core/dashboards/model';
import type { QueryMapping, QueryTable, QueryView } from '@/core/dashboards/query';
import { MAX_CARDS, MAX_QUERY_SERIES, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS, RANK_ROWS, columnLabel, numericKeys, resolveMapping, timeKeys } from '@/core/dashboards/query';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { ColumnSettings } from './column-settings';
import { CombineFields } from './combine-editor';
import { Choice, CountField, PickList, ScaleFields, ThresholdFields } from './field-parts';
import type { DashboardSources } from './labels';
import { definitionOf, useQueryError, useQueryRun } from './query-widget';
import { SourcePicker } from './source-picker';
import { TableToolsFields } from './table-settings';
import type { WidgetProject } from './widget-parts';

type Draft = WidgetOf<'query'>;
type Update = (patch: Partial<Draft>) => void;

const VIEW_ICON: Record<QueryView, IconName> = {
  table: 'columns',
  number: 'digits',
  cards: 'cards',
  gauge: 'gauge',
  line: 'activity',
  area: 'area',
  bar: 'bars',
  ranking: 'ranking',
  pie: 'pie',
  funnel: 'funnel',
  heatmap: 'heat',
};

function same(draft: QueryDefinition, applied: QueryDefinition | null): boolean {
  return applied !== null && JSON.stringify(draft) === JSON.stringify(applied);
}

interface MappingProps {
  draft: Draft;
  table: QueryTable;
  mapping: QueryMapping;
  update: Update;
}

/** Which columns of the result become what, for every way to draw it except the table. */
function MappingFields({ draft, table, mapping, update }: MappingProps) {
  const t = useTranslator();
  const keys = table.columns.map((column) => column.key);
  const numeric = numericKeys(table);
  const times = timeKeys(table);
  const { x, y, split } = mapping;
  const name = (key: string) => {
    const label = columnLabel(key, draft.columns);
    return label === key ? key : `${label} (${key})`;
  };
  const column = (id: string, label: string, about: string, value: string | null, options: readonly string[], onChange: (key: string | null) => void, none?: string) => (
    <Choice
      id={id}
      label={label}
      about={about}
      value={value ?? ''}
      options={[...(none === undefined ? [] : [{ value: '', label: none }]), ...options.map((key) => ({ value: key, label: name(key) }))]}
      onChange={(key) => onChange(key || null)}
    />
  );
  const value = () => column('widget-value', t('dashboards.query.value'), 'queryValue', y[0] ?? null, numeric.filter((key) => key !== x && key !== split), (key) => update({ y: key ? [key] : [] }));
  const category = () => column('widget-x', t('dashboards.query.category'), 'queryCategory', x, keys, (key) => update({ x: key }));
  const several = (label: string, about: string, max: number) => (
    <PickList mono label={label} about={about} items={numeric.filter((key) => key !== x && key !== split).map((key) => ({ id: key, name: name(key) }))} chosen={y} max={max} onChange={(next) => update({ y: next })} />
  );
  const aggregate = (options: readonly Draft['aggregate'][]) => (
    <Choice id="widget-query-aggregate" label={t('dashboards.editor.aggregate')} about="queryAggregate" value={draft.aggregate} options={options.map((how) => ({ value: how, label: t(`dashboards.query.aggregate.${how}`) }))} onChange={(how) => update({ aggregate: how })} />
  );

  switch (draft.view) {
    case 'table':
      return null;
    case 'number':
      return (
        <div className="form-grid">
          {value()}
          {aggregate(QUERY_AGGREGATES)}
        </div>
      );
    case 'gauge':
      return (
        <>
          <div className="form-grid">
            {value()}
            {aggregate(QUERY_AGGREGATES)}
          </div>
          <ScaleFields min={draft.min} max={draft.max} onChange={update} />
        </>
      );
    case 'cards':
      return (
        <>
          <div className="form-grid">
            {column('widget-x', t('dashboards.query.cardLabel'), 'queryCardLabel', x, keys, (key) => update({ x: key, y: key ? y.filter((item) => item !== key).slice(0, 1) : [] }), t('dashboards.query.cardPerColumn'))}
            {x ? value() : aggregate(QUERY_AGGREGATES.filter((how) => how !== 'count'))}
          </div>
          {x ? null : several(t('dashboards.query.cardValues', { max: MAX_CARDS }), 'queryCards', MAX_CARDS)}
        </>
      );
    case 'line':
    case 'area':
    case 'bar':
      return (
        <>
          <div className="form-grid">
            {draft.view === 'bar' ? category() : column('widget-x', t('dashboards.query.timeAxis'), 'queryTime', x, [...times, ...numeric.filter((key) => !times.includes(key))], (key) => update({ x: key }))}
            {column('widget-split', t('dashboards.query.split'), 'querySplit', split, keys.filter((key) => key !== x), (key) => update({ split: key }), t('dashboards.query.noSplit'))}
          </div>
          {several(split ? t('dashboards.query.seriesOne') : t('dashboards.query.series', { max: MAX_QUERY_SERIES }), 'querySeries', split ? 1 : MAX_QUERY_SERIES)}
        </>
      );
    case 'pie':
      return (
        <div className="form-grid">
          {category()}
          {value()}
        </div>
      );
    case 'ranking':
      return (
        <div className="form-grid">
          {category()}
          {value()}
          <Choice id="widget-order" label={t('dashboards.editor.order')} about="order" value={draft.order} options={(['desc', 'asc'] as const).map((order) => ({ value: order, label: t(`dashboards.order.${order}`) }))} onChange={(order) => update({ order })} />
          <CountField id="widget-top" label={t('dashboards.editor.limit')} about="top" value={draft.top} min={RANK_ROWS.min} max={RANK_ROWS.max} onChange={(top) => update({ top })} />
        </div>
      );
    case 'funnel':
      return (
        <div className="form-grid">
          {column('widget-x', t('dashboards.query.step'), 'queryStep', x, keys, (key) => update({ x: key }))}
          {value()}
        </div>
      );
    case 'heatmap':
      return (
        <div className="form-grid">
          {column('widget-x', t('dashboards.query.across'), 'queryAcross', x, keys.filter((key) => key !== split), (key) => update({ x: key }))}
          {column('widget-split', t('dashboards.query.down'), 'queryDown', split, keys.filter((key) => key !== x), (key) => update({ split: key }))}
          {value()}
        </div>
      );
  }
}

function ViewPicker({ value, onPick }: { value: QueryView; onPick: (view: QueryView) => void }) {
  const t = useTranslator();
  return (
    <div className="field">
      <FieldLabel help={t('dashboards.help.queryView')} helpLabel={t('dashboards.help.aria')}>
        {t('dashboards.query.viewLabel')}
      </FieldLabel>
      <div className="query-views" role="radiogroup" aria-label={t('dashboards.query.viewLabel')}>
        {QUERY_VIEWS.map((view) => (
          <button key={view} type="button" role="radio" aria-checked={value === view} className={cn('query-view-btn', value === view && 'is-on')} onClick={() => onPick(view)}>
            <Icon name={VIEW_ICON[view]} size={15} />
            <span>{t(`dashboards.query.view.${view}`)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function QueryFields({
  project,
  range,
  draft,
  sources,
  applied,
  update,
  onRun,
}: {
  project: WidgetProject;
  range: BoardPeriod;
  draft: Draft;
  sources: DashboardSources;
  applied: QueryDefinition | null;
  update: Update;
  onRun: (definition: QueryDefinition | null) => void;
}) {
  const t = useTranslator();
  const errorText = useQueryError();
  const { data, error, loading } = useQueryRun(project.id, applied, range);
  const [drawn, setDrawn] = useState<string[]>([]);
  const help = (key: string) => t(`dashboards.help.${key}` as MessageKey);
  const helpLabel = t('dashboards.help.aria');
  const definition = definitionOf(draft);
  const changed = !same(definition, applied);
  const table = data?.table ?? null;
  const mapping = table ? resolveMapping(table, draft.view, draft) : null;

  const pickView = (view: QueryView) => {
    if (view === draft.view) return;
    if (view === 'table') {
      setDrawn(draft.y);
      return update({ view, y: [] });
    }
    const y = draft.view === 'table' && drawn.length ? drawn : draft.y;
    if (view !== 'cards') return update({ view, y });
    const numeric = table ? numericKeys(table) : [];
    const named = draft.x ?? table?.columns.find((column) => !numeric.includes(column.key))?.key ?? null;
    update({ view, y, x: table && table.rows.length > 1 && numeric.length === 1 ? named : null, ...(draft.aggregate === 'count' ? { aggregate: 'last' } : {}) });
  };

  let status = '';
  if (!applied) status = t('dashboards.query.notRun');
  else if (loading) status = t('dashboards.query.running');
  else if (error) status = errorText(error);
  else if (data) status = t('dashboards.query.result', { rows: data.table.rows.length, columns: data.table.columns.length, ms: data.ms });

  return (
    <>
      <SourcePicker
        project={project}
        sources={sources}
        value={draft}
        idPrefix="widget"
        help={help}
        helpLabel={helpLabel}
        onChange={(patch, runnable) => {
          const switched = 'resourceId' in patch || 'query' in patch;
          update({ ...patch, ...(switched ? { x: null, y: [], split: null } : {}) });
          if (switched) onRun(runnable ? { ...definition, ...patch } : null);
        }}
        onRun={(params) => onRun({ ...definition, params })}
      />

      <CombineFields project={project} sources={sources} draft={draft} definition={definition} parts={data?.parts ?? []} computedErrors={data?.computedErrors ?? []} help={help} helpLabel={helpLabel} update={update} onRun={onRun} />

      <div className="query-run">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => onRun(draft.query ? definition : null)} disabled={!draft.query || loading}>
          <Icon name={loading ? 'refresh' : 'play'} size={14} className={loading ? 'spin' : undefined} />
          {t('dashboards.query.run')}
        </button>
        <span className={cn('xs grow', error && applied ? 'error-text' : 'faint')}>
          {status}
          {applied && changed && !loading ? ` · ${t('dashboards.query.changed')}` : ''}
        </span>
      </div>

      <ViewPicker value={draft.view} onPick={pickView} />

      {!table || !mapping ? (
        <span className="hint">{t('dashboards.query.mapAfterRun')}</span>
      ) : draft.view === 'table' ? (
        <>
          <ColumnSettings table={table} settings={draft.columns} legacy={mapping.y} visibility help={help('queryColumns')} helpLabel={helpLabel} onChange={(columns) => update({ columns, y: [] })} />
          <label className="check">
            <input type="checkbox" checked={draft.wrap} onChange={(event) => update({ wrap: event.target.checked })} />
            <span>{t('dashboards.query.wrapOption')}</span>
          </label>
          <TableToolsFields table={table} columns={draft.columns} tools={draft.tools} help={help} helpLabel={helpLabel} onChange={(tools) => update({ tools })} />
        </>
      ) : (
        <>
          <MappingFields draft={draft} table={table} mapping={mapping} update={update} />
          <Choice id="widget-unit" label={t('dashboards.query.unit')} about="queryUnit" value={draft.unit} options={QUERY_UNITS.map((unit) => ({ value: unit, label: t(`dashboards.query.unit.${unit}`) }))} onChange={(unit) => update({ unit })} />
          <details className="column-details">
            <summary>{t('dashboards.query.columnNames')}</summary>
            <ColumnSettings table={table} settings={draft.columns} legacy={[]} visibility={false} help={help('queryColumnNames')} helpLabel={helpLabel} onChange={(columns) => update({ columns })} />
          </details>
        </>
      )}

      {draft.view === 'number' || draft.view === 'cards' || draft.view === 'gauge' ? <ThresholdFields value={draft} onChange={update} /> : null}

      <Choice
        id="widget-refresh"
        label={t('dashboards.query.refreshEvery')}
        about="queryRefresh"
        value={draft.refresh}
        options={QUERY_REFRESH.map((refresh) => ({ value: refresh, label: t(`dashboards.query.refresh.${refresh}`) }))}
        onChange={(refresh) => {
          update({ refresh });
          if (applied) onRun({ ...applied, refresh });
        }}
      />
    </>
  );
}
