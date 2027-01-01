'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { BoardPeriod, SeriesRequest, Widget, WidgetOf } from '@/core/dashboards/model';
import { isDashboardWindow, widgetQueryOf, widgetQueryParams } from '@/core/dashboards/model';
import { formatMoney } from '@/core/format/units';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { FetchError, fetchJson } from '@/shared/lib/fetcher';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import type { WidgetSeries } from '@/services/dashboards/measures';
import type { WidgetData } from '@/services/dashboards/widgets';
import type { ListTooling } from './table-tools';
import { sharedWidgetUrl, useWidgetSource } from './widget-source';

const LIVE_MS = 30_000;
const SLOW_MS = 300_000;
const SLOW_KINDS: ReadonlySet<string> = new Set<WidgetData['kind']>(['oncall', 'security', 'certificates', 'costs']);
const RANGED_KINDS: ReadonlySet<string> = new Set<WidgetData['kind']>(['ranking', 'states']);

export interface WidgetProject {
  id: string;
  slug: string;
}

export function Quiet({ children, detail, icon = 'info' }: { children: ReactNode; detail?: string; icon?: IconName }) {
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

function reasonOf(error: unknown): MessageKey {
  if (!(error instanceof FetchError)) return 'dashboards.widget.failed';
  try {
    const { error: key } = JSON.parse(error.message) as { error?: unknown };
    if (typeof key === 'string' && hasKey(key)) return key as MessageKey;
  } catch {
    if (error.status === 401 || error.status === 403) return 'dashboards.widget.noAccess';
  }
  return 'dashboards.widget.failed';
}

/** Why a widget shows nothing: the reason the server gave, or that reading it failed. */
export function Failed({ error }: { error: unknown }) {
  const t = useTranslator();
  const reason = reasonOf(error);
  return <Quiet icon={reason === 'dashboards.widget.noAccess' ? 'lock' : 'alert'}>{t(reason)}</Quiet>;
}

export function Missing() {
  const t = useTranslator();
  return <Quiet icon="alert">{t('dashboards.widget.missing')}</Quiet>;
}

/** A link into the console; on a shared board, whose readers cannot open the console, only its content. */
export function WidgetLink({ href, className, title, optional, children }: { href: string; className?: string; title?: string; optional?: boolean; children: ReactNode }) {
  const { share } = useWidgetSource();
  if (share) return optional ? null : <div className={className} title={title}>{children}</div>;
  return (
    <Link href={href} className={className} title={title}>
      {children}
    </Link>
  );
}

function setPeriod(params: URLSearchParams, range: BoardPeriod, preset: boolean): URLSearchParams {
  if (isDashboardWindow(range)) {
    params.set('from', String(range.from));
    params.set('to', String(range.to));
  } else if (preset) params.set('range', range);
  return params;
}

function seriesUrl({ resourceId, keys, compare, days }: SeriesRequest, range: BoardPeriod): string {
  const params = new URLSearchParams(keys.map((key) => ['key', key]));
  if (compare) params.set('compare', '1');
  if (days !== null) params.set('days', String(days));
  return `/api/resources/${encodeURIComponent(resourceId)}/series?${setPeriod(params, range, true).toString()}`;
}

/** Reads what a widget shows; a set of rows that does not depend on the chosen range is read once for all of them. */
export function useWidgetData<K extends WidgetData['kind']>(project: WidgetProject, shown: WidgetOf<K>, range: BoardPeriod) {
  const { share } = useWidgetSource();
  const widget: Widget = shown;
  const query = widgetQueryOf(widget);
  const url = !query ? null : share ? sharedWidgetUrl(share, widget.id, range) : `/api/projects/${project.id}/widgets?${setPeriod(widgetQueryParams(query), range, RANGED_KINDS.has(widget.kind)).toString()}`;
  const result = useSWR<Extract<WidgetData, { kind: K }> | { kind: 'data'; data: Extract<WidgetData, { kind: K }> }>(url, fetchJson, { refreshInterval: SLOW_KINDS.has(widget.kind) ? SLOW_MS : LIVE_MS, keepPreviousData: true });
  const data = result.data && 'data' in result.data && result.data.kind === 'data' ? result.data.data : (result.data as Extract<WidgetData, { kind: K }> | undefined);
  return { data, error: result.error as unknown };
}

export function useSeries(widgetId: string, request: SeriesRequest, range: BoardPeriod) {
  const { share } = useWidgetSource();
  const result = useSWR<WidgetSeries | { kind: 'series'; series: WidgetSeries }>(share ? sharedWidgetUrl(share, widgetId, range) : seriesUrl(request, range), fetchJson, { refreshInterval: request.days === null ? LIVE_MS : SLOW_MS, keepPreviousData: true });
  const data = result.data && 'kind' in result.data && result.data.kind === 'series' ? result.data.series : (result.data as WidgetSeries | undefined);
  return { data, error: result.error as unknown };
}

export function Listed<T>({ list, more, children }: { list: ListTooling<T>; more?: ReactNode; children: ReactNode }) {
  const t = useTranslator();
  return (
    <div className="widget-listed">
      {list.bar}
      {list.rows.length ? (
        <div className="widget-list">
          {children}
          {more}
        </div>
      ) : (
        <Quiet icon="search">{t('dashboards.table.noneList')}</Quiet>
      )}
      {list.pager}
    </div>
  );
}

export function useAmount(): (value: number | null, currency: string) => string {
  const locale = useNumberLocale();
  return (value, currency) => formatMoney(value, currency, locale);
}
