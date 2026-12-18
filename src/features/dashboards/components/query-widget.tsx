'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import useSWR from 'swr';
import type { BoardPeriod, QueryDefinition, WidgetOf } from '@/core/dashboards/model';
import { isDashboardWindow } from '@/core/dashboards/model';
import { statTone } from '@/core/dashboards/model';
import type { ArrangedColumn, QueryMapping, QueryTable } from '@/core/dashboards/query';
import { OTHER, REFRESH_SECONDS, aggregateOf, formatQueryValue, arrangeColumns, barData, columnLabel, columnSettingsFor, lineSeries, numericKeys, pieData, prettyValue, resolveMapping, timeKeys, timeOf, unitOf, visibleColumns } from '@/core/dashboards/query';
import type { ColumnUnit } from '@/core/explorer/catalog';
import type { QueryRun } from '@/services/dashboards/query';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { FetchError, fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AreaChart, SERIES_COLORS, Sparkline, StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { ChartSkeleton } from '@/shared/ui/skeleton';
import { useCell } from '@/features/explorer/components/cell';
import type { WidgetProject } from './widget-content';
import { sharedWidgetUrl, useWidgetSource } from './widget-source';

import { PRIMARY_ALIAS } from '@/core/dashboards/combine';

const TABLE_ROWS = 200;

type QueryShape = Pick<WidgetOf<'query'>, 'resourceId' | 'query' | 'params' | 'member' | 'refresh'> & Partial<Pick<WidgetOf<'query'>, 'alias' | 'sources' | 'combine' | 'computed'>>;

export function definitionOf(widget: QueryShape): QueryDefinition {
  return {
    resourceId: widget.resourceId,
    query: widget.query,
    params: widget.params,
    member: widget.member,
    refresh: widget.refresh,
    alias: widget.alias ?? PRIMARY_ALIAS,
    sources: (widget.sources ?? []).filter((source) => source.resourceId && source.query),
    combine: widget.combine ?? 'join',
    computed: (widget.computed ?? []).filter((item) => item.key && item.expr),
  };
}

function periodText(range: BoardPeriod): string {
  return JSON.stringify(isDashboardWindow(range) ? { from: range.from, to: range.to } : { range });
}

async function postQuery(projectId: string, definition: QueryDefinition, period: string, fresh: boolean): Promise<QueryRun> {
  const response = await fetch(withBasePath(`/api/projects/${projectId}/query`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ definition, ...(JSON.parse(period) as object), fresh }),
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => null)) as (QueryRun & { error?: unknown; source?: unknown }) | null;
  const reason = typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
  if (!response.ok || !body) throw new FetchError(response.status, typeof body?.source === 'string' ? `${reason}@${body.source}` : reason);
  return body;
}

export function useQueryRun(projectId: string, definition: QueryDefinition | null, range: BoardPeriod) {
  const body = definition?.query ? JSON.stringify(definition) : null;
  const period = periodText(range);
  const { data, error, isValidating, mutate } = useSWR<QueryRun, FetchError, [string, string, string, string] | null>(
    body ? ['dashboard-query', projectId, body, period] : null,
    ([, id, text, span]) => postQuery(id, JSON.parse(text) as QueryDefinition, span, false),
    { refreshInterval: definition ? REFRESH_SECONDS[definition.refresh] * 1000 : 0, keepPreviousData: true, revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (!body) return;
    setBusy(true);
    setFailed(null);
    try {
      await mutate(postQuery(projectId, JSON.parse(body) as QueryDefinition, period, true), { revalidate: false });
    } catch (problem) {
      setFailed(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }, [body, mutate, projectId, period]);
  return { data, error: failed ?? error?.message ?? null, loading: isValidating || busy, refresh };
}

export function useQueryError() {
  const t = useTranslator();
  return useCallback(
    (message: string) => {
      const sourced = /^(.+)@([a-z][a-z0-9_]{0,15})$/.exec(message);
      const text = sourced ? sourced[1] : message;
      const translated = /^(explorer|dashboards)\.[A-Za-z.]+$/.test(text) && hasKey(text) ? t(text as MessageKey) : text;
      return sourced ? t('dashboards.combine.sourceError', { source: sourced[2], error: translated }) : translated;
    },
    [t],
  );
}

export function useValueFormat() {
  const locale = useNumberLocale();
  return useCallback((value: number | null, unit: ColumnUnit | undefined, compact = false): string => formatQueryValue(value, unit, locale, compact), [locale]);
}

function useLabel() {
  const t = useTranslator();
  const locale = useLocale();
  const timeZone = useTimeZone();
  return useCallback(
    (label: string) => {
      if (label === OTHER) return t('dashboards.query.other');
      const at = /^\d{4}-\d{2}-\d{2}/.test(label) ? timeOf(label) : null;
      if (at === null) return label;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(label) || /[ T]00:00(:00)?(\.0+)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(label);
      return new Date(at).toLocaleString(locale, day ? { day: '2-digit', month: 'short', timeZone } : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
    },
    [locale, t, timeZone],
  );
}

function useHeight(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => setHeight(Math.round(entries[0].contentRect.height)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, height];
}

function Quiet({ children, detail, icon = 'info' }: { children: ReactNode; detail?: string; icon?: 'info' | 'alert' }) {
  return (
    <div className="widget-quiet">
      <Icon name={icon} size={16} />
      <span>{children}</span>
      {detail ? (
        <code className="query-error" title={detail}>
          {detail}
        </code>
      ) : null}
    </div>
  );
}

function RowDetail({ table, columns, index, focus, onIndex, onClose }: { table: QueryTable; columns: ArrangedColumn[]; index: number; focus: string | null; onIndex: (index: number) => void; onClose: () => void }) {
  const t = useTranslator();
  const cell = useCell();
  const total = Math.min(table.rows.length, TABLE_ROWS);
  const row = table.rows[index] ?? {};
  useEffect(() => {
    if (!focus) return;
    document.querySelector(`[data-row-field="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focus, index]);
  return (
    <Modal
      open
      size="lg"
      className="query-row-modal"
      title={t('dashboards.query.row.title', { n: index + 1, total })}
      onClose={onClose}
      footer={
        <div className="query-row-nav">
          <button type="button" className="btn" disabled={index === 0} onClick={() => onIndex(index - 1)}>
            <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
            {t('dashboards.query.row.previous')}
          </button>
          <CopyButton text={JSON.stringify(row, null, 2)} label={t('dashboards.query.row.copyAll')} />
          <button type="button" className="btn" disabled={index >= total - 1} onClick={() => onIndex(index + 1)}>
            {t('dashboards.query.row.next')}
            <Icon name="chevron" size={14} />
          </button>
        </div>
      }
    >
      <dl className="query-row">
        {columns.map((column) => {
          const raw = row[column.key];
          const empty = raw === null || raw === undefined;
          const pretty = prettyValue(raw);
          const shown = cell(raw, column.unit);
          const extra = !empty && !pretty.json && shown.text !== pretty.text ? pretty.text : null;
          return (
            <div key={column.key} data-row-field={column.key} className={cn('query-row-field', focus === column.key && 'is-focus', column.hidden && 'is-hidden')}>
              <dt>
                <span className="query-row-name">{column.label}</span>
                {column.label !== column.key ? <code className="query-row-key">{column.key}</code> : null}
                {column.hidden ? <span className="chip">{t('dashboards.query.row.hidden')}</span> : null}
              </dt>
              <dd>
                {empty ? (
                  <span className="faint mono">NULL</span>
                ) : pretty.json ? (
                  <pre className="query-row-value mono">{pretty.text}</pre>
                ) : (
                  <div className={cn('query-row-value', shown.mono && 'mono')}>
                    {shown.text}
                    {extra ? <span className="query-row-raw mono">{extra}</span> : null}
                  </div>
                )}
                {empty ? null : <CopyButton text={pretty.text} label="" />}
              </dd>
            </div>
          );
        })}
      </dl>
    </Modal>
  );
}

function TableView({ widget, table, mapping, wrap }: { widget: WidgetOf<'query'>; table: QueryTable; mapping: QueryMapping; wrap: boolean }) {
  const t = useTranslator();
  const cell = useCell();
  const [open, setOpen] = useState<{ index: number; focus: string | null } | null>(null);
  if (!table.rows.length) return <Quiet>{t('dashboards.query.noRows')}</Quiet>;
  const numeric = new Set(numericKeys(table));
  const shown = visibleColumns(table, widget.columns, mapping.y);
  const all = arrangeColumns(table, columnSettingsFor(table, widget.columns, mapping.y));
  return (
    <div className="query-table-wrap">
      <table className={cn('query-table', wrap && 'is-wrap')}>
        <thead>
          <tr>
            {shown.map((column) => (
              <th key={column.key} scope="col" className={cn(numeric.has(column.key) && 'num')} title={column.label === column.key ? column.key : `${column.label} · ${column.key}`}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.slice(0, TABLE_ROWS).map((row, index) => (
            <tr
              key={index}
              tabIndex={0}
              aria-label={t('dashboards.query.row.open', { n: index + 1 })}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                setOpen({ index, focus: null });
              }}
            >
              {shown.map((column) => {
                const { text, mono } = cell(row[column.key], column.unit);
                return (
                  <td key={column.key} className={cn(mono && 'mono', numeric.has(column.key) && 'num')} title={wrap ? undefined : text} onClick={() => setOpen({ index, focus: column.key })}>
                    {text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {table.rows.length > TABLE_ROWS ? <div className="query-table-more">{t('dashboards.query.moreRows', { shown: TABLE_ROWS, total: table.rows.length })}</div> : null}
      {open ? <RowDetail table={table} columns={all} index={open.index} focus={open.focus} onIndex={(index) => setOpen({ index, focus: null })} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function NumberView({ widget, table, mapping }: { widget: WidgetOf<'query'>; table: QueryTable; mapping: QueryMapping }) {
  const t = useTranslator();
  const value = useValueFormat();
  const key = mapping.y[0];
  const counting = widget.aggregate === 'count';
  const result = aggregateOf(table, key, widget.aggregate);
  if (result === null) return <Quiet>{t('dashboards.query.noValue')}</Quiet>;
  const tone = statTone(result, widget.warn, widget.crit, widget.direction);
  const time = timeKeys(table)[0];
  const spark = !counting && time && key ? (lineSeries(table, { x: time, y: [key], split: null })[0]?.points ?? []) : [];
  return (
    <div className={cn('stat-widget', tone && `tone-${tone}`)}>
      <div className="stat-value num">{value(result, counting ? 'number' : unitOf(table, key, widget.unit))}</div>
      <div className="xs faint trunc">
        {t(`dashboards.query.aggregate.${widget.aggregate}` as MessageKey)}
        {!counting && key ? ` · ${columnLabel(key, widget.columns)}` : ''}
      </div>
      {spark.length > 1 ? (
        <div className="stat-spark">
          <Sparkline values={spark.map((point) => point.value)} fill color={tone === 'crit' ? 'var(--crit)' : tone === 'warn' ? 'var(--warn)' : 'var(--chart-1)'} />
        </div>
      ) : null}
    </div>
  );
}

function LineView({ widget, table, mapping }: { widget: WidgetOf<'query'>; table: QueryTable; mapping: QueryMapping }) {
  const t = useTranslator();
  const label = useLabel();
  const value = useValueFormat();
  if (!mapping.x) return <Quiet>{t('dashboards.query.needTime')}</Quiet>;
  const series = lineSeries(table, mapping).map((item, index) => ({ label: mapping.split ? label(item.label) : columnLabel(item.label, widget.columns), color: SERIES_COLORS[index % SERIES_COLORS.length], points: item.points }));
  let from = Infinity;
  let to = -Infinity;
  for (const item of series) {
    for (const point of item.points) {
      from = Math.min(from, point.at);
      to = Math.max(to, point.at);
    }
  }
  const unit = unitOf(table, mapping.y[0], widget.unit);
  return <AreaChart fit series={series} format={(number) => value(number, unit, true)} empty={t('dashboards.query.noPoints')} window={Number.isFinite(from) && to > from ? { from, to } : undefined} />;
}

function BarView({ widget, table, mapping }: { widget: WidgetOf<'query'>; table: QueryTable; mapping: QueryMapping }) {
  const t = useTranslator();
  const label = useLabel();
  const value = useValueFormat();
  const [box, height] = useHeight();
  const { categories, series } = barData(table, mapping);
  const unit = unitOf(table, mapping.y[0], widget.unit);
  return (
    <div ref={box} className="query-fill">
      <StackedBars
        buckets={categories.map((category, index) => ({ key: String(index), label: label(category.label), total: category.total, values: category.values }))}
        series={series.map((name, index) => ({ key: name, label: mapping.split ? label(name) : columnLabel(name, widget.columns), color: SERIES_COLORS[index % SERIES_COLORS.length] }))}
        format={(number) => value(number, unit, true)}
        empty={t('dashboards.query.noBars')}
        height={Math.max(96, (height || 220) - 30)}
      />
    </div>
  );
}

function arc(start: number, end: number, outer: number, inner: number): string {
  const stop = end - start >= Math.PI * 2 ? start + Math.PI * 2 - 0.0001 : end;
  const large = stop - start > Math.PI ? 1 : 0;
  const at = (radius: number, angle: number) => `${(radius * Math.cos(angle)).toFixed(3)} ${(radius * Math.sin(angle)).toFixed(3)}`;
  return `M ${at(outer, start)} A ${outer} ${outer} 0 ${large} 1 ${at(outer, stop)} L ${at(inner, stop)} A ${inner} ${inner} 0 ${large} 0 ${at(inner, start)} Z`;
}

function arcsOf(slices: { label: string; value: number }[], total: number) {
  const out: { label: string; value: number; start: number; end: number; color: string }[] = [];
  let angle = -Math.PI / 2;
  for (const [index, slice] of slices.entries()) {
    const start = angle;
    angle += (slice.value / total) * Math.PI * 2;
    out.push({ ...slice, start, end: angle, color: SERIES_COLORS[index % SERIES_COLORS.length] });
  }
  return out;
}

function PieView({ widget, table, mapping }: { widget: WidgetOf<'query'>; table: QueryTable; mapping: QueryMapping }) {
  const t = useTranslator();
  const label = useLabel();
  const value = useValueFormat();
  const format = useFormat();
  const [hover, setHover] = useState<number | null>(null);
  const slices = pieData(table, mapping);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (!slices.length || total <= 0) return <Quiet>{t('dashboards.query.noSlices')}</Quiet>;
  const unit = unitOf(table, mapping.y[0], widget.unit);
  const arcs = arcsOf(slices, total);
  const active = hover === null ? null : arcs[hover];
  return (
    <div className="query-pie">
      <svg className="query-pie-chart" viewBox="-50 -50 100 100" role="img" aria-label={t('dashboards.query.view.pie')}>
        {arcs.map((item, index) => (
          <path key={index} d={arc(item.start, item.end, 48, 30)} fill={item.color} className={cn(hover !== null && hover !== index && 'is-dim')} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} />
        ))}
        <text className="query-pie-value" x="0" y="2" textAnchor="middle">
          {value(active ? active.value : total, unit, true)}
        </text>
        <text className="query-pie-caption" x="0" y="12" textAnchor="middle">
          {active ? format.percent(active.value / total, 0) : t('dashboards.query.total')}
        </text>
      </svg>
      <ul className="query-pie-legend">
        {arcs.map((item, index) => (
          <li key={index} className={cn(hover === index && 'is-on')} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)}>
            <i style={{ background: item.color }} />
            <span className="trunc grow" title={label(item.label)}>
              {label(item.label)}
            </span>
            <b className="num">{value(item.value, unit, true)}</b>
            <span className="faint num">{format.percent(item.value / total, 0)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function QueryView({ widget, table, wrap }: { widget: WidgetOf<'query'>; table: QueryTable; wrap?: boolean }) {
  const mapping = resolveMapping(table, widget.view, widget);
  switch (widget.view) {
    case 'number':
      return <NumberView widget={widget} table={table} mapping={mapping} />;
    case 'line':
      return <LineView widget={widget} table={table} mapping={mapping} />;
    case 'bar':
      return <BarView widget={widget} table={table} mapping={mapping} />;
    case 'pie':
      return <PieView widget={widget} table={table} mapping={mapping} />;
    default:
      return <TableView widget={widget} table={table} mapping={mapping} wrap={wrap ?? widget.wrap} />;
  }
}

function QueryMeta({ run }: { run: QueryRun }) {
  const t = useTranslator();
  const format = useFormat();
  const errorText = useQueryError();
  const now = useNow();
  const meta = [
    t('dashboards.query.ranMeta', { rows: run.table.rows.length, when: now - run.ranAt < 60_000 ? t('dashboards.query.justNow') : t('dashboards.query.ago', { ago: format.ago(run.ranAt) }), ms: run.ms }),
    run.table.truncated ? t('dashboards.query.truncated') : null,
    run.failures.length ? t('dashboards.query.memberFailures', { count: run.failures.length }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span className="trunc grow" title={run.failures.map((item) => `${item.member}: ${errorText(item.error)}`).join('\n') || meta}>
      {meta}
    </span>
  );
}

function QueryFrame({ widget, run, error, loading, onRefresh }: { widget: WidgetOf<'query'>; run: QueryRun | undefined; error: string | null; loading: boolean; onRefresh: () => void }) {
  const t = useTranslator();
  const errorText = useQueryError();
  const [wrap, setWrap] = useState<boolean | null>(null);
  const wrapped = wrap ?? widget.wrap;
  if (!widget.query) return <Quiet>{t('dashboards.query.pickQuery')}</Quiet>;
  if (!run) return error ? <Quiet icon="alert" detail={errorText(error)}>{t('dashboards.query.failed')}</Quiet> : <ChartSkeleton fit />;
  return (
    <div className="query-widget">
      <div className="query-body">
        <QueryView widget={widget} table={run.table} wrap={wrapped} />
      </div>
      <div className="query-foot">
        {error ? (
          <span className="error-text trunc grow" title={errorText(error)}>
            {errorText(error)}
          </span>
        ) : (
          <QueryMeta run={run} />
        )}
        {widget.view === 'table' && run.table.rows.length ? (
          <button type="button" className={cn('icon-btn', wrapped && 'is-on')} aria-pressed={wrapped} onClick={() => setWrap(!wrapped)} aria-label={t(wrapped ? 'dashboards.query.unwrap' : 'dashboards.query.wrap')} title={t(wrapped ? 'dashboards.query.unwrap' : 'dashboards.query.wrap')}>
            <Icon name="menu" size={13} />
          </button>
        ) : null}
        <button type="button" className={cn('icon-btn', loading && 'is-busy')} onClick={onRefresh} disabled={loading} aria-label={t('dashboards.query.refresh')} title={t('dashboards.query.refresh')}>
          <Icon name="refresh" size={13} className={loading ? 'spin' : undefined} />
        </button>
      </div>
    </div>
  );
}

function LiveQueryWidget({ widget, project, range }: { widget: WidgetOf<'query'>; project: WidgetProject; range: BoardPeriod }) {
  const { data, error, loading, refresh } = useQueryRun(project.id, definitionOf(widget), range);
  return <QueryFrame widget={widget} run={data} error={error} loading={loading} onRefresh={() => void refresh()} />;
}

function sharedError(error: FetchError | undefined): string | null {
  if (!error) return null;
  try {
    const body = JSON.parse(error.message) as { error?: unknown };
    if (typeof body.error === 'string') return body.error;
  } catch {
    return 'dashboards.share.error.widget';
  }
  return 'dashboards.share.error.widget';
}

function SharedQueryWidget({ widget, share, range }: { widget: WidgetOf<'query'>; share: string; range: BoardPeriod }) {
  const { data, error, isValidating, mutate } = useSWR<{ kind: 'query'; run: QueryRun }, FetchError>(widget.query ? sharedWidgetUrl(share, widget.id, range) : null, fetchJson, {
    refreshInterval: REFRESH_SECONDS[widget.refresh] * 1000,
    keepPreviousData: true,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  return <QueryFrame widget={widget} run={data?.run} error={sharedError(error)} loading={isValidating} onRefresh={() => void mutate()} />;
}

export function QueryWidget({ widget, project, range }: { widget: WidgetOf<'query'>; project: WidgetProject; range: BoardPeriod }) {
  const source = useWidgetSource();
  return source.share ? <SharedQueryWidget widget={widget} share={source.share} range={range} /> : <LiveQueryWidget widget={widget} project={project} range={range} />;
}
