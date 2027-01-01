'use client';

import type { ColumnSetting, QueryTable } from '@/core/dashboards/query';
import { columnLabel } from '@/core/dashboards/query';
import type { PageSize, SortDirection, TableTools } from '@/core/dashboards/table';
import { MAX_TABLE_FILTERS, PAGE_SIZES, PLAIN_TABLE_ROWS, SORT_DIRECTIONS, emptyFilter, fitTools } from '@/core/dashboards/table';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Segmented } from '@/shared/ui/interactive';
import { SelectBox } from '@/shared/ui/select-box';
import { FilterField, useFilterSpecs } from './table-tools';

export function ToolOption({ checked, title, hint, onChange }: { checked: boolean; title: string; hint?: string; onChange: (on: boolean) => void }) {
  return (
    <label className="check table-option">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="check-two">
        {title}
        {hint ? <small>{hint}</small> : null}
      </span>
    </label>
  );
}

export function TableToolsFields({ table, columns, tools, help, helpLabel, onChange }: { table: QueryTable; columns: ColumnSetting[]; tools: TableTools; help: (key: string) => string; helpLabel: string; onChange: (tools: TableTools) => void }) {
  const t = useTranslator();
  const keys = table.columns.map((column) => column.key);
  const specs = useFilterSpecs(table, keys, (key) => columnLabel(key, columns));
  const own = fitTools(tools, table);
  const set = (patch: Partial<TableTools>) => onChange({ ...own, ...patch });
  const full = own.filters.length >= MAX_TABLE_FILTERS;
  const chosen = own.filters.flatMap((filter) => {
    const spec = specs.find((item) => item.column.key === filter.key);
    return spec ? [{ filter, spec }] : [];
  });
  return (
    <div className="field">
      <span className="label">{t('dashboards.table.tools')}</span>
      <span className="hint">{t('dashboards.table.toolsHint')}</span>
      <div className="table-options">
        <ToolOption checked={own.search} title={t('dashboards.table.optionSearch')} hint={t('dashboards.table.optionSearchHint')} onChange={(search) => set({ search })} />
        <ToolOption checked={own.sortable} title={t('dashboards.table.optionSort')} hint={t('dashboards.table.optionSortHint')} onChange={(sortable) => set({ sortable })} />
        <ToolOption checked={own.pageSize !== null} title={t('dashboards.table.optionPages')} hint={t('dashboards.table.optionPagesHint', { count: PLAIN_TABLE_ROWS })} onChange={(on) => set({ pageSize: on ? PAGE_SIZES[1] : null })} />
        {own.pageSize !== null ? (
          <div className="table-option-more">
            <span className="xs faint">{t('dashboards.table.rowsPerPage')}</span>
            <Segmented<string> value={String(own.pageSize)} options={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))} onChange={(size) => set({ pageSize: Number(size) as PageSize })} />
          </div>
        ) : null}
      </div>
      <div className="form-grid">
        <div className="field">
          <FieldLabel htmlFor="widget-table-order" help={help('tableOrder')} helpLabel={helpLabel}>
            {t('dashboards.table.order')}
          </FieldLabel>
          <SelectBox id="widget-table-order" className="select" value={own.order?.key ?? ''} onChange={(event) => set({ order: event.target.value ? { key: event.target.value, direction: own.order?.direction ?? 'desc' } : null })}>
            <option value="">{t('dashboards.table.orderNone')}</option>
            {keys.map((key) => (
              <option key={key} value={key}>
                {columnLabel(key, columns)}
              </option>
            ))}
          </SelectBox>
        </div>
        {own.order ? (
          <div className="field">
            <span className="label">{t('dashboards.table.direction')}</span>
            <Segmented<SortDirection> value={own.order.direction} options={SORT_DIRECTIONS.map((direction) => ({ value: direction, label: t(`dashboards.table.direction.${direction}`) }))} onChange={(direction) => set({ order: own.order ? { ...own.order, direction } : null })} />
          </div>
        ) : null}
      </div>
      <div className="field">
        <FieldLabel help={help('tableFilters')} helpLabel={helpLabel}>
          {t('dashboards.table.filterColumns', { max: MAX_TABLE_FILTERS })}
        </FieldLabel>
        <div className="key-picker query-columns" role="group" aria-label={t('dashboards.table.filterColumns', { max: MAX_TABLE_FILTERS })}>
          {specs.map(({ column, kind, label }) => {
            const on = own.filters.some((filter) => filter.key === column.key);
            return (
              <label key={column.key} className={cn('check key-option', on && 'is-on', full && !on && 'is-disabled')} title={column.key}>
                <input type="checkbox" checked={on} disabled={full && !on} onChange={() => set({ filters: on ? own.filters.filter((filter) => filter.key !== column.key) : [...own.filters, emptyFilter(column.key)] })} />
                <span className="grow trunc">{label}</span>
                <span className="xs faint">{t(`dashboards.table.kind.${kind}`)}</span>
              </label>
            );
          })}
        </div>
      </div>
      {chosen.length ? (
        <details className="column-details">
          <summary>{t('dashboards.table.filterStart')}</summary>
          <span className="hint">{t('dashboards.table.filterStartHint')}</span>
          <div className="filter-fields">
            {chosen.map(({ filter, spec }) => (
              <div key={filter.key} className="field">
                <span className="filter-name trunc" title={filter.key}>
                  {spec.label}
                </span>
                <FilterField column={spec.column} kind={spec.kind} label={spec.label} filter={filter} rows={table.rows} onChange={(next) => set({ filters: own.filters.map((item) => (item.key === next.key ? next : item)) })} />
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}
