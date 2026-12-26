'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState, useTransition } from 'react';
import useSWR from 'swr';
import type { CostGranularity, CostGroup, CostGroupRow, CostMetric, CostRange } from '@/core/costs/query';
import { COST_GROUPS, COST_RANGES, costQueryParams, OTHER, UNASSIGNED } from '@/core/costs/query';
import { useAllowed } from '@/features/access/components/access-provider';
import type { MessageKey } from '@/shared/i18n/translate';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { SERIES_COLORS, Sparkline, StackedBars } from '@/shared/ui/charts';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip, Empty, Notice, PageHead, Panel, Trail } from '@/shared/ui/primitives';
import { ResourceMark } from '@/shared/ui/tech-logos';
import type { CostPayload } from '@/services/costs/read';
import type { PickableResource } from '@/features/costs/components/resource-picker';
import { ResourcePicker } from '@/features/costs/components/resource-picker';
import { assignCostAction } from '../actions';
import { BodySkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';

export type CostsScope = { type: 'project' } | { type: 'resource'; resourceId: string; name: string };

export interface CostsInitial {
  range: CostRange;
  from: string;
  to: string;
  granularity: CostGranularity | null;
  group: CostGroup;
  metric: CostMetric;
  resources: string[];
  service: string;
}

export function useMoney(currency: string) {
  const locale = useNumberLocale();
  return useMemo(() => {
    const full = new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 2 });
    const short = new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 });
    return { full: (value: number) => full.format(value), short: (value: number) => (Math.abs(value) >= 10_000 ? short.format(value) : full.format(value)) };
  }, [locale, currency]);
}

function bucketLabel(start: string, granularity: CostGranularity, locale: string): string {
  const date = new Date(`${start}T00:00:00Z`);
  if (granularity === 'month') return date.toLocaleDateString(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' });
  return date.toLocaleDateString(locale, { day: '2-digit', month: 'short', timeZone: 'UTC' });
}

function ChangeChip({ change }: { change: number | null }) {
  const format = useFormat();
  if (change === null) return <span className="faint xs">—</span>;
  const tone = change > 0.1 ? 'crit' : change > 0.02 ? 'warn' : change < -0.02 ? 'ok' : 'muted';
  return <Chip tone={tone}>{`${change > 0 ? '+' : ''}${format.percent(change, 0)}`}</Chip>;
}

export function CostsScreen({
  projectId,
  slug,
  scope,
  initial,
  resources,
  embedded = false,
  children,
}: {
  projectId: string;
  slug: string;
  scope: CostsScope;
  initial: CostsInitial;
  resources: PickableResource[];
  embedded?: boolean;
  children?: ReactNode;
}) {
  const allowed = useAllowed();
  const t = useTranslator();
  const locale = useLocale();
  const numberLocale = useNumberLocale();
  const format = useFormat();
  const [range, setRange] = useState<CostRange>(initial.range);
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [granularity, setGranularity] = useState<CostGranularity | null>(initial.granularity);
  const [group, setGroup] = useState<CostGroup>(initial.group);
  const [metric, setMetric] = useState<CostMetric>(initial.metric);
  const [picked, setPicked] = useState<string[]>(scope.type === 'resource' ? [scope.resourceId] : initial.resources);
  const [service, setService] = useState(initial.service);
  const [, start] = useTransition();

  const params = costQueryParams({ range, from, to, granularity: granularity ?? undefined, groupBy: group, metric, resources: picked, service });
  const query = params.toString();
  const key = `/api/projects/${projectId}/costs?${query}`;
  const { data, error, isLoading, mutate } = useSWR<CostPayload>(key, fetchJson, { keepPreviousData: true, refreshInterval: 300_000 });

  useEffect(() => {
    const shown = new URLSearchParams(query);
    if (scope.type === 'resource') shown.delete('r');
    const path = scope.type === 'resource' ? `/p/${slug}/resources/${scope.resourceId}/costs` : `/p/${slug}/costs`;
    window.history.replaceState(null, '', withBasePath(`${path}${shown.toString() ? `?${shown.toString()}` : ''}`));
  }, [query, scope, slug]);

  const report = data?.report ?? null;
  const money = useMoney(report?.currency ?? 'USD');
  const names = useMemo(() => new Map((data?.resources ?? []).map((item) => [item.id, item])), [data]);

  const labelOf = (row: Pick<CostGroupRow, 'key' | 'label' | 'kind'>): string => {
    if (row.key === UNASSIGNED) return t('costs.unassigned');
    if (row.key === OTHER) return t('costs.other');
    if (group === 'kind') return translateDynamic(locale, `kind.${row.key}`, undefined, row.key);
    return row.label;
  };

  const seriesRows = report ? report.series.map((seriesKey, index) => {
    const row = report.groups.find((item) => item.key === seriesKey);
    return { key: seriesKey, label: row ? labelOf(row) : seriesKey === OTHER ? t('costs.other') : seriesKey, color: seriesKey === OTHER ? 'var(--text-3)' : SERIES_COLORS[index % SERIES_COLORS.length] };
  }) : [];

  const drill = (row: Pick<CostGroupRow, 'key' | 'resourceId'>) => {
    if (row.key === OTHER) return;
    if (group === 'resource' && row.resourceId && scope.type === 'project') {
      setPicked([row.resourceId]);
      setGroup('service');
    } else if (group === 'service') {
      setService(row.key);
      setGroup('sku');
    }
  };

  const groups: CostGroup[] = scope.type === 'resource' ? COST_GROUPS.filter((item) => item !== 'resource' && item !== 'kind') : [...COST_GROUPS];
  const hasSources = (data?.sources.length ?? 0) > 0 || (data?.rates ?? 0) > 0;

  return (
    <div className={embedded ? 'stack-lg' : 'page'}>
      {embedded ? null : <PageHead eyebrow={<Trail steps={[{ label: t('nav.resources'), href: `/p/${slug}/resources` }]} />} title={scope.type === 'resource' ? scope.name : t('costs.title')} lede={t('costs.lede')} />}
      <Panel title={t('costs.query')} icon="filter">
        <div className="costs-controls">
          <div className="field">
            <label htmlFor="costs-range">{t('costs.range')}</label>
            <SelectBox id="costs-range" className="select" value={range} onChange={(event) => setRange(event.target.value as CostRange)}>
              {COST_RANGES.map((value) => (
                <option key={value} value={value}>
                  {t(`costs.range.${value}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </div>
          {range === 'custom' ? (
            <>
              <div className="field">
                <label htmlFor="costs-from">{t('costs.from')}</label>
                <input id="costs-from" className="input" type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="costs-to">{t('costs.to')}</label>
                <input id="costs-to" className="input" type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} />
              </div>
            </>
          ) : null}
          <div className="field">
            <span className="label">{t('costs.granularity')}</span>
            <Segmented<CostGranularity>
              value={granularity ?? report?.query.granularity ?? 'day'}
              onChange={setGranularity}
              options={(['day', 'week', 'month'] as const).map((value) => ({ value, label: t(`costs.granularity.${value}`) }))}
            />
          </div>
          <div className="field">
            <label htmlFor="costs-group">{t('costs.groupBy')}</label>
            <SelectBox id="costs-group" className="select" value={group} onChange={(event) => setGroup(event.target.value as CostGroup)}>
              {groups.map((value) => (
                <option key={value} value={value}>
                  {t(`costs.group.${value}` as MessageKey)}
                </option>
              ))}
            </SelectBox>
          </div>
          <div className="field">
            <label htmlFor="costs-metric">{t('costs.metric')}</label>
            <SelectBox id="costs-metric" className="select" value={metric} onChange={(event) => setMetric(event.target.value as CostMetric)}>
              <option value="net">{t('costs.metric.net')}</option>
              <option value="gross">{t('costs.metric.gross')}</option>
            </SelectBox>
          </div>
          {scope.type === 'project' ? (
            <div className="field costs-resources">
              <label htmlFor="costs-resources">{t('costs.picker.resources')}</label>
              <ResourcePicker id="costs-resources" resources={resources} value={picked} onChange={setPicked} />
            </div>
          ) : null}
        </div>
        <div className="row wrap" style={{ marginTop: 10 }}>
          {service ? (
            <button type="button" className="chip accent" onClick={() => setService('')}>
              {t('costs.serviceFilter', { service })}
              <Icon name="x" size={12} />
            </button>
          ) : null}
          {picked.length && scope.type === 'project' ? (
            <button type="button" className="chip accent" onClick={() => setPicked([])}>
              {t('costs.resourceFilter', { count: picked.length })}
              <Icon name="x" size={12} />
            </button>
          ) : null}
          <span className="grow" />
          {isLoading ? <Icon name="refresh" size={14} className="spin" /> : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => start(() => void mutate())}>
            <Icon name="refresh" size={14} />
            {t('costs.reload')}
          </button>
        </div>
      </Panel>

      {error ? <Notice tone="crit">{error instanceof Error ? error.message : String(error)}</Notice> : null}

      {report ? (
        <>
          {report.otherCurrencies.length ? <Notice tone="warn">{t('costs.otherCurrencies', { list: report.otherCurrencies.map((item) => `${item.currency} ${format.number(item.total, 2)}`).join(', ') })}</Notice> : null}
          <div className="grid cols-4">
            <div className="panel tile">
              <div className="tile-label">{t('costs.tile.total')}</div>
              <div className="tile-value">{money.short(report.total)}</div>
              <div className="tile-sub row" style={{ gap: 6 }}>
                <ChangeChip change={report.change} />
                <span>{t('costs.tile.vsPrevious', { value: money.short(report.previousTotal) })}</span>
              </div>
            </div>
            <div className="panel tile">
              <div className="tile-label">{t('costs.tile.perDay')}</div>
              <div className="tile-value">{money.short(report.perDay)}</div>
              <div className="tile-sub">{t('costs.tile.days', { days: report.days })}</div>
            </div>
            <div className="panel tile">
              <div className="tile-label">{t('costs.tile.month', { month: report.month.label })}</div>
              <div className="tile-value">{money.short(report.month.toDate)}</div>
              <div className="tile-sub">
                {report.month.forecast !== null ? t('costs.tile.forecast', { value: money.short(report.month.forecast), last: money.short(report.month.lastMonth) }) : t('costs.tile.noForecast')}
              </div>
            </div>
            <div className="panel tile">
              <div className="tile-label">{metric === 'net' ? t('costs.tile.credits') : t('costs.tile.unassigned')}</div>
              <div className="tile-value">{money.short(metric === 'net' ? report.credits : report.unassigned)}</div>
              <div className="tile-sub">
                {metric === 'net' ? t('costs.tile.gross', { value: money.short(report.gross) }) : t('costs.tile.unassignedSub', { share: format.percent(report.total ? report.unassigned / report.total : 0, 0) })}
              </div>
            </div>
          </div>

          <Panel
            title={t('costs.trend')}
            icon="activity"
            actions={
              <span className="xs faint">
                {report.lastDataDay ? t('costs.lastData', { day: report.lastDataDay }) : null}
                {report.origins.rate ? ` · ${t('costs.fromRates', { value: money.short(report.origins.rate) })}` : null}
              </span>
            }
          >
            <StackedBars
              buckets={report.buckets.map((bucket) => ({ ...bucket, label: bucketLabel(bucket.start, report.query.granularity, numberLocale) }))}
              series={seriesRows}
              format={(value) => money.short(value)}
              empty={hasSources ? t('costs.noData') : t('costs.noSources')}
              onSelect={(seriesKey) => {
                const row = report.groups.find((item) => item.key === seriesKey);
                if (row) drill(row);
              }}
            />
          </Panel>

          <Panel title={t('costs.breakdown', { by: t(`costs.group.${group}` as MessageKey) })} icon="columns">
            {report.groups.length ? (
              <div className="table-wrap">
                <table className="table compact costs-table">
                  <thead>
                    <tr>
                      <th>{t(`costs.group.${group}` as MessageKey)}</th>
                      <th className="num">{t('costs.col.total')}</th>
                      <th className="hide-sm">{t('costs.col.share')}</th>
                      <th className="num hide-sm">{t('costs.col.previous')}</th>
                      <th>{t('costs.col.change')}</th>
                      <th className="num hide-sm">{t('costs.col.perDay')}</th>
                      {group === 'sku' ? <th className="num hide-sm">{t('costs.col.usage')}</th> : null}
                      <th className="hide-md">{t('costs.col.trend')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.groups.slice(0, 100).map((row) => {
                      const resource = row.resourceId ? names.get(row.resourceId) : undefined;
                      const drillable = (group === 'resource' && row.resourceId && scope.type === 'project') || group === 'service';
                      return (
                        <tr key={row.key}>
                          <td>
                            <span className="row" style={{ gap: 6, minWidth: 0 }}>
                              {resource ? <ResourceMark kind={resource.kind} platform={null} size={13} /> : null}
                              {drillable ? (
                                <button type="button" className="link-btn truncate" onClick={() => drill(row)} title={t('costs.drill')}>
                                  {labelOf(row)}
                                </button>
                              ) : (
                                <span className="truncate">{labelOf(row)}</span>
                              )}
                              {resource ? (
                                <Link className="faint" href={`/p/${slug}/resources/${resource.id}/costs`} title={t('costs.openResource')}>
                                  <Icon name="external" size={12} />
                                </Link>
                              ) : null}
                            </span>
                            {row.credits ? <div className="xs faint">{t('costs.creditsRow', { value: money.short(row.credits) })}</div> : null}
                          </td>
                          <td className="num">{money.full(row.total)}</td>
                          <td className="hide-sm" style={{ minWidth: 110 }}>
                            <span className="share-bar" aria-hidden="true">
                              <span style={{ width: `${Math.max(1, row.share * 100)}%` }} />
                            </span>
                            <span className="xs faint">{format.percent(row.share, 1)}</span>
                          </td>
                          <td className="num hide-sm">{money.short(row.previous)}</td>
                          <td>
                            <ChangeChip change={row.change} />
                          </td>
                          <td className="num hide-sm">{money.short(row.perDay)}</td>
                          {group === 'sku' ? <td className="num hide-sm">{row.usage !== null ? `${format.number(row.usage, row.usage < 10 ? 2 : 0)} ${row.unit ?? ''}` : '—'}</td> : null}
                          <td className="hide-md">
                            <Sparkline values={row.daily} width={110} height={26} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty
                title={hasSources ? t('costs.noData') : t('costs.noSources')}
                body={hasSources ? t('costs.noDataBody') : t('costs.noSourcesBody')}
                action={
                  hasSources ? null : (
                    <Link href={`/p/${slug}/costs?tab=sources`} className="btn btn-sm">
                      <Icon name="cloud" size={14} />
                      {t('costs.goSources')}
                    </Link>
                  )
                }
              />
            )}
          </Panel>

          {report.anomalies.length ? (
            <Panel title={t('costs.anomalies')} icon="alert">
              <div className="stack">
                {report.anomalies.map((item) => (
                  <div key={item.day} className="row spread wrap">
                    <span className="mono small">{item.day}</span>
                    <span className="small">{t('costs.anomaly', { value: money.short(item.total), baseline: money.short(item.baseline), ratio: format.number(item.ratio, 1) })}</span>
                  </div>
                ))}
              </div>
            </Panel>
          ) : null}

          {scope.type === 'project' && data?.unassignedItems.length ? (
            <Panel title={t('costs.unassignedItems')} icon="link">
              <p className="small muted">{t('costs.unassignedHint')}</p>
              <div className="table-wrap">
                <table className="table compact">
                  <thead>
                    <tr>
                      <th>{t('costs.col.item')}</th>
                      <th className="hide-sm">{t('costs.group.service')}</th>
                      <th className="num">{t('costs.col.total')}</th>
                      {allowed('costs.rates') ? <th>{t('costs.col.assign')}</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {data.unassignedItems.map((item) => (
                      <tr key={item.key}>
                        <td>
                          <div className="truncate mono xs" title={item.key}>
                            {item.label}
                          </div>
                          <div className="xs faint">{item.account}</div>
                        </td>
                        <td className="hide-sm small">{item.service}</td>
                        <td className="num">{money.full(item.total)}</td>
                        {allowed('costs.rates') ? (
                          <td>
                            <SelectBox
                              className="select input-sm"
                              defaultValue=""
                              aria-label={t('costs.col.assign')}
                              onChange={(event) => {
                                const target = event.target.value;
                                if (!target) return;
                                start(async () => {
                                  await assignCostAction(projectId, item.key, target);
                                  await mutate();
                                });
                              }}
                            >
                              <option value="">{t('costs.assignTo')}</option>
                              {resources.map((resource) => (
                                <option key={resource.id} value={resource.id}>
                                  {resource.name}
                                </option>
                              ))}
                            </SelectBox>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}
        </>
      ) : !error ? (
        <BodySkeleton layout="chart" />
      ) : null}

      {children}
    </div>
  );
}
