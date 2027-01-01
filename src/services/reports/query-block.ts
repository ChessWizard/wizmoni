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
  formatQueryValue,
  funnelData,
  heatData,
  isDayColumn,
  isNumericColumn,
  isTimeColumn,
  labelTimes,
  lineSeries,
  numberOf,
  pieData,
  rankData,
  resolveMapping,
  timeOf,
  unitOf,
  usesWindow,
  visibleColumns,
  wholeDay,
} from '@/core/dashboards/query';
import { gaugeScale, gaugeShare } from '@/core/dashboards/shapes';
import { filterKinds, filterOn, filterText, openingRows } from '@/core/dashboards/table';
import type { ColumnUnit } from '@/core/explorer/catalog';
import { DASH } from '@/core/format/units';
import type { ReportBlock, ReportCell, ReportColumn, ReportTable } from '@/core/reports/model';
import { MAX_REPORT_ROWS } from '@/core/reports/model';
import type { QueryRun } from '@/services/dashboards/query';
import type { Context } from './parts';
import { barChart, column, dayCell, lineChart, minMax, moreNote, notes, numberCell, shareCell, summaryTable, textCell, thresholdsNote } from './parts';

/** Writes the labels of one set: days and times in the words of the reader, everything else as it came. */
function labelsOf(context: Context, labels: readonly string[]): (label: string) => string {
  const { times } = labelTimes(labels);
  return (label) => {
    if (label === OTHER) return context.t('dashboards.query.other');
    const time = times.get(label);
    return time ? (time.day ? context.day(time.at) : context.time(time.at)) : label;
  };
}

type CellType = ReportColumn['type'] | 'day';

function typeOf(table: QueryTable, item: ArrangedColumn): CellType {
  if (item.unit === 'time' || isTimeColumn(table, item)) return isDayColumn(table, item.key) ? 'day' : 'time';
  return isNumericColumn(table, item) ? 'number' : 'text';
}

function queryCell(context: Context, value: unknown, type: CellType, unit: ColumnUnit | undefined): ReportCell {
  if (value === null || value === undefined || value === '') return { v: null, t: DASH };
  if (type === 'day') return dayCell(context, wholeDay(value));
  if (type === 'time') {
    const at = timeOf(value);
    if (at !== null) return { v: at, t: context.time(at) };
  }
  if (type === 'number') {
    const number = numberOf(value);
    if (number !== null) return { v: number, t: formatQueryValue(number, unit, context.numbers) };
  }
  const text = typeof value === 'string' ? value : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return { v: text, t: text };
}

function queryTable(context: Context, table: QueryTable, columns: ArrangedColumn[], rows: readonly Record<string, unknown>[] = table.rows): ReportTable {
  const types = columns.map((item) => typeOf(table, item));
  return {
    columns: columns.map(({ label }, index) => ({ label, type: types[index] === 'day' ? 'text' : (types[index] as ReportColumn['type']) })),
    rows: rows.slice(0, MAX_REPORT_ROWS).map((row) => columns.map((item, index) => queryCell(context, row[item.key], types[index], item.unit))),
    total: rows.length,
  };
}

function startFilters(context: Context, widget: WidgetOf<'query'>, table: QueryTable): string | false {
  const active = widget.tools.filters.filter(filterOn);
  const kinds = filterKinds(table, active.map((filter) => filter.key));
  const texts = active.flatMap((filter) => {
    const found = table.columns.find((item) => item.key === filter.key);
    const kind = kinds.get(filter.key);
    if (!found || !kind) return [];
    const words = {
      yes: context.t('common.yes'),
      no: context.t('common.no'),
      empty: context.t('dashboards.table.empty'),
      some: (count: number) => context.t('dashboards.table.chosen', { count }),
      value: (value: number) => (kind === 'time' ? context.time(value) : kind === 'day' ? context.day(value) : formatQueryValue(value, found.unit, context.numbers)),
    };
    return [`${columnLabel(filter.key, widget.columns)}: ${filterText(filter, kind, words)}`];
  });
  return texts.length > 0 && context.t('dashboards.table.openedWith', { filters: texts.join('; ') });
}

interface Drawing {
  context: Context;
  widget: WidgetOf<'query'>;
  table: QueryTable;
  mapping: QueryMapping;
  base: ReportBlock;
  name: (key: string) => string;
  format: (value: number) => string;
  valueColumn: ReportColumn;
  firstColumn: ReportColumn;
}

function empty(drawing: Drawing, key: string): ReportBlock {
  return { ...drawing.base, paragraphs: [drawing.context.t(key)] };
}

function numberView({ context, widget, table, mapping, base, name, format }: Drawing): ReportBlock {
  const [key] = mapping.y;
  const counting = widget.aggregate === 'count';
  const write = (value: number | null) => (value === null ? DASH : counting ? formatQueryValue(value, 'number', context.numbers) : format(value));
  const value = aggregateOf(table, key, widget.aggregate);
  const caption = [context.t(`dashboards.query.aggregate.${widget.aggregate}`), key && !counting ? name(key) : '', thresholdsNote(context, widget.warn, widget.crit, write)].filter(Boolean).join(' · ');
  const tone = statTone(value, widget.warn, widget.crit, widget.direction);
  const block = { ...base, value: { text: write(value), caption: value === null ? context.t('dashboards.query.noValue') : caption, tone } };
  if (widget.view !== 'gauge' || value === null) return block;
  const unit = counting ? 'number' : unitOf(table, key, widget.unit);
  const scale = gaugeScale(unit === 'percent' ? 'percent' : 'other', widget.min, widget.max, [value, widget.warn, widget.crit]);
  return { ...block, progress: { ratio: gaugeShare(value, scale) ?? 0, tone }, note: notes(`${write(scale.min)} – ${write(scale.max)}`, base.note) };
}

function cardsView(drawing: Drawing): ReportBlock {
  const { context, widget, table, mapping, base, name } = drawing;
  const { cards, more } = cardData(table, mapping, widget.aggregate);
  if (!cards.some((card) => card.value !== null)) return empty(drawing, 'dashboards.query.noValue');
  const label = labelsOf(context, cards.filter((card) => !card.column).map((card) => card.label));
  return {
    ...base,
    facts: cards.map((card) => ({
      label: card.column ? name(card.key) : label(card.label),
      value: formatQueryValue(card.value, unitOf(table, card.key, widget.unit), context.numbers),
      tone: statTone(card.value, widget.warn, widget.crit, widget.direction),
    })),
    note: notes(moreNote(context, more), base.note),
  };
}

function lineView(drawing: Drawing): ReportBlock {
  const { context, widget, table, mapping, base, name } = drawing;
  if (!mapping.x) return empty(drawing, 'dashboards.query.needTime');
  const series = lineSeries(table, mapping).filter((item) => item.points.length);
  if (!series.length) return empty(drawing, 'dashboards.query.noPoints');
  const label = labelsOf(context, mapping.split ? series.map((item) => item.label) : []);
  const drawn = series.map((item) => {
    const unit = unitOf(table, mapping.split ? mapping.y[0] : item.label, widget.unit);
    return { label: mapping.split ? label(item.label) : name(item.label), points: item.points, format: (value: number) => formatQueryValue(value, unit, context.numbers) };
  });
  const span = minMax(series.flatMap((item) => item.points.map((point) => point.at))) ?? { min: context.from, max: context.to };
  return { ...base, chart: lineChart(context, drawn, drawing.format, span.min, span.max > span.min ? span.max : span.min + 3_600_000, isDayColumn(table, mapping.x)), table: summaryTable(context, drawn) };
}

function barView(drawing: Drawing): ReportBlock {
  const { context, table, mapping, base, name, format, firstColumn } = drawing;
  const bars = barData(table, mapping);
  if (!bars.categories.length || !bars.series.length) return empty(drawing, 'dashboards.query.noBars');
  const split = labelsOf(context, mapping.split ? bars.series : []);
  const labels = bars.series.map((key) => (mapping.split ? split(key) : name(key)));
  const category = labelsOf(context, bars.categories.map((item) => item.label));
  const categories = bars.categories.map((item) => category(item.label));
  return {
    ...base,
    chart: barChart(categories, bars.series.map((key, index) => ({ label: labels[index], values: bars.categories.map((item) => item.values[key] ?? null) })), format),
    table: {
      columns: [firstColumn, ...labels.map((label) => ({ label, type: 'number' as const }))],
      rows: bars.categories.map((item, index) => [textCell(categories[index]), ...bars.series.map((key) => numberCell(item.values[key] ?? null, item.values[key] === undefined ? DASH : format(item.values[key])))]),
      total: bars.categories.length,
    },
  };
}

function valueBars(drawing: Drawing, items: { label: string; value: number }[], extra: { columns: ReportColumn[]; cells: (index: number) => ReportCell[] } | null, first = drawing.firstColumn): ReportBlock {
  const { context, base, format, valueColumn } = drawing;
  const label = labelsOf(context, items.map((item) => item.label));
  const labels = items.map((item) => label(item.label));
  return {
    ...base,
    chart: barChart(labels, [{ label: valueColumn.label, values: items.map((item) => item.value) }], format),
    table: {
      columns: [first, valueColumn, ...(extra?.columns ?? [])],
      rows: items.map((item, index) => [textCell(labels[index]), numberCell(item.value, format(item.value)), ...(extra?.cells(index) ?? [])]),
      total: items.length,
    },
  };
}

function pieView(drawing: Drawing): ReportBlock {
  const { context, table, mapping } = drawing;
  const slices = pieData(table, mapping);
  if (!slices.length) return empty(drawing, 'dashboards.query.noSlices');
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  return valueBars(drawing, slices, { columns: [column(context, 'share', 'number')], cells: (index) => [shareCell(context, total ? slices[index].value / total : null)] });
}

function rankingView(drawing: Drawing): ReportBlock {
  const { context, widget, table, mapping } = drawing;
  const { rows, more } = rankData(table, mapping, widget.top, widget.order);
  if (!rows.length) return empty(drawing, 'dashboards.query.noBars');
  const block = valueBars(drawing, rows, null);
  return { ...block, note: notes(moreNote(context, more), block.note) };
}

function funnelView(drawing: Drawing): ReportBlock {
  const { context, table, mapping } = drawing;
  const steps = funnelData(table, mapping);
  if (!steps.some((step) => step.value > 0)) return empty(drawing, 'dashboards.query.noSteps');
  return valueBars(
    drawing,
    steps,
    { columns: [column(context, 'ofFirst', 'number'), column(context, 'ofPrevious', 'number')], cells: (index) => [shareCell(context, steps[index].ofFirst), shareCell(context, steps[index].ofPrevious)] },
    column(context, 'step'),
  );
}

function axisLabels(context: Context, axes: HeatAxis[]): string[] {
  const texts = axes.map(({ label, at }) => (at === null || timeOf(label) !== null ? label : new Date(at).toISOString()));
  return texts.map(labelsOf(context, texts));
}

function heatView(drawing: Drawing): ReportBlock {
  const { context, table, mapping, base, name, format, firstColumn } = drawing;
  if (!mapping.x || !mapping.split || !mapping.y.length) return empty(drawing, 'dashboards.query.needGrid');
  const heat = heatData(table, mapping);
  if (!heat.cells.length) return empty(drawing, 'dashboards.query.noValue');
  const rows = axisLabels(context, heat.rows);
  return {
    ...base,
    table: {
      columns: [{ ...firstColumn, label: name(mapping.split) }, ...axisLabels(context, heat.columns).map((label) => ({ label, type: 'number' as const }))],
      rows: heat.cells.map((cells, index) => [textCell(rows[index]), ...cells.map((value) => numberCell(value, value === null ? DASH : format(value)))]),
      total: heat.rows.length,
    },
    note: notes((heat.hidden.columns > 0 || heat.hidden.rows > 0) && context.t('dashboards.query.gridCut', { columns: HEAT_COLUMNS, rows: HEAT_ROWS }), base.note),
  };
}

export function queryBlock(context: Context, widget: WidgetOf<'query'>, run: QueryRun, plain: ReportBlock): ReportBlock {
  const { table } = run;
  const note = notes(
    context.t('dashboards.report.ranAt', { time: context.time(run.ranAt) }),
    table.truncated && context.t('dashboards.query.truncated'),
    context.custom && !usesWindow(widget.params) && context.t('dashboards.report.period.unbound'),
  );
  const mapping = resolveMapping(table, widget.view, widget);
  if (widget.view === 'table') {
    const rows = openingRows(table, widget.tools, context.numbers);
    const told = notes(note, startFilters(context, widget, table));
    if (!rows.length) return { ...plain, paragraphs: [context.t(table.rows.length ? 'dashboards.table.none' : 'dashboards.query.noRows')], note: told };
    return { ...plain, table: queryTable(context, table, visibleColumns(table, widget.columns, mapping.y), rows), note: told };
  }
  const unit = unitOf(table, mapping.y[0], widget.unit);
  const name = (key: string) => columnLabel(key, widget.columns);
  const drawing: Drawing = {
    context,
    widget,
    table,
    mapping,
    base: { ...plain, data: queryTable(context, table, arrangeColumns(table, widget.columns)), note },
    name,
    format: (value) => formatQueryValue(value, unit, context.numbers),
    valueColumn: mapping.y[0] ? { label: name(mapping.y[0]), type: 'number' } : column(context, 'value', 'number'),
    firstColumn: mapping.x ? { label: name(mapping.x), type: 'text' } : column(context, 'category'),
  };
  switch (widget.view) {
    case 'number':
    case 'gauge':
      return numberView(drawing);
    case 'cards':
      return cardsView(drawing);
    case 'line':
    case 'area':
      return lineView(drawing);
    case 'bar':
      return barView(drawing);
    case 'pie':
      return pieView(drawing);
    case 'ranking':
      return rankingView(drawing);
    case 'funnel':
      return funnelView(drawing);
    case 'heatmap':
      return heatView(drawing);
  }
}
