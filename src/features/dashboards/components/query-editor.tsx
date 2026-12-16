'use client';

import { useEffect, useState } from 'react';
import type { DashboardRange, QueryDefinition, Widget, WidgetOf } from '@/core/dashboards/model';
import { MAX_QUERY_SERIES, QUERY_AGGREGATES, QUERY_REFRESH, QUERY_UNITS, QUERY_VIEWS, columnLabel, numericKeys, resolveMapping, timeKeys } from '@/core/dashboards/query';
import type { QueryView } from '@/core/dashboards/query';
import { QUERY_GROUPS } from '@/core/explorer/catalog';
import type { SqlDialect } from '@/core/sql/complete';
import type { QueryOffer } from '@/services/explorer/run';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { queryOffersAction } from '@/features/dashboards/actions';
import { ColumnSettings } from './column-settings';
import { SqlEditor } from './sql-editor';
import type { DashboardSources } from './labels';
import type { WidgetProject } from './widget-content';
import { definitionOf, useQueryError, useQueryRun } from './query-widget';

const VIEW_ICON: Record<QueryView, IconName> = { table: 'columns', number: 'gauge', line: 'activity', bar: 'signal', pie: 'target' };
const WORD_OPTIONS = new Set(['all', 'any', 'slow', 'failed']);

export const DEFAULT_QUERY: Record<string, string> = { postgres: 'pg.sql', clickhouse: 'ch.sql', nats: 'nats.streams', redis: 'redis.info' };

export function preferredResource(sources: DashboardSources): { id: string; kind: string } | null {
  return sources.resources.find((item) => item.kind === 'postgres' || item.kind === 'clickhouse') ?? sources.resources[0] ?? null;
}

interface Offer {
  resourceId: string;
  queries: QueryOffer[];
  members: { id: string; name: string; host: string }[];
  error: string | null;
}

function useOffer(projectId: string, resourceId: string): Offer | null {
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    if (!resourceId) return;
    let live = true;
    queryOffersAction(projectId, resourceId)
      .then((result) => {
        if (live) setOffer('error' in result ? { resourceId, queries: [], members: [], error: result.error } : { resourceId, ...result, error: null });
      })
      .catch(() => {
        if (live) setOffer({ resourceId, queries: [], members: [], error: 'dashboards.query.offersFailed' });
      });
    return () => {
      live = false;
    };
  }, [projectId, resourceId]);
  return offer?.resourceId === resourceId ? offer : null;
}

function same(draft: QueryDefinition, applied: QueryDefinition | null): boolean {
  return applied !== null && JSON.stringify(draft) === JSON.stringify(applied);
}

function needsInput(offer: QueryOffer | undefined): boolean {
  return Boolean(offer?.params.some((param) => param.required && param.default === undefined));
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
  range: DashboardRange;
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
  const offer = useOffer(project.id, draft.resourceId);
  const { data, error, loading } = useQueryRun(project.id, applied, range);
  const current = offer?.queries.find((item) => item.id === draft.query);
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

  const pickResource = (resourceId: string) => {
    const kind = sources.resources.find((item) => item.id === resourceId)?.kind ?? '';
    const next = { resourceId, query: DEFAULT_QUERY[kind] ?? '', params: {}, member: null };
    update({ ...next, x: null, y: [], split: null } as Partial<Widget>);
    onRun(next.query ? { ...definition, ...next } : null);
  };

  const pickQuery = (query: string) => {
    const next = { query, params: {} };
    update({ ...next, x: null, y: [], split: null } as Partial<Widget>);
    onRun(query && !needsInput(offer?.queries.find((item) => item.id === query)) ? { ...definition, ...next } : null);
  };

  const run = () => onRun(draft.query ? definition : null);
  const dialect: SqlDialect | null = draft.query === 'pg.sql' ? 'postgres' : draft.query === 'ch.sql' ? 'clickhouse' : null;
  const setParam = (name: string, value: string) => update({ params: { ...draft.params, [name]: value } } as Partial<Widget>);

  let status: string;
  if (!applied) status = t('dashboards.query.notRun');
  else if (loading) status = t('dashboards.query.running');
  else if (error) status = errorText(error);
  else if (data) status = t('dashboards.query.result', { rows: data.table.rows.length, columns: data.table.columns.length, ms: data.ms });
  else status = '';

  return (
    <>
      <div className="field">
        <FieldLabel htmlFor="widget-resource" help={help('queryResource')} helpLabel={helpLabel}>
          {t('dashboards.editor.resource')}
        </FieldLabel>
        <SelectBox id="widget-resource" className="select" value={draft.resourceId} onChange={(event) => pickResource(event.target.value)}>
          {sources.resources.map((resource) => (
            <option key={resource.id} value={resource.id}>
              {resource.name} · {t(`kind.${resource.kind}` as MessageKey)}
            </option>
          ))}
        </SelectBox>
      </div>

      <div className="field">
        <FieldLabel htmlFor="widget-query" help={help('query')} helpLabel={helpLabel}>
          {t('dashboards.query.query')}
        </FieldLabel>
        {!offer ? (
          <InlineSkeleton lines={1} />
        ) : offer.error ? (
          <span className="error-text small">{errorText(offer.error)}</span>
        ) : (
          <SelectBox id="widget-query" className="select" value={current ? draft.query : ''} onChange={(event) => pickQuery(event.target.value)}>
            {!current ? <option value="">{t('dashboards.query.pickQuery')}</option> : null}
            {QUERY_GROUPS.filter((group) => offer.queries.some((item) => item.group === group)).map((group) => (
              <optgroup key={group} label={t(`explorer.group.${group}` as MessageKey)}>
                {offer.queries
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {t(`explorer.q.${item.id}.title` as MessageKey)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </SelectBox>
        )}
        {current && hasKey(`explorer.q.${current.id}.about`) ? <span className="hint">{t(`explorer.q.${current.id}.about` as MessageKey)}</span> : null}
      </div>

      {offer?.members.length ? (
        <div className="field">
          <FieldLabel htmlFor="widget-member" help={help('queryMember')} helpLabel={helpLabel}>
            {t('dashboards.query.member')}
          </FieldLabel>
          <SelectBox id="widget-member" className="select" value={draft.member ?? ''} onChange={(event) => update({ member: event.target.value || null } as Partial<Widget>)}>
            <option value="">{t('dashboards.query.allMembers')}</option>
            {offer.members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </SelectBox>
        </div>
      ) : null}

      {current?.params.filter((param) => !(dialect === 'postgres' && param.name === 'database' && current.params.some((item) => item.type === 'sql'))).map((param) => (
        <div key={param.name} className="field">
          <label htmlFor={`widget-param-${param.name}`}>
            {t(`explorer.param.${param.name}` as MessageKey)}
            {param.required ? ' *' : ''}
          </label>
          {param.type === 'select' ? (
            <SelectBox id={`widget-param-${param.name}`} className="select" value={draft.params[param.name] ?? param.default ?? ''} onChange={(event) => setParam(param.name, event.target.value)}>
              {(param.options ?? []).map((option) => (
                <option key={option} value={option}>
                  {WORD_OPTIONS.has(option) ? t(`explorer.option.${option}` as MessageKey) : option}
                </option>
              ))}
            </SelectBox>
          ) : param.type === 'sql' && dialect ? (
            <SqlEditor
              id={`widget-param-${param.name}`}
              projectId={project.id}
              resourceId={draft.resourceId}
              member={draft.member}
              dialect={dialect}
              value={draft.params[param.name] ?? param.default ?? ''}
              database={draft.params.database?.trim() || null}
              onChange={(sql) => setParam(param.name, sql)}
              onDatabase={current?.params.some((item) => item.name === 'database') ? (database) => setParam('database', database) : null}
              onRun={(sql) => onRun({ ...definition, params: { ...draft.params, [param.name]: sql } })}
            />
          ) : param.type === 'sql' ? (
            <>
              <textarea
                id={`widget-param-${param.name}`}
                className="textarea mono query-sql"
                rows={8}
                spellCheck={false}
                value={draft.params[param.name] ?? param.default ?? ''}
                onChange={(event) => setParam(param.name, event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    onRun({ ...definition, params: { ...draft.params, [param.name]: event.currentTarget.value } });
                  }
                }}
              />
              <span className="hint">
                <InlineMarkdown text={t('dashboards.query.variables')} />
              </span>
            </>
          ) : (
            <input
              id={`widget-param-${param.name}`}
              className={cn('input', param.type !== 'number' && 'mono')}
              type={param.type === 'number' ? 'number' : 'text'}
              min={param.min}
              max={param.max}
              value={draft.params[param.name] ?? ''}
              placeholder={param.default ?? ''}
              onChange={(event) => setParam(param.name, event.target.value)}
            />
          )}
        </div>
      ))}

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
