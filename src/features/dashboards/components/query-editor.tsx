'use client';

import type { BoardPeriod, QueryDefinition, Widget, WidgetOf } from '@/core/dashboards/model';
import { MAX_QUERY_SERIES, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS, columnLabel, numericKeys, resolveMapping, timeKeys } from '@/core/dashboards/query';
import type { QueryView } from '@/core/dashboards/query';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';
import { ColumnSettings } from './column-settings';
import type { DashboardSources } from './labels';
import type { WidgetProject } from './widget-content';
import { definitionOf, useQueryError, useQueryRun } from './query-widget';
import { CombineFields } from './combine-editor';
import { DEFAULT_QUERY, SourcePicker } from './source-picker';

const VIEW_ICON: Record<QueryView, IconName> = { table: 'columns', number: 'gauge', line: 'activity', bar: 'signal', pie: 'target' };

export { DEFAULT_QUERY };

export function preferredResource(sources: DashboardSources): { id: string; kind: string } | null {
  return sources.resources.find((item) => item.kind === 'postgres' || item.kind === 'clickhouse') ?? sources.resources[0] ?? null;
}

function same(draft: QueryDefinition, applied: QueryDefinition | null): boolean {
  return applied !== null && JSON.stringify(draft) === JSON.stringify(applied);
}

function ColumnChecks({ id, label, help, helpLabel, options, chosen, max, name, onChange }: { id: string; label: string; help: string; helpLabel: string; options: string[]; chosen: string[]; max?: number; name: (key: string) => string; onChange: (next: string[]) => void }) {
  return (
    <div className="field">
      <FieldLabel help={help} helpLabel={helpLabel}>
        {label}
      </FieldLabel>
      <div className="key-picker query-columns" role="group" aria-label={label} id={id}>
        {options.map((key) => {
          const on = chosen.includes(key);
          const blocked = max !== undefined && !on && chosen.length >= max;
          return (
            <label key={key} className={cn('check key-option', on && 'is-on', blocked && 'is-disabled')} title={key}>
              <input type="checkbox" checked={on} disabled={blocked} onChange={() => onChange(on ? chosen.filter((item) => item !== key) : [...chosen, key])} />
              <span className="grow trunc mono">{name(key)}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function ColumnSelect({ id, label, help, helpLabel, value, options, none, name, onChange }: { id: string; label: string; help: string; helpLabel: string; value: string | null; options: string[]; none?: string; name: (key: string) => string; onChange: (value: string | null) => void }) {
  return (
    <div className="field">
      <FieldLabel htmlFor={id} help={help} helpLabel={helpLabel}>
        {label}
      </FieldLabel>
      <SelectBox id={id} className="select" value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
        {none !== undefined ? <option value="">{none}</option> : null}
        {options.map((key) => (
          <option key={key} value={key}>
            {name(key)}
          </option>
        ))}
      </SelectBox>
    </div>
  );
}

export function QueryFields({
  project,
  range,
  draft,
  sources,
  applied,
  help,
  helpLabel,
  update,
  onRun,
}: {
  project: WidgetProject;
  range: BoardPeriod;
  draft: WidgetOf<'query'>;
  sources: DashboardSources;
  applied: QueryDefinition | null;
  help: (key: string) => string;
  helpLabel: string;
  update: (patch: Partial<Widget>) => void;
  onRun: (definition: QueryDefinition | null) => void;
}) {
  const t = useTranslator();
  const errorText = useQueryError();
  const { data, error, loading } = useQueryRun(project.id, applied, range);
  const definition = definitionOf(draft);
  const changed = !same(definition, applied);
  const table = data?.table ?? null;
  const mapping = table ? resolveMapping(table, draft.view, draft) : null;
  const keys = table?.columns.map((column) => column.key) ?? [];
  const numeric = table ? numericKeys(table) : [];
  const times = table ? timeKeys(table) : [];
  const name = (key: string) => {
    const label = columnLabel(key, draft.columns);
    return label === key ? key : `${label} (${key})`;
  };

  const run = () => onRun(draft.query ? definition : null);

  let status: string;
  if (!applied) status = t('dashboards.query.notRun');
  else if (loading) status = t('dashboards.query.running');
  else if (error) status = errorText(error);
  else if (data) status = t('dashboards.query.result', { rows: data.table.rows.length, columns: data.table.columns.length, ms: data.ms });
  else status = '';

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
          update({ ...patch, ...(switched ? { x: null, y: [], split: null } : {}) } as Partial<Widget>);
          if (switched) onRun(runnable ? { ...definition, ...patch } : null);
        }}
        onRun={(params) => onRun({ ...definition, params })}
      />

      <CombineFields project={project} sources={sources} draft={draft} definition={definition} parts={data?.parts ?? []} computedErrors={data?.computedErrors ?? []} help={help} helpLabel={helpLabel} update={update} onRun={onRun} />

      <div className="query-run">
        <button type="button" className="btn btn-sm btn-primary" onClick={run} disabled={!draft.query || loading}>
          <Icon name={loading ? 'refresh' : 'play'} size={14} className={loading ? 'spin' : undefined} />
          {t('dashboards.query.run')}
        </button>
        <span className={cn('xs grow', error && applied ? 'error-text' : 'faint')} title={status}>
          {status}
          {applied && changed && !loading ? ` · ${t('dashboards.query.changed')}` : ''}
        </span>
      </div>

      <div className="field">
        <FieldLabel help={help('queryView')} helpLabel={helpLabel}>
          {t('dashboards.query.viewLabel')}
        </FieldLabel>
        <div className="query-views" role="radiogroup" aria-label={t('dashboards.query.viewLabel')}>
          {QUERY_VIEWS.map((view) => (
            <button key={view} type="button" role="radio" aria-checked={draft.view === view} className={cn('query-view-btn', draft.view === view && 'is-on')} onClick={() => update({ view } as Partial<Widget>)}>
              <Icon name={VIEW_ICON[view]} size={15} />
              <span>{t(`dashboards.query.view.${view}` as MessageKey)}</span>
            </button>
          ))}
        </div>
      </div>

      {!table || !mapping ? (
        <span className="hint">{t('dashboards.query.mapAfterRun')}</span>
      ) : (
        <>
          {draft.view === 'table' ? (
            <>
              <ColumnSettings table={table} settings={draft.columns} legacy={mapping.y} visibility help={help('queryColumns')} helpLabel={helpLabel} onChange={(columns) => update({ columns, y: [] } as Partial<Widget>)} />
              <label className="check">
                <input type="checkbox" checked={draft.wrap} onChange={(event) => update({ wrap: event.target.checked } as Partial<Widget>)} />
                <span>{t('dashboards.query.wrapOption')}</span>
              </label>
            </>
          ) : null}

          {draft.view === 'number' ? (
            <div className="form-grid">
              <ColumnSelect id="widget-value" label={t('dashboards.query.value')} help={help('queryValue')} helpLabel={helpLabel} value={mapping.y[0] ?? null} options={numeric} name={name} onChange={(key) => update({ y: key ? [key] : [] } as Partial<Widget>)} />
              <div className="field">
                <FieldLabel htmlFor="widget-query-aggregate" help={help('queryAggregate')} helpLabel={helpLabel}>
                  {t('dashboards.editor.aggregate')}
                </FieldLabel>
                <SelectBox id="widget-query-aggregate" className="select" value={draft.aggregate} onChange={(event) => update({ aggregate: event.target.value } as Partial<Widget>)}>
                  {QUERY_AGGREGATES.map((item) => (
                    <option key={item} value={item}>
                      {t(`dashboards.query.aggregate.${item}` as MessageKey)}
                    </option>
                  ))}
                </SelectBox>
              </div>
            </div>
          ) : null}

          {draft.view === 'line' || draft.view === 'bar' ? (
            <>
              <div className="form-grid">
                <ColumnSelect
                  id="widget-x"
                  label={draft.view === 'line' ? t('dashboards.query.timeAxis') : t('dashboards.query.category')}
                  help={help(draft.view === 'line' ? 'queryTime' : 'queryCategory')}
                  helpLabel={helpLabel}
                  value={mapping.x}
                  options={draft.view === 'line' ? [...times, ...numeric.filter((key) => !times.includes(key))] : keys}
                  name={name}
                  onChange={(key) => update({ x: key } as Partial<Widget>)}
                />
                <ColumnSelect
                  id="widget-split"
                  label={t('dashboards.query.split')}
                  help={help('querySplit')}
                  helpLabel={helpLabel}
                  value={mapping.split}
                  options={keys.filter((key) => key !== mapping.x)}
                  none={t('dashboards.query.noSplit')}
                  name={name}
                  onChange={(key) => update({ split: key } as Partial<Widget>)}
                />
              </div>
              <ColumnChecks
                id="widget-series"
                label={mapping.split ? t('dashboards.query.seriesOne') : t('dashboards.query.series', { max: MAX_QUERY_SERIES })}
                help={help('querySeries')}
                helpLabel={helpLabel}
                options={numeric.filter((key) => key !== mapping.x && key !== mapping.split)}
                chosen={mapping.y}
                max={mapping.split ? 1 : MAX_QUERY_SERIES}
                name={name}
                onChange={(next) => update({ y: next } as Partial<Widget>)}
              />
            </>
          ) : null}

          {draft.view === 'pie' ? (
            <div className="form-grid">
              <ColumnSelect id="widget-x" label={t('dashboards.query.category')} help={help('queryCategory')} helpLabel={helpLabel} value={mapping.x} options={keys} name={name} onChange={(key) => update({ x: key } as Partial<Widget>)} />
              <ColumnSelect id="widget-value" label={t('dashboards.query.value')} help={help('queryValue')} helpLabel={helpLabel} value={mapping.y[0] ?? null} options={numeric.filter((key) => key !== mapping.x)} name={name} onChange={(key) => update({ y: key ? [key] : [] } as Partial<Widget>)} />
            </div>
          ) : null}

          {draft.view !== 'table' ? (
            <div className="field">
              <FieldLabel htmlFor="widget-unit" help={help('queryUnit')} helpLabel={helpLabel}>
                {t('dashboards.query.unit')}
              </FieldLabel>
              <SelectBox id="widget-unit" className="select" value={draft.unit} onChange={(event) => update({ unit: event.target.value } as Partial<Widget>)}>
                {QUERY_UNITS.map((item) => (
                  <option key={item} value={item}>
                    {t(`dashboards.query.unit.${item}` as MessageKey)}
                  </option>
                ))}
              </SelectBox>
            </div>
          ) : null}

          {draft.view !== 'table' ? (
            <details className="column-details">
              <summary>{t('dashboards.query.columnNames')}</summary>
              <ColumnSettings table={table} settings={draft.columns} legacy={[]} visibility={false} help={help('queryColumnNames')} helpLabel={helpLabel} onChange={(columns) => update({ columns } as Partial<Widget>)} />
            </details>
          ) : null}
        </>
      )}

      {draft.view === 'number' ? (
        <>
          <div className="form-grid">
            <div className="field">
              <FieldLabel htmlFor="widget-direction" help={help('direction')} helpLabel={helpLabel}>
                {t('dashboards.editor.direction')}
              </FieldLabel>
              <SelectBox id="widget-direction" className="select" value={draft.direction} onChange={(event) => update({ direction: event.target.value } as Partial<Widget>)}>
                <option value="above">{t('dashboards.editor.direction.above')}</option>
                <option value="below">{t('dashboards.editor.direction.below')}</option>
              </SelectBox>
            </div>
            <div className="field">
              <FieldLabel htmlFor="widget-warn" help={help('warn')} helpLabel={helpLabel}>
                {t('dashboards.editor.warn')}
              </FieldLabel>
              <input id="widget-warn" className="input" inputMode="decimal" defaultValue={draft.warn ?? ''} onChange={(event) => update({ warn: numberOrNull(event.target.value) } as Partial<Widget>)} />
            </div>
            <div className="field">
              <FieldLabel htmlFor="widget-crit" help={help('crit')} helpLabel={helpLabel}>
                {t('dashboards.editor.crit')}
              </FieldLabel>
              <input id="widget-crit" className="input" inputMode="decimal" defaultValue={draft.crit ?? ''} onChange={(event) => update({ crit: numberOrNull(event.target.value) } as Partial<Widget>)} />
            </div>
          </div>
          <span className="hint">{t('dashboards.editor.thresholdHint')}</span>
        </>
      ) : null}

      <div className="field">
        <FieldLabel htmlFor="widget-refresh" help={help('queryRefresh')} helpLabel={helpLabel}>
          {t('dashboards.query.refreshEvery')}
        </FieldLabel>
        <SelectBox
          id="widget-refresh"
          className="select"
          value={draft.refresh}
          onChange={(event) => {
            const refresh = event.target.value as QueryDefinition['refresh'];
            update({ refresh } as Partial<Widget>);
            if (applied) onRun({ ...applied, refresh });
          }}
        >
          {QUERY_REFRESH.map((item) => (
            <option key={item} value={item}>
              {t(`dashboards.query.refresh.${item}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </div>
    </>
  );
}

function numberOrNull(text: string): number | null {
  if (!text.trim()) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}
