import type { WidgetOf } from '@/core/dashboards/model';
import { aggregatePoints, formatMetric, metricUnit, statTone } from '@/core/dashboards/model';
import { changeOf, gaugeScale, gaugeShare, hourGrid, hourProfile, stateRuns } from '@/core/dashboards/shapes';
import { DASH } from '@/core/format/units';
import type { ReportBlock, ReportCell, ReportTable } from '@/core/reports/model';
import { parseDay } from '@/core/time/zone';
import type { RankingData, StatesData, WidgetSeries } from '@/services/dashboards/measures';
import type { SeriesPoint } from '@/services/metrics/store';
import { metricLabel } from '@/shared/i18n/dashboard-text';
import type { Context } from './parts';
import { barChart, changeCell, changeText, column, dayCell, lineChart, minMax, moreNote, notes, numberCell, seriesData, shareCell, summaryTable, textCell, thresholdsNote, timeCell } from './parts';

function averages(points: readonly SeriesPoint[] | undefined): { at: number; value: number }[] {
  return (points ?? []).filter((point) => Number.isFinite(point.avg)).map((point) => ({ at: point.at, value: point.avg }));
}

export function metricBlock(context: Context, widget: WidgetOf<'metric'>, result: WidgetSeries, base: ReportBlock): ReportBlock {
  const unit = metricUnit(widget.keys[0]);
  const format = (value: number | null) => formatMetric(value, unit, context.numbers);
  const lines = widget.keys.map((key) => ({
    key,
    label: metricLabel(context.locale, key, context.names),
    format: (value: number) => formatMetric(value, metricUnit(key), context.numbers),
    points: averages(result.series[key]),
  }));
  if (!lines.some((line) => line.points.length)) return { ...base, paragraphs: [context.t('dashboards.widget.noData')] };
  const before = result.previous;
  const past = before
    ? lines.map((line) => ({ label: context.t('dashboards.widget.before', { name: line.label }), points: averages(before.series[line.key]).map((point) => ({ at: point.at + result.from - before.from, value: point.value })) })).filter((line) => line.points.length)
    : [];
  const table = summaryTable(context, lines);
  return {
    ...base,
    chart: lineChart(context, [...lines, ...past], format, context.from, context.to),
    table: before
      ? {
          ...table,
          columns: [...table.columns, { label: context.t('dashboards.widget.change'), type: 'number' }],
          rows: table.rows.map((row, index) => [...row, changeCell(context, changeOf(aggregatePoints(result.series[widget.keys[index]] ?? [], 'avg'), aggregatePoints(before.series[widget.keys[index]] ?? [], 'avg')))]),
        }
      : table,
    data: seriesData(context, [...lines, ...past]),
    note: notes(thresholdsNote(context, widget.warn, widget.crit, format), before && context.t('dashboards.widget.changeHint')),
  };
}

export function statBlock(context: Context, widget: WidgetOf<'stat'> | WidgetOf<'gauge'>, result: WidgetSeries, base: ReportBlock): ReportBlock {
  const points = result.series[widget.key] ?? [];
  const value = aggregatePoints(points, widget.aggregate);
  const unit = metricUnit(widget.key);
  const format = (input: number | null) => formatMetric(input, unit, context.numbers);
  const label = metricLabel(context.locale, widget.key, context.names);
  const tone = statTone(value, widget.warn, widget.crit, widget.direction);
  const change = result.previous ? changeOf(value, aggregatePoints(result.previous.series[widget.key] ?? [], widget.aggregate)) : null;
  const caption = [context.t(`dashboards.aggregate.${widget.aggregate}`), label, change !== null && context.t('dashboards.report.changed', { change: changeText(context, change) }), thresholdsNote(context, widget.warn, widget.crit, format)].filter(Boolean).join(' · ');
  const series = [{ label, points: averages(points) }];
  const block: ReportBlock = { ...base, value: { text: format(value), caption, tone }, data: series[0].points.length ? seriesData(context, series) : undefined };
  if (widget.kind === 'stat' || value === null) return block;
  const scale = gaugeScale(unit === 'pct' ? 'percent' : unit === 'ratio' ? 'ratio' : 'other', widget.min, widget.max, [value, widget.warn, widget.crit]);
  return { ...block, progress: { ratio: gaugeShare(value, scale) ?? 0, tone }, note: `${format(scale.min)} – ${format(scale.max)}` };
}

const SUNDAY = 4;

function clock(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

export function heatmapBlock(context: Context, widget: WidgetOf<'heatmap'>, result: WidgetSeries, base: ReportBlock): ReportBlock {
  const points = result.series[widget.key] ?? [];
  const grid = hourGrid(points, context.timeZone, widget.layout, widget.aggregate);
  const covers = context.t('dashboards.report.heatDays', { days: widget.days });
  if (!grid.cells.length) return { ...base, paragraphs: [context.t('dashboards.widget.heatmap.none', { days: widget.days })] };
  const unit = metricUnit(widget.key);
  const format = (value: number) => formatMetric(value, unit, context.numbers);
  const weekday = new Intl.DateTimeFormat(context.numbers, { weekday: 'long', timeZone: 'UTC' });
  const nameOf = (axis: (typeof grid.columns)[number] | (typeof grid.rows)[number]): string => {
    if ('hour' in axis) return clock(axis.hour);
    if ('weekday' in axis) return weekday.format(Date.UTC(1970, 0, SUNDAY + axis.weekday));
    return dayText(axis.day).t;
  };
  const dayText = (key: string): ReportCell => {
    const parts = parseDay(key);
    return parts ? dayCell(context, Date.UTC(parts.year, parts.month - 1, parts.day)) : textCell(key);
  };
  const cells = grid.cells.flatMap((row, line) => row.flatMap((value, index) => (value === null ? [] : [{ value, name: [grid.columns[index], grid.rows[line]].sort((a, b) => Number('hour' in a) - Number('hour' in b)).map(nameOf).join(' ') }])));
  const highest = cells.reduce((best, cell) => (cell.value > best.value ? cell : best), cells[0]);
  const lowest = cells.reduce((best, cell) => (cell.value < best.value ? cell : best), cells[0]);
  const cellOf = (value: number | null) => numberCell(value, value === null ? DASH : format(value));
  const byHour: ReportTable = {
    columns: [column(context, 'hour'), ...grid.rows.map((row) => ({ label: nameOf(row), type: 'number' as const }))],
    rows: grid.columns.map((axis, index) => [textCell(nameOf(axis)), ...grid.cells.map((row) => cellOf(row[index]))]),
    total: grid.columns.length,
  };
  const byDay: ReportTable = {
    columns: [column(context, 'day'), column(context, 'avg', 'number'), column(context, 'min', 'number'), column(context, 'max', 'number')],
    rows: grid.columns.map((axis, index) => {
      const values = grid.cells.flatMap((row) => (row[index] === null ? [] : [row[index]]));
      const range = minMax(values);
      return ['day' in axis ? dayText(axis.day) : textCell(nameOf(axis)), cellOf(values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null), cellOf(range?.min ?? null), cellOf(range?.max ?? null)];
    }),
    total: grid.columns.length,
  };
  const everyHour: ReportTable = {
    columns: [column(context, 'day'), ...grid.rows.map((row) => ({ label: nameOf(row), type: 'number' as const }))],
    rows: grid.columns.map((axis, index) => ['day' in axis ? dayText(axis.day) : textCell(nameOf(axis)), ...grid.cells.map((row) => cellOf(row[index]))]),
    total: grid.columns.length,
  };
  const profile = hourProfile(points, context.timeZone, widget.aggregate);
  const label = `${context.t(`dashboards.aggregate.${widget.aggregate}`)} · ${metricLabel(context.locale, widget.key, context.names)}`;
  return {
    ...base,
    facts: [
      { label: context.t('dashboards.report.fact.highest'), value: `${format(highest.value)} · ${highest.name}` },
      { label: context.t('dashboards.report.fact.lowest'), value: `${format(lowest.value)} · ${lowest.name}` },
    ],
    chart: barChart(profile.map((_, hour) => clock(hour)), [{ label: `${label} · ${context.t('dashboards.report.hourly')}`, values: profile }], format),
    ...(widget.layout === 'week' ? { table: byHour } : { table: byDay, data: everyHour }),
    note: covers,
  };
}

export function rankingBlock(context: Context, widget: WidgetOf<'ranking'>, data: RankingData, base: ReportBlock): ReportBlock {
  const note = notes(moreNote(context, data.more), data.silent > 0 && context.t('dashboards.widget.ranking.silent', { count: data.silent }));
  if (!data.rows.length) return { ...base, paragraphs: [context.t('dashboards.widget.noData')], note };
  const unit = metricUnit(widget.key);
  const format = (value: number) => formatMetric(value, unit, context.numbers);
  const label = `${metricLabel(context.locale, widget.key, context.names)} (${context.t(`dashboards.aggregate.${widget.aggregate}`)})`;
  return {
    ...base,
    chart: barChart(data.rows.map((row) => row.name), [{ label, values: data.rows.map((row) => row.value) }], format),
    table: { columns: [column(context, 'resource'), { label, type: 'number' }], rows: data.rows.map((row) => [textCell(row.name), numberCell(row.value, format(row.value))]), total: data.rows.length + data.more },
    note,
  };
}

const BROKEN: ReadonlySet<string> = new Set(['down', 'partial']);

export function statesBlock(context: Context, data: StatesData, base: ReportBlock): ReportBlock {
  if (!data.rows.length) return { ...base, paragraphs: [context.t('dashboards.widget.states.none')] };
  const rows = data.rows.map((row) => {
    const runs = stateRuns(row.marks, data.from, data.bucketSec * 1000, data.to);
    const broken = runs.filter((run) => BROKEN.has(run.mark));
    const known = runs.filter((run) => run.mark !== 'none');
    return [
      textCell(row.name),
      textCell(row.source === 'check' ? context.t('dashboards.kind.check') : context.t(`kind.${row.kind}`)),
      shareCell(context, row.up, 2),
      textCell(context.t(`dashboards.state.${known[known.length - 1]?.mark ?? 'none'}`)),
      numberCell(broken.length, String(broken.length)),
      timeCell(context, broken[broken.length - 1]?.from),
    ];
  });
  return {
    ...base,
    table: { columns: [column(context, 'name'), column(context, 'type'), column(context, 'up', 'number'), column(context, 'lastState'), column(context, 'outages', 'number'), column(context, 'lastOutage', 'time')], rows, total: rows.length + data.more },
    note: notes(moreNote(context, data.more)),
  };
}
