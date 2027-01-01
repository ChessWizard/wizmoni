'use client';

import type { BoardPeriod, WidgetOf } from '@/core/dashboards/model';
import { OTHER, UNASSIGNED, dayAt } from '@/core/costs/query';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Meter, SERIES_COLORS, Sparkline, StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { Chip } from '@/shared/ui/primitives';
import { ChartSkeleton, InlineSkeleton } from '@/shared/ui/skeleton';
import type { CostsData, ExpiryItem } from '@/services/dashboards/records';
import { Change } from './measure-widgets';
import { useListTools } from './table-tools';
import type { WidgetProject } from './widget-parts';
import { Failed, Listed, Missing, Quiet, WidgetLink, useAmount, useWidgetData } from './widget-parts';

export function SecurityWidget({ widget, project, range }: { widget: WidgetOf<'security'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={5} />;
  const scanned = data.checkedAt !== null;
  const { attacks } = data;
  const checked = data.passed + data.failed;
  const marks = [
    { key: 'crit', count: data.crit, word: t('severity.CRIT') },
    { key: 'warn', count: data.warn, word: t('severity.WARN') },
    { key: 'info', count: data.info, word: t('severity.INFO') },
  ];
  return (
    <WidgetLink href={widget.resourceId ? `/p/${project.slug}/resources/${widget.resourceId}/security` : `/p/${project.slug}/security`} className="widget-stack">
      <div className="stat-line">
        <span className={cn('stat-value num', scanned && (data.crit ? 'is-crit' : data.warn ? 'is-warn' : 'is-ok'))}>{checked ? format.percent(data.passed / checked, 0) : '—'}</span>
        <span className="xs faint trunc">{scanned ? t('dashboards.widget.security.passed', { passed: data.passed, total: checked }) : t('dashboards.widget.security.never')}</span>
      </div>
      {scanned ? (
        <ul className="count-list">
          {marks.map((mark) => (
            <li key={mark.key} className={cn(`is-${mark.key}`, !mark.count && 'is-none')}>
              <b className="num">{format.number(mark.count)}</b>
              <span className="xs">{mark.word}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="row wrap xs" style={{ gap: '2px 12px' }}>
        <span className={attacks.active ? (attacks.worst === 'CRIT' ? 'crit-text' : 'warn-text') : 'faint'}>{attacks.active ? t('dashboards.widget.security.attacks', { count: attacks.active }) : t('dashboards.widget.security.noAttacks')}</span>
        {data.blocked === null ? null : <span className="faint">{t('dashboards.widget.security.blocked', { count: data.blocked })}</span>}
        {data.unread ? <span className="faint">{t('dashboards.widget.security.unread', { count: data.unread })}</span> : null}
      </div>
      {data.trend.length > 1 && widget.h > 1 ? (
        <div className="stat-spark" title={t('dashboards.widget.security.trend')}>
          <Sparkline values={data.trend.map((item) => item.failed)} fill color={data.crit ? 'var(--crit)' : data.warn ? 'var(--warn)' : 'var(--chart-1)'} />
        </div>
      ) : null}
      {data.checkedAt === null ? null : <div className="xs faint trunc">{t('dashboards.widget.security.checked', { ago: format.ago(data.checkedAt) })}</div>}
    </WidgetLink>
  );
}

function expiryTone(item: ExpiryItem): 'crit' | 'warn' | 'muted' {
  return item.daysLeft < 7 ? 'crit' : item.daysLeft < 30 ? 'warn' : 'muted';
}

export function CertificatesWidget({ widget, project, range }: { widget: WidgetOf<'certificates'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  const kindOf = (item: ExpiryItem) => (item.source === 'certificate' ? translateDynamic(locale, `certs.kind.${item.kind}`, undefined, item.kind) : translateDynamic(locale, `security.kind.${item.kind}`, undefined, item.kind));
  const list = useListTools(data?.items ?? [], (item) => `${item.name} ${item.resourceName ?? ''} ${kindOf(item)}`, { search: widget.search, paging: widget.paging, size: widget.limit });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet icon="lock">{data.known ? (widget.days === null ? t('dashboards.widget.certificates.none') : t('dashboards.widget.certificates.noneSoon', { days: widget.days })) : t('dashboards.widget.certificates.none')}</Quiet>;
  const unseen = data.total - (widget.paging || list.searching ? data.items.length : list.rows.length);
  return (
    <Listed list={list} more={unseen > 0 ? <span className="xs widget-more">{t('dashboards.widget.more', { count: unseen })}</span> : null}>
      {list.rows.map((item) => (
        <WidgetLink key={`${item.source}-${item.id}`} href={`/p/${project.slug}/security?tab=${item.source === 'certificate' ? 'certificates' : 'keys'}`} className="widget-row" title={format.dateTime(item.expiresAt)}>
          <Icon name={item.source === 'certificate' ? 'lock' : 'key'} size={14} className="faint" />
          <span className="grow trunc small">
            <b>{item.name}</b>
            <span className="xs faint"> · {[kindOf(item), item.resourceName].filter(Boolean).join(' · ')}</span>
          </span>
          <Chip tone={expiryTone(item)}>{item.daysLeft < 0 ? t('dashboards.widget.certificates.expired') : item.daysLeft === 0 ? t('dashboards.widget.certificates.today') : t('dashboards.widget.certificates.days', { days: item.daysLeft })}</Chip>
        </WidgetLink>
      ))}
    </Listed>
  );
}

export function CostsWidget({ widget, project, range }: { widget: WidgetOf<'costs'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const numbers = useNumberLocale();
  const format = useFormat();
  const amount = useAmount();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return widget.h > 1 ? <ChartSkeleton fit /> : <InlineSkeleton lines={3} />;
  if (!data.connected) return <Quiet icon="coins">{t('dashboards.widget.costs.notConnected')}</Quiet>;
  const nameOf = (key: string) => {
    if (key === UNASSIGNED) return t('costs.unassigned');
    if (key === OTHER) return t('costs.other');
    if (widget.groupBy === 'kind') return translateDynamic(locale, `kind.${key}`, undefined, key);
    if (widget.groupBy === 'none') return t('costs.group.none');
    return data.groups.find((group) => group.key === key)?.label ?? key;
  };
  const day = (text: string) => format.day(dayAt(text));
  const short = (text: string) => new Date(dayAt(text)).toLocaleDateString(numbers, { ...(data.buckets.length > 1 && dayAt(data.buckets[1].start) - dayAt(data.buckets[0].start) > 20 * 86_400_000 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' }), timeZone: 'UTC' });
  return (
    <div className="widget-stack">
      <WidgetLink href={`/p/${project.slug}/costs`} className="stat-line">
        <span className="stat-value num">{amount(data.total, data.currency)}</span>
        <Change share={data.change} title={t('dashboards.widget.changeHint')} />
        <span className="xs faint trunc">
          {day(data.from)} – {day(data.to)}
        </span>
      </WidgetLink>
      <MonthLine data={data} />
      {widget.h > 1 ? (
        <StackedBars
          fit
          buckets={data.buckets.map((bucket) => ({ key: bucket.start, label: short(bucket.start), total: bucket.total, values: bucket.values, partial: bucket.partial }))}
          series={data.series.map((key, index) => ({ key, label: nameOf(key), color: key === OTHER ? 'var(--text-3)' : SERIES_COLORS[index % SERIES_COLORS.length] }))}
          format={(value) => amount(value, data.currency)}
          empty={t('dashboards.widget.costs.none')}
        />
      ) : null}
    </div>
  );
}

function MonthLine({ data }: { data: CostsData }) {
  const t = useTranslator();
  const amount = useAmount();
  const { month, currency } = data;
  if (month.forecast === null) return null;
  return <div className="xs faint trunc">{t('dashboards.widget.costs.month', { spent: amount(month.toDate, currency), forecast: amount(month.forecast, currency) })}</div>;
}

export function BudgetWidget({ widget, project, range }: { widget: WidgetOf<'budget'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const amount = useAmount();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.found) return <Missing />;
  const tone = data.share >= 1 ? 'crit' : data.share >= 0.8 || (data.forecastShare ?? 0) >= 1 ? 'warn' : 'ok';
  return (
    <WidgetLink href={`/p/${project.slug}/costs?tab=budgets`} className="widget-stack">
      <div className="row spread">
        <b className="trunc small">{widget.title ? data.name : ''}</b>
        <span className="xs faint">{data.month}</span>
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
        <span className="stat-value num">{amount(data.spent, data.currency)}</span>
        <span className="small faint">/ {amount(data.amount, data.currency)}</span>
      </div>
      <Meter ratio={data.share} tone={tone} />
      <div className="xs faint">
        {data.forecast === null ? t('dashboards.widget.budget.noForecast') : t('dashboards.widget.budget.forecast', { amount: amount(data.forecast, data.currency), share: format.percent(data.forecastShare, 0) })}
      </div>
    </WidgetLink>
  );
}
