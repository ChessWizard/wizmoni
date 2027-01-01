'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ArrangedColumn, QueryTable } from '@/core/dashboards/query';
import { formatQueryValue, wholeDay } from '@/core/dashboards/query';
import type { FilterKind, FilterKinds, FilterWords, TableFilter, TableOrder, TablePage, TableTools } from '@/core/dashboards/table';
import { PLAIN_TABLE_ROWS, choiceText, emptyFilter, filterChoices, filterKinds, filterOn, filterRows, filterText, hasWords, nextOrder, numberRange, pageOf, searchTexts, sortRows, wordsOf } from '@/core/dashboards/table';
import type { ColumnUnit, ExplorerColumn } from '@/core/explorer/catalog';
import { dateInput, parseDateInput, zonedEpoch } from '@/core/reports/model';
import { fold } from '@/core/search/rank';
import { zonedDayKey } from '@/core/time/zone';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { HelpTip } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Popover } from '@/shared/ui/popover';

type Row = Record<string, unknown>;

export function SearchBox({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  const t = useTranslator();
  return (
    <span className="table-search">
      <Icon name="search" size={13} />
      <input
        type="search"
        value={value}
        placeholder={label}
        aria-label={label}
        maxLength={200}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !value) return;
          event.preventDefault();
          onChange('');
        }}
      />
      {value ? (
        <button type="button" className="icon-btn" aria-label={t('dashboards.table.clearSearch')} title={t('dashboards.table.clearSearch')} onClick={() => onChange('')}>
          <Icon name="x" size={12} />
        </button>
      ) : null}
    </span>
  );
}

export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const t = useTranslator();
  const [typed, setTyped] = useState<string | null>(null);
  if (pages < 2) return null;
  const go = () => {
    const wanted = Number(typed);
    if (typed?.trim() && Number.isInteger(wanted)) onPage(Math.max(1, Math.min(pages, wanted)) - 1);
    setTyped(null);
  };
  return (
    <span className="table-pager" role="group" aria-label={t('dashboards.table.pages')}>
      <button type="button" className="icon-btn" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label={t('dashboards.table.previous')} title={t('dashboards.table.previous')}>
        <Icon name="chevron" size={13} style={{ transform: 'rotate(180deg)' }} />
      </button>
      <input
        className="num"
        inputMode="numeric"
        value={typed ?? String(page + 1)}
        aria-label={t('dashboards.table.page', { pages })}
        style={{ width: `${Math.max(2, String(pages).length) + 1.5}ch` }}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setTyped(event.target.value.replace(/\D/g, ''))}
        onBlur={go}
        onKeyDown={(event) => {
          if (event.key === 'Enter') go();
        }}
      />
      <span className="num">/ {pages}</span>
      <button type="button" className="icon-btn" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} aria-label={t('dashboards.table.next')} title={t('dashboards.table.next')}>
        <Icon name="chevron" size={13} />
      </button>
    </span>
  );
}

const UNIT_KEY = { bytes: 'dashboards.query.unit.bytes', ms: 'dashboards.query.unit.ms', seconds: 'dashboards.query.unit.seconds', percent: 'dashboards.query.unit.percent' } as const;

function unitName(t: ReturnType<typeof useTranslator>, unit: ColumnUnit | undefined): string | null {
  if (unit === 'us') return 'µs';
  return unit && unit in UNIT_KEY ? t(UNIT_KEY[unit as keyof typeof UNIT_KEY]) : null;
}

/** Words and formats the filters are written with; the value of a bound depends on what its column holds. */
export function useFilterWords(): (column: ExplorerColumn, kind: FilterKind) => FilterWords {
  const t = useTranslator();
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone });
    const day = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
    return (column: ExplorerColumn, kind: FilterKind) => ({
      yes: t('common.yes'),
      no: t('common.no'),
      empty: t('dashboards.table.empty'),
      some: (count: number) => t('dashboards.table.chosen', { count }),
      value: (value: number) => (kind === 'time' ? time.format(value) : kind === 'day' ? day.format(value) : formatQueryValue(value, column.unit, locale)),
    });
  }, [t, locale, timeZone]);
}

function numberOrNull(text: string): number | null {
  if (!text.trim()) return null;
  const value = Number(text.trim().replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function NumberBound({ label, value, example, onChange }: { label: string; value: number | null; example?: string; onChange: (value: number | null) => void }) {
  return (
    <label className="filter-bound">
      <span className="xs faint">{label}</span>
      <input className="input input-sm" inputMode="decimal" defaultValue={value ?? ''} placeholder={example} onChange={(event) => onChange(numberOrNull(event.target.value))} />
    </label>
  );
}

function TimeBound({ label, value, end, onChange }: { label: string; value: number | null; end: boolean; onChange: (value: number | null) => void }) {
  const timeZone = useTimeZone();
  return (
    <label className="filter-bound">
      <span className="xs faint">{label}</span>
      <input
        className="input input-sm"
        type="datetime-local"
        value={value === null ? '' : dateInput(value, timeZone)}
        onChange={(event) => {
          const wall = parseDateInput(event.target.value);
          onChange(wall ? zonedEpoch(wall, timeZone) + (end ? 59_999 : 0) : null);
        }}
      />
    </label>
  );
}

function DayBound({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <label className="filter-bound">
      <span className="xs faint">{label}</span>
      <input className="input input-sm" type="date" value={value === null ? '' : zonedDayKey(value, 'UTC')} onChange={(event) => onChange(wholeDay(event.target.value))} />
    </label>
  );
}

export function FilterField({ column, kind, label, filter, rows, onChange }: { column: ExplorerColumn; kind: FilterKind; label: string; filter: TableFilter; rows: QueryTable['rows']; onChange: (filter: TableFilter) => void }) {
  const t = useTranslator();
  const words = useFilterWords()(column, kind);
  const { choices, range } = useMemo(() => ({ choices: kind === 'choice' ? filterChoices(rows, column.key, kind) : [], range: kind === 'number' ? numberRange(rows, column.key) : null }), [rows, column.key, kind]);
  const set = (patch: Partial<TableFilter>) => onChange({ ...filter, ...patch });
  if (kind === 'bool') {
    return (
      <Segmented<string>
        value={filter.values[0] ?? 'any'}
        options={[
          { value: 'any', label: t('dashboards.table.any') },
          { value: 'true', label: t('common.yes') },
          { value: 'false', label: t('common.no') },
        ]}
        onChange={(value) => set({ values: value === 'any' ? [] : [value] })}
      />
    );
  }
  if (kind === 'choice') {
    const known = new Set(choices.map((choice) => choice.value));
    const all = [...choices, ...filter.values.filter((value) => !known.has(value)).map((value) => ({ value, count: 0 }))];
    return (
      <div className="filter-choices" role="group" aria-label={label}>
        {all.map(({ value, count }) => {
          const on = filter.values.includes(value);
          return (
            <label key={value} className="check filter-choice">
              <input type="checkbox" checked={on} onChange={() => set({ values: on ? filter.values.filter((item) => item !== value) : [...filter.values, value] })} />
              <span className="grow trunc" title={value}>
                {choiceText(value, kind, words)}
              </span>
              <span className="xs faint num">{count}</span>
            </label>
          );
        })}
      </div>
    );
  }
  if (kind === 'text') return <input className="input input-sm" defaultValue={filter.text} maxLength={200} placeholder={t('dashboards.table.contains')} aria-label={label} onChange={(event) => set({ text: event.target.value })} />;
  return (
    <div className="filter-bounds" role="group" aria-label={label}>
      {kind === 'time' ? (
        <>
          <TimeBound label={t('dashboards.table.from')} value={filter.min} end={false} onChange={(min) => set({ min })} />
          <TimeBound label={t('dashboards.table.to')} value={filter.max} end onChange={(max) => set({ max })} />
        </>
      ) : kind === 'day' ? (
        <>
          <DayBound label={t('dashboards.table.from')} value={filter.min} onChange={(min) => set({ min })} />
          <DayBound label={t('dashboards.table.to')} value={filter.max} onChange={(max) => set({ max })} />
        </>
      ) : (
        <>
          <NumberBound label={t('dashboards.table.min')} value={filter.min} example={range ? String(range.min) : undefined} onChange={(min) => set({ min })} />
          <NumberBound label={t('dashboards.table.max')} value={filter.max} example={range ? String(range.max) : undefined} onChange={(max) => set({ max })} />
        </>
      )}
    </div>
  );
}

export interface FilterSpec {
  column: ExplorerColumn;
  kind: FilterKind;
  label: string;
}

function useFilterKinds(table: QueryTable, keys: readonly string[]): FilterKinds {
  const wanted = JSON.stringify(keys);
  return useMemo(() => filterKinds(table, JSON.parse(wanted) as string[]), [table, wanted]);
}

function specsOf(t: ReturnType<typeof useTranslator>, table: QueryTable, kinds: FilterKinds, keys: readonly string[], labelFor: (key: string) => string): FilterSpec[] {
  return keys.flatMap((key) => {
    const column = table.columns.find((item) => item.key === key);
    const kind = kinds.get(key);
    if (!column || !kind) return [];
    const unit = unitName(t, column.unit);
    return [{ column, kind, label: unit ? `${labelFor(key)} (${unit})` : labelFor(key) }];
  });
}

export function useFilterSpecs(table: QueryTable, keys: readonly string[], labelFor: (key: string) => string): FilterSpec[] {
  const t = useTranslator();
  const kinds = useFilterKinds(table, keys);
  return specsOf(t, table, kinds, keys, labelFor);
}

function FilterPopover({ specs, table, filters, onChange, onClear }: { specs: FilterSpec[]; table: QueryTable; filters: TableFilter[]; onChange: (filter: TableFilter) => void; onClear: () => void }) {
  const t = useTranslator();
  const [round, setRound] = useState(0);
  const active = filters.filter(filterOn).length;
  return (
    <Popover
      label={active ? t('dashboards.table.filtersOn', { count: active }) : t('dashboards.table.filters')}
      className="filter-pop"
      buttonClassName={active ? 'btn btn-sm table-filter is-on' : 'btn btn-sm table-filter'}
      trigger={
        <>
          <Icon name="filter" size={13} />
          <span className="table-filter-word">{t('dashboards.table.filters')}</span>
          {active ? <b className="num">{active}</b> : null}
        </>
      }
    >
      {(close) => (
        <>
          <div className="filter-fields">
            {specs.map((spec) => (
              <div key={`${spec.column.key}:${round}`} className="field">
                <span className="filter-name trunc" title={spec.column.key}>
                  {spec.label}
                </span>
                <FilterField
                  column={spec.column}
                  kind={spec.kind}
                  label={spec.label}
                  filter={filters.find((item) => item.key === spec.column.key) ?? emptyFilter(spec.column.key)}
                  rows={table.rows}
                  onChange={onChange}
                />
              </div>
            ))}
          </div>
          <div className="filter-foot">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={!active}
              onClick={() => {
                onClear();
                setRound(round + 1);
              }}
            >
              {t('dashboards.table.clear')}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={close}>
              {t('dashboards.table.done')}
            </button>
          </div>
        </>
      )}
    </Popover>
  );
}

function FilterChips({ specs, filters, onRemove }: { specs: FilterSpec[]; filters: TableFilter[]; onRemove: (key: string) => void }) {
  const t = useTranslator();
  const words = useFilterWords();
  const active = filters.filter(filterOn);
  if (!active.length) return null;
  return (
    <div className="table-chips">
      {active.map((filter) => {
        const spec = specs.find((item) => item.column.key === filter.key);
        if (!spec) return null;
        const text = filterText(filter, spec.kind, words(spec.column, spec.kind));
        return (
          <span key={filter.key} className="key-chip" title={`${spec.label}: ${text}`}>
            <span className="trunc">
              <span className="faint">{spec.label}:</span> {text}
            </span>
            <button type="button" className="icon-btn" aria-label={t('dashboards.table.removeFilter', { column: spec.label })} title={t('dashboards.table.removeFilter', { column: spec.label })} onClick={() => onRemove(filter.key)}>
              <Icon name="x" size={12} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

export interface TableTooling {
  bar: ReactNode;
  rows: readonly Row[];
  view: TablePage<Row>;
  order: TableOrder | null;
  narrowed: boolean;
  sort: (key: string) => void;
  turn: (page: number) => void;
  reset: () => void;
}

/** What a reader does to a table on the board: search, filter, order and turn pages. Nothing of it is stored. */
export function useTableTools(table: QueryTable, columns: readonly ArrangedColumn[], tools: TableTools, labelFor: (key: string) => string): TableTooling {
  const t = useTranslator();
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<TableFilter[]>(tools.filters);
  const [order, setOrder] = useState<TableOrder | null>(tools.order);
  const [page, setPage] = useState(0);
  const asked = useDeferredValue(search);
  const searching = tools.search && asked.trim() !== '';
  const keys = tools.filters.map((filter) => filter.key);
  const kinds = useFilterKinds(table, keys);
  const specs = specsOf(t, table, kinds, keys, labelFor);
  const texts = useMemo(() => (searching ? searchTexts(table.rows, columns, locale, timeZone) : null), [searching, table, columns, locale, timeZone]);
  const kept = useMemo(() => {
    const words = wordsOf(asked);
    return filterRows(texts ? table.rows.filter((_, index) => hasWords(texts[index], words)) : table.rows, filters, kinds);
  }, [asked, texts, table, filters, kinds]);
  const rows = useMemo(() => sortRows(kept, order, table, locale), [kept, order, table, locale]);
  const view = pageOf(rows, page, tools.pageSize ?? PLAIN_TABLE_ROWS);
  const narrowed = kept.length !== table.rows.length || searching || filters.some(filterOn);
  const change = (next: TableFilter) => {
    setFilters((old) => (old.some((item) => item.key === next.key) ? old.map((item) => (item.key === next.key ? next : item)) : [...old, next]));
    setPage(0);
  };
  const clear = () => {
    setFilters((old) => old.map((item) => emptyFilter(item.key)));
    setPage(0);
  };
  const find = (value: string) => {
    setSearch(value);
    setPage(0);
  };
  const bar =
    tools.search || specs.length ? (
      <div className="table-bar">
        <div className="table-bar-line">
          {tools.search ? <SearchBox value={search} label={t('dashboards.table.search')} onChange={find} /> : null}
          {specs.length ? <FilterPopover specs={specs} table={table} filters={filters} onChange={change} onClear={clear} /> : null}
          <span className="table-count num" role="status">
            {narrowed ? t('dashboards.table.found', { shown: kept.length, total: table.rows.length }) : ''}
          </span>
          {table.truncated ? <HelpTip label={t('dashboards.query.truncated')}>{t('dashboards.table.cut', { count: table.rows.length })}</HelpTip> : null}
        </div>
        <FilterChips specs={specs} filters={filters} onRemove={(key) => change(emptyFilter(key))} />
      </div>
    ) : null;
  return {
    bar,
    rows,
    view,
    order,
    narrowed,
    sort: (key) => {
      setOrder((old) => nextOrder(old, key));
      setPage(0);
    },
    turn: setPage,
    reset: () => {
      find('');
      clear();
    },
  };
}

export interface ListTooling<T> {
  bar: ReactNode;
  pager: ReactNode;
  rows: readonly T[];
  searching: boolean;
  total: number;
}

export function useListTools<T>(items: readonly T[], textOf: (item: T) => string, options: { search: boolean; paging: boolean; size: number }): ListTooling<T> {
  const t = useTranslator();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const words = options.search ? wordsOf(search) : [];
  const searching = words.length > 0;
  const found = searching ? items.filter((item) => hasWords(fold(textOf(item)), words)) : items;
  const view = pageOf(found, page, options.size);
  return {
    bar: options.search ? (
      <div className="table-bar">
        <div className="table-bar-line">
          <SearchBox
            value={search}
            label={t('dashboards.table.searchList')}
            onChange={(value) => {
              setSearch(value);
              setPage(0);
            }}
          />
          <span className="table-count num" role="status">
            {searching ? t('dashboards.table.found', { shown: found.length, total: items.length }) : ''}
          </span>
        </div>
      </div>
    ) : null,
    pager: options.paging ? <Pager page={view.page} pages={view.pages} onPage={setPage} /> : null,
    rows: options.paging ? view.rows : searching ? found : found.slice(0, options.size),
    searching,
    total: found.length,
  };
}
