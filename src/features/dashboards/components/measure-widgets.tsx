'use client';

import { useMemo } from 'react';
import type { BoardPeriod, MetricUnit, StatAggregate, WidgetOf } from '@/core/dashboards/model';
import { STAT_AGGREGATES, aggregatePoints, formatMetric, metricUnit, seriesRequestOf, statTone } from '@/core/dashboards/model';
import { changeOf, gaugeScale, gaugeShare, gaugeZones, hourGrid } from '@/core/dashboards/shapes';
import { MINUTE_MS, parseDay } from '@/core/time/zone';
import type { MessageKey } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { HeatLabel } from '@/shared/ui/board-charts';
import { Dial, HeatGrid, RankBars } from '@/shared/ui/board-charts';
import type { ChartLine, ChartMode, ChartSeries } from '@/shared/ui/charts';
import { AreaChart, SERIES_COLORS, Sparkline } from '@/shared/ui/charts';
import { ChartSkeleton, InlineSkeleton } from '@/shared/ui/skeleton';
import type { SeriesPoint } from '@/services/metrics/store';
import type { MetricNames } from './labels';
import { metricLabel } from './labels';
import type { WidgetProject } from './widget-parts';
import { Failed, Quiet, WidgetLink, useSeries, useWidgetData } from './widget-parts';

const TONE_COLOR = { ok: 'var(--chart-1)', warn: 'var(--warn)', crit: 'var(--crit)' } as const;
const CHART_MODE: Record<WidgetOf<'metric'>['style'], ChartMode> = { area: 'lines', line: 'lines', stacked: 'stacked', bars: 'bars' };

function finite(points: readonly SeriesPoint[] | undefined): SeriesPoint[] {
  return (points ?? []).filter((point) => Number.isFinite(point.avg));
}

/** How much a value moved against the stretch before; without a colour, since more is not always better or worse. */
export function Change({ share, title }: { share: number | null; title: string }) {
  const format = useFormat();
  if (share === null) return null;
  return (
    <span className="change num" title={title}>
      {share === 0 ? '=' : share > 0 ? '▲' : '▼'} {format.percent(Math.abs(share), Math.abs(share) < 0.1 ? 1 : 0)}
    </span>
  );
}

interface SummaryRow {
  key: string;
  label: string;
  color: string;
  points: SeriesPoint[];
  before: SeriesPoint[] | null;
}

function SeriesSummary({ rows, unit, compared }: { rows: SummaryRow[]; unit: MetricUnit; compared: boolean }) {
  const t = useTranslator();
  const numbers = useNumberLocale();
  return (
    <div className="series-table">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('dashboards.widget.series')}</th>
            {STAT_AGGREGATES.map((how) => (
              <th key={how} scope="col">
                {t(`dashboards.aggregate.${how}` as MessageKey)}
              </th>
            ))}
            {compared ? <th scope="col">{t('dashboards.widget.change')}</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" title={row.label}>
                <i style={{ background: row.color }} />
                <span className="trunc">{row.label}</span>
              </th>
              {STAT_AGGREGATES.map((how: StatAggregate) => (
                <td key={how} className="num">
                  {formatMetric(aggregatePoints(row.points, how), unit, numbers)}
                </td>
              ))}
              {compared ? (
                <td className="num">
                  <Change share={changeOf(aggregatePoints(row.points, 'avg'), aggregatePoints(row.before ?? [], 'avg'))} title={t('dashboards.widget.changeHint')} />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function MetricWidget({ widget, range, names }: { widget: WidgetOf<'metric'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const request = seriesRequestOf(widget);
  const { data, error } = useSeries(widget.id, request ?? { resourceId: widget.resourceId, keys: widget.keys, compare: false, days: null }, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <ChartSkeleton fit />;
  const unit = metricUnit(widget.keys[0]);
  const before = data.previous;
  const rows: SummaryRow[] = widget.keys.map((key, index) => ({ key, label: metricLabel(locale, key, names), color: SERIES_COLORS[index % SERIES_COLORS.length], points: finite(data.series[key]), before: before ? finite(before.series[key]) : null }));
  const drawn: ChartSeries[] = rows.map((row) => ({ label: row.label, color: row.color, fill: widget.style === 'area', points: row.points.map((point) => ({ at: point.at, value: point.avg })) }));
  const past: ChartSeries[] = before
    ? rows.flatMap((row) =>
        row.before?.length
          ? [{ label: t('dashboards.widget.before', { name: row.label }), color: `color-mix(in oklab, ${row.color} 45%, var(--text-3))`, dashed: true, fill: false, points: row.before.map((point) => ({ at: point.at + data.from - before.from, value: point.avg })) }]
          : [],
      )
    : [];
  const limits: ChartLine[] = ([['warn', widget.warn, 'severity.WARN'], ['crit', widget.crit, 'severity.CRIT']] as const).flatMap(([tone, value, word]) => (value === null ? [] : [{ value, tone, label: `${t(word)} · ${formatMetric(value, unit, numbers)}` }]));
  return (
    <>
      <AreaChart
        fit
        mode={CHART_MODE[widget.style]}
        series={[...drawn, ...past]}
        lines={limits}
        legend={!widget.summary}
        format={(value) => formatMetric(value, unit, numbers)}
        empty={t('dashboards.widget.noData')}
        window={{ from: data.from, to: data.to }}
        bucketMs={data.bucketSec * 1000}
        gapMs={data.bucketSec * 3000}
      />
      {widget.summary && rows.some((row) => row.points.length) ? <SeriesSummary rows={rows} unit={unit} compared={before !== undefined} /> : null}
    </>
  );
}

export function StatWidget({ widget, range, names }: { widget: WidgetOf<'stat'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const { data, error } = useSeries(widget.id, { resourceId: widget.resourceId, keys: [widget.key], compare: widget.compare, days: null }, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={2} />;
  const points = finite(data.series[widget.key]);
  const value = aggregatePoints(points, widget.aggregate);
  const tone = statTone(value, widget.warn, widget.crit, widget.direction);
  return (
    <div className={cn('stat-widget', tone && `tone-${tone}`)}>
      <div className="stat-line">
        <span className="stat-value num">{formatMetric(value, metricUnit(widget.key), numbers)}</span>
        {data.previous ? <Change share={changeOf(value, aggregatePoints(finite(data.previous.series[widget.key]), widget.aggregate))} title={t('dashboards.widget.changeHint')} /> : null}
      </div>
      <div className="xs faint trunc">
        {t(`dashboards.aggregate.${widget.aggregate}` as MessageKey)} · {metricLabel(locale, widget.key, names)}
      </div>
      {points.length > 1 ? (
        <div className="stat-spark">
          <Sparkline values={points.map((point) => point.avg)} fill color={TONE_COLOR[tone ?? 'ok']} />
        </div>
      ) : null}
    </div>
  );
}

export function GaugeWidget({ widget, range, names }: { widget: WidgetOf<'gauge'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const { data, error } = useSeries(widget.id, { resourceId: widget.resourceId, keys: [widget.key], compare: false, days: null }, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <ChartSkeleton fit />;
  const value = aggregatePoints(finite(data.series[widget.key]), widget.aggregate);
  if (value === null) return <Quiet>{t('dashboards.widget.noData')}</Quiet>;
  const unit = metricUnit(widget.key);
  const text = (number: number) => formatMetric(number, unit, numbers);
  const scale = gaugeScale(unit === 'pct' ? 'percent' : unit === 'ratio' ? 'ratio' : 'other', widget.min, widget.max, [value, widget.warn, widget.crit]);
  return (
    <Dial
      share={gaugeShare(value, scale)}
      zones={gaugeZones(scale, widget.warn, widget.crit, widget.direction)}
      value={text(value)}
      low={text(scale.min)}
      high={text(scale.max)}
      tone={statTone(value, widget.warn, widget.crit, widget.direction)}
      caption={`${t(`dashboards.aggregate.${widget.aggregate}`)} · ${metricLabel(locale, widget.key, names)}`}
    />
  );
}

export function RankingWidget({ widget, project, range }: { widget: WidgetOf<'ranking'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const numbers = useNumberLocale();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={5} />;
  if (!data.rows.length) return <Quiet>{t('dashboards.widget.noData')}</Quiet>;
  const unit = metricUnit(widget.key);
  const notes = [data.more ? t('dashboards.widget.more', { count: data.more }) : null, data.silent ? t('dashboards.widget.ranking.silent', { count: data.silent }) : null].filter(Boolean).join(' · ');
  return (
    <>
      <RankBars
        rows={data.rows.map((row) => ({ key: row.id, label: row.name, value: row.value, text: formatMetric(row.value, unit, numbers) }))}
        link={(id, children) => (
          <WidgetLink href={`/p/${project.slug}/resources/${id}`} className="rank-row">
            {children}
          </WidgetLink>
        )}
      />
      {notes ? <div className="xs faint trunc widget-note">{notes}</div> : null}
    </>
  );
}

const MONDAY = 4;

/** Names of the hours, days and weekdays of a heat map in the reader's language. */
export function useHeatLabels(): { hour: (hour: number) => HeatLabel; weekday: (weekday: number) => HeatLabel; day: (day: string) => HeatLabel } {
  const locale = useNumberLocale();
  return useMemo(() => {
    const make = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    const [short, long, day, date, clock] = [make({ weekday: 'short' }), make({ weekday: 'long' }), make({ day: 'numeric', month: 'short' }), make({ day: 'numeric', month: 'long', weekday: 'long' }), make({ hour: '2-digit', minute: '2-digit' })];
    const at = (hour: number) => clock.format(hour * 60 * MINUTE_MS);
    const label = (first: Intl.DateTimeFormat, second: Intl.DateTimeFormat, moment: number): HeatLabel => ({ text: first.format(moment), full: second.format(moment) });
    return {
      hour: (hour) => ({ text: String(hour).padStart(2, '0'), full: `${at(hour)} – ${at((hour + 1) % 24)}` }),
      weekday: (weekday) => label(short, long, Date.UTC(1970, 0, 1 + MONDAY + ((weekday + 6) % 7))),
      day: (key) => {
        const parts = parseDay(key);
        return parts ? label(day, date, Date.UTC(parts.year, parts.month - 1, parts.day)) : { text: key, full: key };
      },
    };
  }, [locale]);
}

export function HeatmapWidget({ widget, range, names }: { widget: WidgetOf<'heatmap'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const zone = useTimeZone();
  const name = useHeatLabels();
  const { data, error } = useSeries(widget.id, { resourceId: widget.resourceId, keys: [widget.key], compare: false, days: widget.days }, range);
  const grid = useMemo(() => (data ? hourGrid(data.series[widget.key] ?? [], zone, widget.layout, widget.aggregate) : null), [data, widget.key, widget.layout, widget.aggregate, zone]);
  if (error && !data) return <Failed error={error} />;
  if (!grid) return <ChartSkeleton fit />;
  if (!grid.cells.length) return <Quiet>{t('dashboards.widget.heatmap.none', { days: widget.days })}</Quiet>;
  const unit = metricUnit(widget.key);
  return (
    <HeatGrid
      columns={grid.columns.map((column) => ('hour' in column ? name.hour(column.hour) : name.day(column.day)))}
      rows={grid.rows.map((row) => ('hour' in row ? name.hour(row.hour) : name.weekday(row.weekday)))}
      cells={grid.cells}
      format={(value) => formatMetric(value, unit, numbers)}
      label={metricLabel(locale, widget.key, names)}
    />
  );
}
