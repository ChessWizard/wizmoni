'use client';

import { useMemo } from 'react';
import type { BoardPeriod, WidgetOf } from '@/core/dashboards/model';
import { isDashboardWindow } from '@/core/dashboards/model';
import type { StateMark } from '@/core/dashboards/shapes';
import { STATE_MARKS, stateRuns } from '@/core/dashboards/shapes';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { StateStrips } from '@/shared/ui/board-charts';
import { Meter, axisLabels } from '@/shared/ui/charts';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import type { StatusName } from '@/shared/ui/status';
import { SeverityChip, StatusDot } from '@/shared/ui/status';
import type { FindingsData, ResourcesData } from '@/services/dashboards/widgets';
import { useListTools } from './table-tools';
import type { WidgetProject } from './widget-parts';
import { Failed, Listed, Missing, Quiet, WidgetLink, useWidgetData } from './widget-parts';

export function FindingsWidget({ widget, project, range }: { widget: WidgetOf<'findings'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  const titleOf = (item: FindingsData['items'][number]) => translateDynamic(locale, `rule.${item.ruleKey}.title`, item.params, item.ruleKey);
  const list = useListTools(data?.items ?? [], (item) => `${titleOf(item)} ${item.resourceName ?? t('dashboards.widget.findings.project')} ${t(`severity.${item.severity}`)}`, { search: widget.search, paging: widget.paging, size: widget.limit });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet>{t(isDashboardWindow(range) ? 'dashboards.widget.findings.nonePeriod' : 'dashboards.widget.findings.none')}</Quiet>;
  const unseen = data.total - (widget.paging || list.searching ? data.items.length : list.rows.length);
  return (
    <Listed
      list={list}
      more={
        unseen > 0 ? (
          <WidgetLink href={`/p/${project.slug}/insights`} className="xs widget-more" optional>
            {t('dashboards.widget.more', { count: unseen })}
          </WidgetLink>
        ) : null
      }
    >
      {list.rows.map((item) => (
        <WidgetLink key={item.id} href={`/p/${project.slug}/insights?f=${item.id}`} className="widget-row">
          <span className={`sev-bar ${item.severity}`} />
          <span className="grow trunc">
            <b className="small">{titleOf(item)}</b>
            <span className="xs faint"> · {item.resourceName ?? t('dashboards.widget.findings.project')}</span>
          </span>
          <span className="xs faint">{format.ago(item.since)}</span>
        </WidgetLink>
      ))}
    </Listed>
  );
}

export function SloWidget({ widget, project, range }: { widget: WidgetOf<'slo'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const sli = data.periodSli === undefined ? data.sli : data.periodSli;
  const met = sli !== null && sli * 100 >= data.objective;
  const tone = data.remaining === null ? 'accent' : data.remaining <= 0 ? 'crit' : data.remaining < 0.25 ? 'warn' : 'ok';
  const slim = widget.h === 1;
  return (
    <WidgetLink href={`/p/${project.slug}/reliability/slo/${data.id}`} className={cn('widget-stack', slim && 'is-slim')}>
      {widget.title || data.firing.length ? (
        <div className="row spread">
          <b className="trunc small">{widget.title ? data.name : ''}</b>
          {data.firing.length ? <SeverityChip severity="WARN" /> : null}
        </div>
      ) : null}
      <div className="stat-line">
        <span className={cn('stat-value num', sli !== null && (met ? 'is-ok' : 'is-crit'))}>{format.percent(sli, 3)}</span>
        {slim ? <span className="xs faint trunc">{t('dashboards.widget.slo.objective', { objective: format.percent(data.objective / 100, 3), days: data.windowDays })}</span> : null}
      </div>
      {slim ? null : (
        <div className="xs faint">
          {t('dashboards.widget.slo.objective', { objective: format.percent(data.objective / 100, 3), days: data.windowDays })}
          {data.periodSli === undefined ? '' : ` · ${t('dashboards.widget.slo.period')}`}
        </div>
      )}
      <Meter ratio={data.remaining === null ? null : Math.max(0, data.remaining)} tone={tone} />
      <div className="xs faint trunc">{data.remaining === null ? t('dashboards.widget.noData') : t('dashboards.widget.slo.budget', { share: format.percent(Math.max(0, data.remaining), 0) })}</div>
    </WidgetLink>
  );
}

export function CheckWidget({ widget, project, range }: { widget: WidgetOf<'check'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const status: StatusName = !data.enabled || data.lastOk === null ? 'UNKNOWN' : data.lastOk ? 'UP' : data.failures >= data.failAfter ? 'DOWN' : 'DEGRADED';
  const { period } = data;
  const latency = period ? period.latencyAvg : data.latencyMs;
  return (
    <WidgetLink href={`/p/${project.slug}/reliability/check/${data.id}`} className="widget-stack">
      <div className="row">
        <StatusDot status={status} />
        <b className="trunc small grow">{widget.title ? data.name : t(`status.${status}`)}</b>
        <span className="xs faint">{data.lastRunAt ? format.ago(data.lastRunAt) : '—'}</span>
      </div>
      <div className="row wrap" style={{ gap: '0 14px' }}>
        <span>
          <span className="stat-value num">{format.percent(period ? period.uptime : data.uptime24h, 2)}</span>
          <span className="xs faint"> {t(period ? 'dashboards.widget.check.uptimePeriod' : 'dashboards.widget.check.uptime')}</span>
        </span>
        <span className="small num">{latency === null ? '—' : `${format.number(latency)} ms`}</span>
      </div>
      {data.lastError && status !== 'UP' ? <div className="xs error-text trunc">{data.lastError}</div> : <div className="xs faint trunc">{data.target}</div>}
    </WidgetLink>
  );
}

const STATUS_COUNTS: Record<StatusName, number> = { UP: 0, DEGRADED: 0, DOWN: 0, UNKNOWN: 0 };

export function ResourcesWidget({ widget, project, range }: { widget: WidgetOf<'resources'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const { data, error } = useWidgetData(project, widget, range);
  const statusOf = (item: ResourcesData['items'][number]): StatusName => (item.enabled && item.status in STATUS_COUNTS ? (item.status as StatusName) : 'UNKNOWN');
  const list = useListTools(data?.items ?? [], (item) => `${item.name} ${translateDynamic(locale, `kind.${item.kind}`, {}, item.kind)} ${t(`status.${statusOf(item)}`)}`, { search: widget.search, paging: false, size: Infinity });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet>{t('dashboards.widget.resources.none')}</Quiet>;
  const counts = { ...STATUS_COUNTS };
  for (const item of data.items) counts[(item.status as StatusName) in counts ? (item.status as StatusName) : 'UNKNOWN'] += 1;
  return (
    <div className="widget-stack">
      <div className="row wrap xs faint" style={{ gap: 12 }}>
        <span>{t('dashboards.widget.resources.summary', { up: counts.UP, degraded: counts.DEGRADED, down: counts.DOWN })}</span>
      </div>
      {list.bar}
      {list.rows.length ? (
        <div className="resource-pills">
          {list.rows.map((item) => (
            <WidgetLink key={item.id} href={`/p/${project.slug}/resources/${item.id}`} className={cn('resource-pill', !item.enabled && 'is-off')} title={item.error ?? undefined}>
              <StatusDot status={statusOf(item)} />
              <span className="trunc">{item.name}</span>
            </WidgetLink>
          ))}
        </div>
      ) : (
        <Quiet icon="search">{t('dashboards.table.noneList')}</Quiet>
      )}
    </div>
  );
}

export function StatesWidget({ widget, project, range }: { widget: WidgetOf<'states'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const locale = useNumberLocale();
  const zone = useTimeZone();
  const { data, error } = useWidgetData(project, widget, range);
  const rows = useMemo(() => data?.rows.map((row) => ({ ...row, runs: stateRuns(row.marks, data.from, data.bucketSec * 1000, data.to) })), [data]);
  if (error && !data) return <Failed error={error} />;
  if (!data || !rows) return <InlineSkeleton lines={5} />;
  if (!rows.length) return <Quiet>{t('dashboards.widget.states.none')}</Quiet>;
  const { from, to } = data;
  const words = Object.fromEntries(STATE_MARKS.map((mark) => [mark, t(`dashboards.state.${mark}`)])) as Record<StateMark, string>;
  const sources = new Map(rows.map((row) => [row.id, row.source]));
  const moment = (at: number) => new Date(at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone });
  return (
    <>
      <StateStrips
        rows={rows.map((row) => ({ key: row.id, label: row.name, runs: row.runs, up: row.up === null ? '—' : format.percent(row.up, row.up > 0.9995 ? 0 : row.up > 0.99 ? 2 : 1) }))}
        from={from}
        to={to}
        ticks={(width) => (width ? axisLabels(from, to, (at) => ((at - from) / Math.max(1, to - from)) * width, width, width, locale, zone) : [])}
        words={words}
        order={STATE_MARKS}
        span={(start, end) => `${moment(start)} – ${moment(end)}`}
        link={(id, label) => (
          <WidgetLink href={sources.get(id) === 'check' ? `/p/${project.slug}/reliability/check/${id}` : `/p/${project.slug}/resources/${id}`} className="strip-label" title={typeof label === 'string' ? label : undefined}>
            {label}
          </WidgetLink>
        )}
      />
      {data.more ? <div className="xs faint widget-note">{t('dashboards.widget.more', { count: data.more })}</div> : null}
    </>
  );
}
