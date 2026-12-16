'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { BoardPeriod, DashboardRange, Widget, WidgetOf, WidgetQuery } from '@/core/dashboards/model';
import { isDashboardWindow, aggregatePoints, formatMetric, metricUnit, statTone, widgetQueryOf, widgetQueryParams } from '@/core/dashboards/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { AreaChart, Meter, SERIES_COLORS, Sparkline } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { Markdown } from '@/shared/ui/markdown';
import type { StatusName } from '@/shared/ui/status';
import { SeverityChip, StatusDot } from '@/shared/ui/status';
import { IncidentStatusChip, incidentTitle } from '@/features/incidents/components/shared';
import type { BudgetData, CheckData, FindingsData, IncidentsData, ResourcesData, SloData, WidgetData } from '@/services/dashboards/widgets';
import type { SeriesResult } from '@/services/metrics/store';
import type { MetricNames } from './labels';
import { metricLabel } from './labels';
import { ChartSkeleton, InlineSkeleton } from '@/shared/ui/skeleton';
import { QueryWidget, presetOf } from './query-widget';
import { sharedWidgetUrl, useWidgetSource } from './widget-source';

export const REFRESH_MS = 30_000;

export interface WidgetProject {
  id: string;
  slug: string;
}

function Quiet({ children, icon = 'info' }: { children: ReactNode; icon?: 'info' | 'alert' | 'clock' }) {
  return (
    <div className="widget-quiet">
      <Icon name={icon} size={16} />
      <span>{children}</span>
    </div>
  );
}

function seriesUrl(resourceId: string, keys: string[], range: BoardPeriod): string {
  const params = new URLSearchParams(keys.map((key) => ['key', key]));
  if (isDashboardWindow(range)) {
    params.set('from', String(range.from));
    params.set('to', String(range.to));
  } else params.set('range', range);
  return `/api/resources/${encodeURIComponent(resourceId)}/series?${params.toString()}`;
}

function WidgetLink({ href, className, title, optional, children }: { href: string; className?: string; title?: string; optional?: boolean; children: ReactNode }) {
  const { share } = useWidgetSource();
  if (share) return optional ? null : <div className={className} title={title}>{children}</div>;
  return (
    <Link href={href} className={className} title={title}>
      {children}
    </Link>
  );
}

function useWidgetData<T extends WidgetData>(project: WidgetProject, widgetId: string, query: WidgetQuery | null, range: DashboardRange = '6h') {
  const { share } = useWidgetSource();
  const url = !query ? null : share ? sharedWidgetUrl(share, widgetId, range) : `/api/projects/${project.id}/widgets?${widgetQueryParams(query).toString()}`;
  const result = useSWR<T | { kind: 'data'; data: T }>(url, fetchJson, { refreshInterval: REFRESH_MS, keepPreviousData: true });
  const data = result.data && 'data' in result.data && result.data.kind === 'data' ? result.data.data : (result.data as T | undefined);
  return { data, error: result.error as unknown };
}

function useSeries(widgetId: string, resourceId: string, keys: string[], range: BoardPeriod) {
  const { share } = useWidgetSource();
  const url = share ? sharedWidgetUrl(share, widgetId, presetOf(range)) : seriesUrl(resourceId, keys, range);
  const result = useSWR<SeriesResult | { kind: 'series'; series: SeriesResult }>(url, fetchJson, { refreshInterval: REFRESH_MS, keepPreviousData: true });
  const data = result.data && 'kind' in result.data && result.data.kind === 'series' ? result.data.series : (result.data as SeriesResult | undefined);
  return { data, error: result.error as unknown };
}

function MetricWidget({ widget, range, names }: { widget: WidgetOf<'metric'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const { data, error } = useSeries(widget.id, widget.resourceId, widget.keys, range);
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <ChartSkeleton fit />;
  const unit = metricUnit(widget.keys[0]);
  const series = widget.keys.map((key, index) => ({
    label: metricLabel(locale, key, names),
    color: SERIES_COLORS[index % SERIES_COLORS.length],
    points: (data.series[key] ?? []).filter((point) => Number.isFinite(point.avg)).map((point) => ({ at: point.at, value: point.avg })),
  }));
  return (
    <AreaChart
      fit
      series={series}
      format={(value) => formatMetric(value, unit, numbers)}
      empty={t('dashboards.widget.noData')}
      window={{ from: data.from, to: data.to }}
      gapMs={data.bucketSec * 3000}
    />
  );
}

function StatWidget({ widget, range, names }: { widget: WidgetOf<'stat'>; range: BoardPeriod; names?: MetricNames }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const { data, error } = useSeries(widget.id, widget.resourceId, [widget.key], range);
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={2} />;
  const points = (data.series[widget.key] ?? []).filter((point) => Number.isFinite(point.avg));
  const value = aggregatePoints(points, widget.aggregate);
  const tone = statTone(value, widget.warn, widget.crit, widget.direction);
  const unit = metricUnit(widget.key);
  return (
    <div className={cn('stat-widget', tone && `tone-${tone}`)}>
      <div className="stat-value num">{formatMetric(value, unit, numbers)}</div>
      <div className="xs faint trunc">
        {t(`dashboards.aggregate.${widget.aggregate}` as MessageKey)} · {metricLabel(locale, widget.key, names)}
      </div>
      {points.length > 1 ? (
        <div className="stat-spark">
          <Sparkline values={points.map((point) => point.avg)} fill color={tone === 'crit' ? 'var(--crit)' : tone === 'warn' ? 'var(--warn)' : 'var(--chart-1)'} />
        </div>
      ) : null}
    </div>
  );
}

function FindingsWidget({ widget, project }: { widget: WidgetOf<'findings'>; project: WidgetProject }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData<FindingsData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet>{t('dashboards.widget.findings.none')}</Quiet>;
  return (
    <div className="widget-list">
      {data.items.map((item) => (
        <WidgetLink key={item.id} href={`/p/${project.slug}/insights?f=${item.id}`} className="widget-row">
          <span className={`sev-bar ${item.severity}`} />
          <span className="grow trunc">
            <b className="small">{translateDynamic(locale, `rule.${item.ruleKey}.title`, item.params, item.ruleKey)}</b>
            <span className="xs faint"> · {item.resourceName ?? t('dashboards.widget.findings.project')}</span>
          </span>
          <span className="xs faint">{format.ago(item.since)}</span>
        </WidgetLink>
      ))}
      {data.total > data.items.length ? (
        <WidgetLink href={`/p/${project.slug}/insights`} className="xs widget-more" optional>
          {t('dashboards.widget.more', { count: data.total - data.items.length })}
        </WidgetLink>
      ) : null}
    </div>
  );
}

function IncidentsWidget({ widget, project }: { widget: WidgetOf<'incidents'>; project: WidgetProject }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData<IncidentsData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  return (
    <div className="widget-list">
      <div className="row xs faint">
        <span>{t('dashboards.widget.incidents.counts', { open: data.open, acknowledged: data.acknowledged })}</span>
      </div>
      {data.items.length ? (
        data.items.map((item) => (
          <WidgetLink key={item.id} href={`/p/${project.slug}/incidents/${item.number}`} className="widget-row">
            <span className={`sev-bar ${item.severity}`} />
            <span className="grow trunc small">
              <b>#{item.number}</b> {incidentTitle(locale, item).replace(/^#\d+\s*/, '')}
            </span>
            <IncidentStatusChip status={item.status} />
            <span className="xs faint">{format.ago(item.startedAt)}</span>
          </WidgetLink>
        ))
      ) : (
        <Quiet>{widget.scope === 'active' ? t('dashboards.widget.incidents.none') : t('dashboards.widget.incidents.noneRecent')}</Quiet>
      )}
    </div>
  );
}

function Missing() {
  const t = useTranslator();
  return <Quiet icon="alert">{t('dashboards.widget.missing')}</Quiet>;
}

function SloWidget({ widget, project }: { widget: WidgetOf<'slo'>; project: WidgetProject }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData<SloData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const met = data.sli !== null && data.sli * 100 >= data.objective;
  const tone = data.remaining === null ? 'accent' : data.remaining <= 0 ? 'crit' : data.remaining < 0.25 ? 'warn' : 'ok';
  return (
    <WidgetLink href={`/p/${project.slug}/reliability/slo/${data.id}`} className="widget-stack">
      <div className="row spread">
        <b className="trunc small">{data.name}</b>
        {data.firing.length ? <SeverityChip severity="WARN" /> : null}
      </div>
      <div className={cn('stat-value num', data.sli !== null && (met ? 'is-ok' : 'is-crit'))}>{format.percent(data.sli, 3)}</div>
      <div className="xs faint">{t('dashboards.widget.slo.objective', { objective: format.percent(data.objective / 100, 3), days: data.windowDays })}</div>
      <Meter ratio={data.remaining === null ? null : Math.max(0, data.remaining)} tone={tone} />
      <div className="xs faint">{data.remaining === null ? t('dashboards.widget.noData') : t('dashboards.widget.slo.budget', { share: format.percent(Math.max(0, data.remaining), 0) })}</div>
    </WidgetLink>
  );
}

function CheckWidget({ widget, project }: { widget: WidgetOf<'check'>; project: WidgetProject }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData<CheckData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const status: StatusName = !data.enabled || data.lastOk === null ? 'UNKNOWN' : data.lastOk ? 'UP' : data.failures >= data.failAfter ? 'DOWN' : 'DEGRADED';
  return (
    <WidgetLink href={`/p/${project.slug}/reliability/check/${data.id}`} className="widget-stack">
      <div className="row">
        <StatusDot status={status} />
        <b className="trunc small grow">{data.name}</b>
        <span className="xs faint">{data.lastRunAt ? format.ago(data.lastRunAt) : '—'}</span>
      </div>
      <div className="row wrap" style={{ gap: 14 }}>
        <span>
          <span className="stat-value num">{format.percent(data.uptime24h, 2)}</span>
          <span className="xs faint"> {t('dashboards.widget.check.uptime')}</span>
        </span>
        <span className="small num">{data.latencyMs === null ? '—' : `${format.number(data.latencyMs)} ms`}</span>
      </div>
      {data.lastError && status !== 'UP' ? <div className="xs error-text trunc">{data.lastError}</div> : <div className="xs faint trunc">{data.target}</div>}
    </WidgetLink>
  );
}

function ResourcesWidget({ widget, project }: { widget: WidgetOf<'resources'>; project: WidgetProject }) {
  const t = useTranslator();
  const { data, error } = useWidgetData<ResourcesData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet>{t('dashboards.widget.resources.none')}</Quiet>;
  const counts = { UP: 0, DEGRADED: 0, DOWN: 0, UNKNOWN: 0 } as Record<StatusName, number>;
  for (const item of data.items) counts[(item.status as StatusName) in counts ? (item.status as StatusName) : 'UNKNOWN'] += 1;
  return (
    <div className="widget-stack">
      <div className="row wrap xs faint" style={{ gap: 12 }}>
        <span>{t('dashboards.widget.resources.summary', { up: counts.UP, degraded: counts.DEGRADED, down: counts.DOWN })}</span>
      </div>
      <div className="resource-pills">
        {data.items.map((item) => (
          <WidgetLink key={item.id} href={`/p/${project.slug}/resources/${item.id}`} className={cn('resource-pill', !item.enabled && 'is-off')} title={item.error ?? undefined}>
            <StatusDot status={(item.enabled ? item.status : 'UNKNOWN') as StatusName} />
            <span className="trunc">{item.name}</span>
          </WidgetLink>
        ))}
      </div>
    </div>
  );
}

function money(value: number | null, currency: string, locale: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: value >= 100 ? 0 : 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

function BudgetWidget({ widget, project }: { widget: WidgetOf<'budget'>; project: WidgetProject }) {
  const t = useTranslator();
  const numbers = useNumberLocale();
  const format = useFormat();
  const { data, error } = useWidgetData<BudgetData>(project, widget.id, widgetQueryOf(widget));
  if (error) return <Quiet icon="alert">{t('dashboards.widget.failed')}</Quiet>;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const tone = data.share >= 1 ? 'crit' : data.share >= 0.8 || (data.forecastShare ?? 0) >= 1 ? 'warn' : 'ok';
  return (
    <WidgetLink href={`/p/${project.slug}/costs?tab=budgets`} className="widget-stack">
      <div className="row spread">
        <b className="trunc small">{data.name}</b>
        <span className="xs faint">{data.month}</span>
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
        <span className="stat-value num">{money(data.spent, data.currency, numbers)}</span>
        <span className="small faint">/ {money(data.amount, data.currency, numbers)}</span>
      </div>
      <Meter ratio={data.share} tone={tone} />
      <div className="xs faint">
        {data.forecast === null ? t('dashboards.widget.budget.noForecast') : t('dashboards.widget.budget.forecast', { amount: money(data.forecast, data.currency, numbers), share: format.percent(data.forecastShare, 0) })}
      </div>
    </WidgetLink>
  );
}

function TextWidget({ widget }: { widget: WidgetOf<'text'> }) {
  const t = useTranslator();
  if (!widget.markdown.trim()) return <Quiet>{t('dashboards.widget.text.empty')}</Quiet>;
  return (
    <div className="widget-text">
      <Markdown text={widget.markdown} />
    </div>
  );
}

export function WidgetContent({ widget, project, range, names }: { widget: Widget; project: WidgetProject; range: BoardPeriod; names?: MetricNames }) {
  switch (widget.kind) {
    case 'metric':
      return <MetricWidget widget={widget} range={range} names={names} />;
    case 'stat':
      return <StatWidget widget={widget} range={range} names={names} />;
    case 'findings':
      return <FindingsWidget widget={widget} project={project} />;
    case 'incidents':
      return <IncidentsWidget widget={widget} project={project} />;
    case 'slo':
      return <SloWidget widget={widget} project={project} />;
    case 'check':
      return <CheckWidget widget={widget} project={project} />;
    case 'resources':
      return <ResourcesWidget widget={widget} project={project} />;
    case 'budget':
      return <BudgetWidget widget={widget} project={project} />;
    case 'text':
      return <TextWidget widget={widget} />;
    case 'query':
      return <QueryWidget widget={widget} project={project} range={range} />;
  }
}
