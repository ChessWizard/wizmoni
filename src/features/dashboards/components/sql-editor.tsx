'use client';

import { useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import useSWR from 'swr';
import type { Completion, CompletionKind, CompletionResult, QuerySchema, SchemaTable, SqlDialect, TableSnippet } from '@/core/sql/complete';
import { completeSql, quoteIdent, tableRef, tableSnippet, timeColumn } from '@/core/sql/complete';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { InlineMarkdown } from '@/shared/ui/markdown';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { querySchemaAction } from '@/features/dashboards/actions';

const KIND_ICON: Record<CompletionKind, IconName> = { table: 'grid', column: 'columns', schema: 'database', keyword: 'code', function: 'zap', variable: 'clock' };
const MIRROR = ['boxSizing', 'width', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontSize', 'lineHeight', 'fontFamily', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent'] as const;
const MAX_TABLES = 150;
const MENU_WIDTH = 300;

interface Point {
  left: number;
  top: number;
}

interface Menu {
  result: CompletionResult;
  active: number;
  point: Point;
}

function caretPoint(area: HTMLTextAreaElement, position: number): Point {
  const style = getComputedStyle(area);
  const mirror = document.createElement('div');
  for (const name of MIRROR) mirror.style[name] = style[name];
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.textContent = area.value.slice(0, position);
  const marker = document.createElement('span');
  marker.textContent = area.value.slice(position, position + 1) || '.';
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5 || 18;
  const point = { left: marker.offsetLeft - area.scrollLeft, top: marker.offsetTop - area.scrollTop + line };
  mirror.remove();
  return { left: Math.max(4, Math.min(point.left, area.clientWidth - MENU_WIDTH)), top: Math.max(line, Math.min(point.top, area.clientHeight + 4)) };
}

function useSchema(projectId: string, resourceId: string, database: string | null, member: string | null) {
  const key = resourceId ? ['query-schema', projectId, resourceId, database ?? '', member ?? ''] : null;
  return useSWR<QuerySchema | { error: string }>(key, () => querySchemaAction(projectId, resourceId, { database, member, fresh: false }), {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    dedupingInterval: 300_000,
    keepPreviousData: true,
  });
}

function isSchema(value: QuerySchema | { error: string } | undefined): value is QuerySchema {
  return Boolean(value && 'tables' in value);
}

function SchemaTableRow({ table, schema, open, columns, onToggle, onInsert, onSnippet }: { table: SchemaTable; schema: QuerySchema; open: boolean; columns: SchemaTable['columns']; onToggle: () => void; onInsert: (text: string) => void; onSnippet: (kind: TableSnippet) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const time = timeColumn(table);
  return (
    <li className={cn('schema-table', open && 'is-open')}>
      <div className="schema-table-head">
        <button type="button" className="schema-table-name" onClick={onToggle} aria-expanded={open} title={`${table.schema}.${table.name}`}>
          <Icon name="chevron" size={12} className="schema-caret" />
          <Icon name={table.kind === 'view' ? 'eye' : 'grid'} size={13} />
          <span className="trunc mono">{table.name}</span>
          {table.rows !== null && table.rows > 0 ? <span className="faint xs schema-rows">~{format.compact(table.rows)}</span> : null}
        </button>
        <span className="schema-table-actions">
          <button type="button" className="chip-btn" onClick={() => onInsert(tableRef(table, schema.dialect, schema.home))} title={t('dashboards.schema.insertTable')}>
            <Icon name="plus" size={11} />
            {t('dashboards.schema.insert')}
          </button>
          <button type="button" className="chip-btn" onClick={() => onSnippet('rows')} title={t('dashboards.schema.rowsHint')}>
            {t('dashboards.schema.rows')}
          </button>
          <button type="button" className="chip-btn" onClick={() => onSnippet('count')}>
            {t('dashboards.schema.count')}
          </button>
          {time ? (
            <button type="button" className="chip-btn" onClick={() => onSnippet('series')} title={t('dashboards.schema.seriesHint', { column: time.name })}>
              {t('dashboards.schema.series')}
            </button>
          ) : null}
        </span>
      </div>
      {open ? (
        <ul className="schema-columns">
          {columns.map((column) => (
            <li key={column.name}>
              <button type="button" onClick={() => onInsert(quoteIdent(column.name, schema.dialect))} title={t('dashboards.schema.insertColumn', { column: column.name })}>
                <span className="mono trunc">{column.name}</span>
                <span className="faint xs mono trunc">{column.type}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SchemaBrowser({
  schema,
  error,
  loading,
  database,
  onDatabase,
  onRefresh,
  onInsert,
  onSnippet,
}: {
  schema: QuerySchema | null;
  error: string | null;
  loading: boolean;
  database: string | null;
  onDatabase: ((database: string) => void) | null;
  onRefresh: () => void;
  onInsert: (text: string) => void;
  onSnippet: (table: SchemaTable, kind: TableSnippet) => void;
}) {
  const t = useTranslator();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const needle = search.trim().toLowerCase();
  const tables = schema?.tables ?? [];
  const visible = tables
    .filter((table) => !filter || table.schema === filter)
    .map((table) => {
      const nameHit = !needle || table.name.toLowerCase().includes(needle) || `${table.schema}.${table.name}`.toLowerCase().includes(needle);
      const columnHits = needle ? table.columns.filter((column) => column.name.toLowerCase().includes(needle)) : [];
      return { table, nameHit, columnHits };
    })
    .filter((item) => item.nameHit || item.columnHits.length);
  const schemas = [...new Set(visible.map((item) => item.table.schema))];
  const grouped = schemas.length > 1;
  const shown = visible.slice(0, MAX_TABLES);
  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const postgres = schema?.dialect === 'postgres' || (!schema && onDatabase !== null);
  const choices = schema?.databases ?? [];
  const selected = postgres ? (database ?? schema?.database ?? '') : filter;
  return (
    <div className="schema-browser">
      <div className="schema-bar">
        {postgres && onDatabase ? (
          choices.length ? (
            <SelectBox className="select select-sm" value={selected} onChange={(event) => onDatabase(event.target.value)} aria-label={t('dashboards.schema.database')}>
              {choices.includes(selected) || !selected ? null : <option value={selected}>{selected}</option>}
              {choices.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </SelectBox>
          ) : (
            <input className="input input-sm mono" value={database ?? ''} placeholder={schema?.database ?? t('dashboards.schema.database')} onChange={(event) => onDatabase(event.target.value)} aria-label={t('dashboards.schema.database')} />
          )
        ) : schema && schema.databases.length > 1 ? (
          <SelectBox className="select select-sm" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={t('dashboards.schema.database')}>
            <option value="">{t('dashboards.schema.allDatabases')}</option>
            {schema.databases.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </SelectBox>
        ) : null}
        <input className="input input-sm grow" type="search" value={search} placeholder={t('dashboards.schema.search')} onChange={(event) => setSearch(event.target.value)} aria-label={t('dashboards.schema.search')} />
        <button type="button" className={cn('icon-btn', loading && 'is-busy')} onClick={onRefresh} disabled={loading} aria-label={t('dashboards.schema.refresh')} title={t('dashboards.schema.refresh')}>
          <Icon name="refresh" size={13} className={loading ? 'spin' : undefined} />
        </button>
      </div>
      {error ? <span className="xs error-text">{error}</span> : null}
      {!schema && !error ? <InlineSkeleton lines={2} /> : null}
      {schema ? (
        <>
          <span className="xs faint">
            {t('dashboards.schema.summary', { tables: tables.length, databases: schema.databases.length })}
            {schema.truncated ? ` · ${t('dashboards.schema.truncated')}` : ''}
          </span>
          {shown.length ? (
            <ul className="schema-list">
              {shown.map(({ table, nameHit, columnHits }, index) => {
                const key = `${table.schema}.${table.name}`;
                const header = grouped && (index === 0 || shown[index - 1].table.schema !== table.schema);
                const forced = Boolean(needle) && !nameHit && columnHits.length > 0;
                return (
                  <li key={key} className="schema-entry">
                    {header ? <div className="schema-group mono">{table.schema}</div> : null}
                    <ul className="schema-tables">
                      <SchemaTableRow
                        table={table}
                        schema={schema}
                        open={open.has(key) || forced}
                        columns={forced ? columnHits : table.columns}
                        onToggle={() => toggle(key)}
                        onInsert={onInsert}
                        onSnippet={(kind) => onSnippet(table, kind)}
                      />
                    </ul>
                  </li>
                );
              })}
            </ul>
          ) : (
            <span className="xs faint">{tables.length ? t('dashboards.schema.noMatch') : t('dashboards.schema.empty')}</span>
          )}
          {visible.length > shown.length ? <span className="xs faint">{t('dashboards.schema.more', { count: visible.length - shown.length })}</span> : null}
        </>
      ) : null}
    </div>
  );
}

export function SqlEditor({
  id,
  projectId,
  resourceId,
  member,
  dialect,
  value,
  database,
  onChange,
  onDatabase,
  onRun,
}: {
  id: string;
  projectId: string;
  resourceId: string;
  member: string | null;
  dialect: SqlDialect;
  value: string;
  database: string | null;
  onChange: (value: string) => void;
  onDatabase: ((database: string) => void) | null;
  onRun: (value: string) => void;
}) {
  const t = useTranslator();
  const menuId = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [browser, setBrowser] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const { data, isLoading, mutate } = useSchema(projectId, resourceId, database, member);
  const schema = isSchema(data) ? data : null;
  const schemaError = data && !isSchema(data) ? data.error : null;
  const errorText = useMemo(() => (schemaError ? (/^[a-z]+(\.[a-zA-Z]+)+$/.test(schemaError) ? t(schemaError as MessageKey) : schemaError) : null), [schemaError, t]);

  const place = (text: string, caret: number) => {
    requestAnimationFrame(() => {
      const element = area.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(caret, caret);
    });
    onChange(text);
  };

  const suggest = (text: string, caret: number, explicit: boolean) => {
    const element = area.current;
    const result = completeSql(text, caret, schema, dialect, explicit);
    if (!result || !element) {
      setMenu(null);
      return;
    }
    setMenu({ result, active: 0, point: caretPoint(element, caret) });
  };

  const accept = (item: Completion) => {
    if (!menu) return;
    const { from, to } = menu.result;
    const next = `${value.slice(0, from)}${item.insert}${value.slice(to)}`;
    setMenu(null);
    place(next, from + item.insert.length);
  };

  const insert = (text: string) => {
    const element = area.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const piece = before && !/[\s(,.]$/.test(before) ? ` ${text}` : text;
    setMenu(null);
    place(`${before}${piece}${value.slice(end)}`, start + piece.length);
  };

  const snippet = (table: SchemaTable, kind: TableSnippet) => {
    if (!schema) return;
    const text = tableSnippet(table, schema, kind);
    if (!text) return;
    setMenu(null);
    onChange(text);
    onRun(text);
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const next = await querySchemaAction(projectId, resourceId, { database, member, fresh: true });
      await mutate(next, { revalidate: false });
    } finally {
      setRefreshing(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      setMenu(null);
      onRun(event.currentTarget.value);
      return;
    }
    if (event.ctrlKey && (event.key === ' ' || event.code === 'Space')) {
      event.preventDefault();
      suggest(event.currentTarget.value, event.currentTarget.selectionStart, true);
      return;
    }
    if (!menu) return;
    const count = menu.result.items.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setMenu({ ...menu, active: (menu.active + step + count) % count });
      return;
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      accept(menu.result.items[menu.active]);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'Home' || event.key === 'End' || event.key === 'PageUp' || event.key === 'PageDown') setMenu(null);
  };

  const active = menu ? menu.result.items[menu.active] : null;
  return (
    <div className="sql-editor">
      <div className="sql-input">
        <textarea
          ref={area}
          id={id}
          className="textarea mono query-sql"
          rows={8}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          value={value}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={Boolean(menu)}
          aria-controls={menu ? menuId : undefined}
          aria-activedescendant={menu && active ? `${menuId}-${menu.active}` : undefined}
          onChange={(event) => {
            onChange(event.target.value);
            suggest(event.target.value, event.target.selectionStart, false);
          }}
          onKeyDown={onKeyDown}
          onClick={() => setMenu(null)}
          onBlur={() => setMenu(null)}
          onScroll={() => setMenu(null)}
        />
        {menu ? (
          <ul id={menuId} className="sql-complete" role="listbox" style={{ left: menu.point.left, top: menu.point.top }} onMouseDown={(event) => event.preventDefault()}>
            {menu.result.items.map((item, index) => (
              <li
                key={`${item.kind}:${item.insert}:${index}`}
                id={`${menuId}-${index}`}
                role="option"
                aria-selected={index === menu.active}
                className={cn('sql-option', index === menu.active && 'is-active')}
                onMouseEnter={() => setMenu({ ...menu, active: index })}
                onClick={() => accept(item)}
              >
                <Icon name={KIND_ICON[item.kind]} size={12} />
                <span className="mono trunc">{item.label}</span>
                <span className="faint xs trunc sql-option-detail">{item.detail || t(`dashboards.schema.kind.${item.kind}` as MessageKey)}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="sql-tools">
        <span className="hint grow">
          <InlineMarkdown text={t('dashboards.query.variables')} />
        </span>
        <span className="hint sql-keys">{t('dashboards.schema.keys')}</span>
        <button type="button" className={cn('btn btn-sm', browser && 'is-on')} aria-expanded={browser} onClick={() => setBrowser(!browser)}>
          <Icon name="database" size={13} />
          {t('dashboards.schema.toggle')}
        </button>
      </div>
      {browser ? (
        <SchemaBrowser schema={schema} error={errorText} loading={isLoading || refreshing} database={database} onDatabase={onDatabase} onRefresh={() => void refresh()} onInsert={insert} onSnippet={snippet} />
      ) : null}
    </div>
  );
}
