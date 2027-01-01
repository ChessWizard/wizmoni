'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { WidgetOf } from '@/core/dashboards/model';
import { statTone } from '@/core/dashboards/model';
import type { ArrangedColumn, HeatAxis, QueryMapping, QueryTable } from '@/core/dashboards/query';
import {
  HEAT_COLUMNS,
  HEAT_ROWS,
  OTHER,
  aggregateOf,
  arrangeColumns,
  barData,
  cardData,
  columnLabel,
  columnSettingsFor,
  dayKeys,
  formatQueryValue,
  funnelData,
  heatData,
  isDayColumn,
  labelTimes,
  lineSeries,
  numericKeys,
  pieData,
  prettyValue,
  rankData,
  resolveMapping,
  timeKeys,
  timeOf,
  unitOf,
  visibleColumns,
  wholeDay,
} from '@/core/dashboards/query';
import { gaugeScale, gaugeShare, gaugeZones } from '@/core/dashboards/shapes';
import { PLAIN_TABLE_ROWS } from '@/core/dashboards/table';
import type { ColumnUnit, ExplorerColumn } from '@/core/explorer/catalog';
import { formatPercent } from '@/core/format/units';
import type { MessageKey } from '@/shared/i18n/translate';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Dial, FunnelRows, HeatGrid, RankBars, ValueCards } from '@/shared/ui/board-charts';
import { AreaChart, SERIES_COLORS, Sparkline, StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';
import { useCell } from '@/features/explorer/components/cell';
import { Pager, useTableTools } from './table-tools';
import { Quiet } from './widget-parts';

interface ViewProps {
  widget: WidgetOf<'query'>;
  table: QueryTable;
  mapping: QueryMapping;
}

function useValueFormat() {
  const locale = useNumberLocale();
  return useCallback((value: number | null, unit: ColumnUnit | undefined, compact = false): string => formatQueryValue(value, unit, locale, compact), [locale]);
}

/** Writes the labels of one set: days and times in the words of the reader, everything else as it came. */
function useLabels() {
  const t = useTranslator();
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return useCallback(
    (labels: readonly string[]) => {
      const { times, years } = labelTimes(labels);
      const date: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', ...(years ? { year: 'numeric' } : {}) };
      return (label: string): string => {
        if (label === OTHER) return t('dashboards.query.other');
        const time = times.get(label);
        if (!time) return label;
        return time.day ? new Date(time.at).toLocaleDateString(locale, { ...date, timeZone: 'UTC' }) : new Date(time.at).toLocaleString(locale, { ...date, hour: '2-digit', minute: '2-digit', timeZone });
      };
    },
    [locale, t, timeZone],
  );
}

/** The cells of a table, with a column of whole days written as days. */
function useTableCell(table: QueryTable) {
  const cell = useCell();
  const format = useFormat();
  const days = useMemo(() => new Set(dayKeys(table)), [table]);
  return (value: unknown, column: ExplorerColumn): { text: string; mono: boolean } => {
    const day = days.has(column.key) ? wholeDay(value) : null;
    return day === null ? cell(value, column.unit) : { text: format.day(day), mono: false };
  };
}

function More({ count }: { count: number }) {
  const t = useTranslator();
  return count ? <div className="xs faint widget-note">{t('dashboards.widget.more', { count })}</div> : null;
}

function RowDetail({ table, rows, columns, index, focus, onIndex, onClose }: { table: QueryTable; rows: readonly Record<string, unknown>[]; columns: ArrangedColumn[]; index: number; focus: string | null; onIndex: (index: number) => void; onClose: () => void }) {
  const t = useTranslator();
  const cell = useTableCell(table);
  const total = rows.length;
  const row = rows[index] ?? {};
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
          const shown = cell(raw, column);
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

function TableView({ widget, table, wrap, slot }: { widget: WidgetOf<'query'>; table: QueryTable; wrap: boolean; slot: HTMLElement | null }) {
  const t = useTranslator();
  const cell = useTableCell(table);
  const frame = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{ index: number; focus: string | null } | null>(null);
  const { tools } = widget;
  const { shown, all, numeric } = useMemo(() => {
    const legacy = resolveMapping(table, 'table', widget).y;
    return { shown: visibleColumns(table, widget.columns, legacy), all: arrangeColumns(table, columnSettingsFor(table, widget.columns, legacy)), numeric: new Set(numericKeys(table)) };
  }, [table, widget]);
  const { bar, rows, view, order, sort, turn, reset } = useTableTools(table, shown, tools, (key) => columnLabel(key, widget.columns));
  useEffect(() => {
    frame.current?.scrollTo({ top: 0 });
  }, [view.page]);
  if (!table.rows.length) return <Quiet>{t('dashboards.query.noRows')}</Quiet>;
  const show = (index: number) => {
    setOpen({ index, focus: null });
    if (tools.pageSize) turn(Math.floor(index / tools.pageSize));
  };
  return (
    <>
      {bar}
      {view.rows.length ? (
        <div ref={frame} className="query-table-wrap">
          <table className={cn('query-table', wrap && 'is-wrap')}>
            <thead>
              <tr>
                {shown.map((column) => {
                  const sorted = order?.key === column.key ? order.direction : null;
                  const name = (
                    <>
                      <span>{column.label}</span>
                      {sorted ? <Icon name="chevron" size={11} /> : null}
                    </>
                  );
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      className={cn(numeric.has(column.key) && 'num')}
                      title={column.label === column.key ? column.key : `${column.label} · ${column.key}`}
                      aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      {tools.sortable ? (
                        <button type="button" className="query-sort" onClick={() => sort(column.key)} aria-label={t('dashboards.table.sortBy', { column: column.label })}>
                          {name}
                        </button>
                      ) : sorted ? (
                        <span className="query-sort">{name}</span>
                      ) : (
                        column.label
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row, at) => {
                const index = view.start + at;
                return (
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
                      const { text, mono } = cell(row[column.key], column);
                      return (
                        <td key={column.key} className={cn(mono && 'mono', numeric.has(column.key) && 'num')} title={wrap ? undefined : text} onClick={() => setOpen({ index, focus: column.key })}>
                          {text}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!tools.pageSize && view.pages > 1 ? <div className="query-table-more">{t('dashboards.query.moreRows', { shown: PLAIN_TABLE_ROWS, total: rows.length })}</div> : null}
        </div>
      ) : (
        <div className="widget-quiet">
          <Icon name="search" size={16} />
          <span>{t('dashboards.table.none')}</span>
          <button type="button" className="btn btn-sm" onClick={reset}>
            {t('dashboards.table.reset')}
          </button>
        </div>
      )}
      {open ? <RowDetail table={table} rows={tools.pageSize ? rows : view.rows} columns={all} index={open.index} focus={open.focus} onIndex={show} onClose={() => setOpen(null)} /> : null}
      {slot && tools.pageSize ? createPortal(<Pager page={view.page} pages={view.pages} onPage={turn} />, slot) : null}
    </>
  );
}

function NumberView({ widget, table, mapping }: ViewProps) {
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

function CardsView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const { cards, more } = cardData(table, mapping, widget.aggregate);
  const label = labels(cards.filter((card) => !card.column).map((card) => card.label));
  if (!cards.some((card) => card.value !== null)) return <Quiet>{t('dashboards.query.noValue')}</Quiet>;
  return (
    <>
      <ValueCards
        cards={cards.map((card, index) => ({
          key: String(index),
          label: card.column ? columnLabel(card.key, widget.columns) : label(card.label),
          text: value(card.value, unitOf(table, card.key, widget.unit)),
          tone: statTone(card.value, widget.warn, widget.crit, widget.direction),
        }))}
      />
      <More count={more} />
    </>
  );
}

function GaugeView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const value = useValueFormat();
  const key = mapping.y[0];
  const counting = widget.aggregate === 'count';
  const result = aggregateOf(table, key, widget.aggregate);
  if (result === null) return <Quiet>{t('dashboards.query.noValue')}</Quiet>;
  const unit = counting ? 'number' : unitOf(table, key, widget.unit);
  const scale = gaugeScale(unit === 'percent' ? 'percent' : 'other', widget.min, widget.max, [result, widget.warn, widget.crit]);
  return (
    <Dial
      share={gaugeShare(result, scale)}
      zones={gaugeZones(scale, widget.warn, widget.crit, widget.direction)}
      value={value(result, unit)}
      low={value(scale.min, unit, true)}
      high={value(scale.max, unit, true)}
      tone={statTone(result, widget.warn, widget.crit, widget.direction)}
      caption={[t(`dashboards.query.aggregate.${widget.aggregate}`), counting ? null : columnLabel(key, widget.columns)].filter(Boolean).join(' · ')}
    />
  );
}

const seriesColor = (name: string, index: number) => (name === OTHER ? 'var(--text-3)' : SERIES_COLORS[index % SERIES_COLORS.length]);

function LineView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  if (!mapping.x) return <Quiet>{t('dashboards.query.needTime')}</Quiet>;
  const found = lineSeries(table, mapping);
  const label = labels(mapping.split ? found.map((item) => item.label) : []);
  const series = found.map((item, index) => ({ label: mapping.split ? label(item.label) : columnLabel(item.label, widget.columns), color: SERIES_COLORS[index % SERIES_COLORS.length], points: item.points, fill: widget.view === 'area' }));
  let from = Infinity;
  let to = -Infinity;
  for (const item of series) {
    for (const point of item.points) {
      from = Math.min(from, point.at);
      to = Math.max(to, point.at);
    }
  }
  const unit = unitOf(table, mapping.y[0], widget.unit);
  return <AreaChart fit days={isDayColumn(table, mapping.x)} mode={widget.view === 'area' && series.length > 1 ? 'stacked' : 'lines'} series={series} format={(number) => value(number, unit, true)} empty={t('dashboards.query.noPoints')} window={Number.isFinite(from) && to > from ? { from, to } : undefined} />;
}

function BarView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const { categories, series } = barData(table, mapping);
  const category = labels(categories.map((item) => item.label));
  const label = labels(mapping.split ? series : []);
  const unit = unitOf(table, mapping.y[0], widget.unit);
  return (
    <StackedBars
      fit
      buckets={categories.map((item, index) => ({ key: String(index), label: category(item.label), total: item.total, values: item.values }))}
      series={series.map((name, index) => ({ key: name, label: mapping.split ? label(name) : columnLabel(name, widget.columns), color: seriesColor(name, index) }))}
      format={(number) => value(number, unit, true)}
      empty={t('dashboards.query.noBars')}
    />
  );
}

function RankingView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const { rows, more } = rankData(table, mapping, widget.top, widget.order);
  if (!rows.length) return <Quiet>{t('dashboards.query.noBars')}</Quiet>;
  const label = labels(rows.map((row) => row.label));
  const unit = unitOf(table, mapping.y[0], widget.unit);
  return (
    <>
      <RankBars rows={rows.map((row, index) => ({ key: String(index), label: label(row.label), value: row.value, text: value(row.value, unit) }))} />
      <More count={more} />
    </>
  );
}

function FunnelView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const locale = useNumberLocale();
  const steps = funnelData(table, mapping);
  if (!steps.some((step) => step.value > 0)) return <Quiet>{t('dashboards.query.noSteps')}</Quiet>;
  const label = labels(steps.map((step) => step.label));
  const unit = unitOf(table, mapping.y[0], widget.unit);
  const share = (part: number | null) => (part === null ? null : formatPercent(part, locale, part > 0 && part < 0.1 ? 1 : 0));
  return (
    <FunnelRows
      steps={steps.map((step) => ({ label: label(step.label), value: step.value, text: value(step.value, unit), ofFirst: share(step.ofFirst), ofPrevious: share(step.ofPrevious) }))}
      hint={(part) => t('dashboards.query.wentOn', { share: part })}
    />
  );
}

function axisText({ label, at }: HeatAxis): string {
  return at === null || timeOf(label) !== null ? label : new Date(at).toISOString();
}

function HeatView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const { x, split } = mapping;
  const [across] = mapping.y;
  const heat = useMemo(() => heatData(table, { x, split, y: across ? [across] : [] }), [table, x, split, across]);
  if (!x || !split || !across) return <Quiet>{t('dashboards.query.needGrid')}</Quiet>;
  if (!heat.cells.length) return <Quiet>{t('dashboards.query.noValue')}</Quiet>;
  const unit = unitOf(table, across, widget.unit);
  const named = (axes: HeatAxis[]) => {
    const texts = axes.map(axisText);
    return texts.map(labels(texts)).map((text) => ({ text, full: text }));
  };
  return (
    <>
      <HeatGrid columns={named(heat.columns)} rows={named(heat.rows)} cells={heat.cells} format={(number) => value(number, unit, true)} label={columnLabel(across, widget.columns)} />
      {heat.hidden.columns || heat.hidden.rows ? <div className="xs faint trunc widget-note">{t('dashboards.query.gridCut', { columns: HEAT_COLUMNS, rows: HEAT_ROWS })}</div> : null}
    </>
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
    out.push({ ...slice, start, end: angle, color: seriesColor(slice.label, index) });
  }
  return out;
}

function PieView({ widget, table, mapping }: ViewProps) {
  const t = useTranslator();
  const labels = useLabels();
  const value = useValueFormat();
  const format = useFormat();
  const [hover, setHover] = useState<number | null>(null);
  const slices = pieData(table, mapping);
  const label = labels(slices.map((slice) => slice.label));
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

/** Draws the result of a query the way the widget asks for. */
export function QueryView({ widget, table, wrap, slot }: { widget: WidgetOf<'query'>; table: QueryTable; wrap: boolean; slot: HTMLElement | null }) {
  const mapping = resolveMapping(table, widget.view, widget);
  const drawn = { widget, table, mapping };
  switch (widget.view) {
    case 'table':
      return <TableView key={JSON.stringify(widget.tools)} widget={widget} table={table} wrap={wrap} slot={slot} />;
    case 'number':
      return <NumberView {...drawn} />;
    case 'cards':
      return <CardsView {...drawn} />;
    case 'gauge':
      return <GaugeView {...drawn} />;
    case 'line':
    case 'area':
      return <LineView {...drawn} />;
    case 'bar':
      return <BarView {...drawn} />;
    case 'ranking':
      return <RankingView {...drawn} />;
    case 'pie':
      return <PieView {...drawn} />;
    case 'funnel':
      return <FunnelView {...drawn} />;
    case 'heatmap':
      return <HeatView {...drawn} />;
  }
}
