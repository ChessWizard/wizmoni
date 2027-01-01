'use client';

import type { BoardPeriod, WidgetOf } from '@/core/dashboards/model';
import { isDashboardWindow } from '@/core/dashboards/model';
import type { CheckStatus } from '@/core/delivery/regression';
import { deployLabel } from '@/core/deploys/model';
import { StateChip } from '@/features/delivery/components/delivery-parts';
import { IncidentStatusChip, incidentTitle } from '@/features/incidents/components/shared';
import { translateDynamic } from '@/shared/i18n/translate';
import { useLocale, useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import type { Tone } from '@/shared/ui/primitives';
import { Chip } from '@/shared/ui/primitives';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import type { PipelinesData } from '@/services/dashboards/records';
import type { IncidentsData } from '@/services/dashboards/widgets';
import { useListTools } from './table-tools';
import type { WidgetProject } from './widget-parts';
import { Failed, Listed, Quiet, WidgetLink, useWidgetData } from './widget-parts';

export function IncidentsWidget({ widget, project, range }: { widget: WidgetOf<'incidents'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  const titleOf = (item: IncidentsData['items'][number]) => incidentTitle(locale, item).replace(/^#\d+\s*/, '');
  const list = useListTools(data?.items ?? [], (item) => `#${item.number} ${titleOf(item)} ${translateDynamic(locale, `incident.status.${item.status}`, {}, item.status)} ${t(`severity.${item.severity}`)} ${item.owner ?? ''}`, { search: widget.search, paging: widget.paging, size: widget.limit });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  const counts = <div className="xs faint">{data.period ? t('dashboards.widget.incidents.period', data.period) : t('dashboards.widget.incidents.counts', { open: data.open, acknowledged: data.acknowledged })}</div>;
  if (!data.items.length) {
    return (
      <div className="widget-listed">
        {counts}
        <Quiet>{t(data.period ? 'dashboards.widget.incidents.nonePeriod' : widget.scope === 'active' ? 'dashboards.widget.incidents.none' : 'dashboards.widget.incidents.noneRecent')}</Quiet>
      </div>
    );
  }
  return (
    <div className="widget-listed">
      {counts}
      <Listed list={list}>
        {list.rows.map((item) => (
          <WidgetLink key={item.id} href={`/p/${project.slug}/incidents/${item.number}`} className="widget-row">
            <span className={`sev-bar ${item.severity}`} />
            <span className="grow trunc small">
              <b>#{item.number}</b> {titleOf(item)}
            </span>
            <IncidentStatusChip status={item.status} />
            <span className="xs faint">{format.ago(item.startedAt)}</span>
          </WidgetLink>
        ))}
      </Listed>
    </div>
  );
}

export function OnCallWidget({ widget, project, range }: { widget: WidgetOf<'oncall'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useNumberLocale();
  const zone = useTimeZone();
  const { data, error } = useWidgetData(project, widget, range);
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={3} />;
  if (!data.items.length) return <Quiet icon="phone">{t('dashboards.widget.oncall.none')}</Quiet>;
  const moment = (at: number) => new Date(at).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone });
  return (
    <div className="widget-list">
      {data.items.map((item) => (
        <WidgetLink key={item.id} href={`/p/${project.slug}/incidents?tab=oncall`} className="duty-row">
          <span className={item.now ? 'duty-mark' : 'duty-mark is-empty'} aria-hidden="true">
            {item.now ? [...item.now.name.trim()][0]?.toLocaleUpperCase(locale) : <Icon name="alert" size={14} />}
          </span>
          <span className="duty-body">
            <span className="trunc small">
              <b>{item.now ? item.now.name : t('dashboards.widget.oncall.nobody')}</b>
              <span className="xs faint"> · {item.name}</span>
            </span>
            <span className="xs faint trunc">
              {[
                item.now?.until ? t('dashboards.widget.oncall.until', { when: moment(item.now.until) }) : null,
                item.now?.override ? t('dashboards.widget.oncall.override') : null,
                item.next ? item.now ? t('dashboards.widget.oncall.next', { name: item.next.name }) : t('dashboards.widget.oncall.from', { name: item.next.name, when: moment(item.next.from) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        </WidgetLink>
      ))}
    </div>
  );
}

const CHECK_TONE: Record<CheckStatus, Tone> = { ok: 'ok', regressed: 'crit', suspect: 'warn', recovered: 'info', nodata: 'muted', superseded: 'muted', inconclusive: 'muted' };

export function DeploysWidget({ widget, project, range }: { widget: WidgetOf<'deploys'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  const list = useListTools(data?.items ?? [], (item) => [item.resourceName, deployLabel(item), item.revision, item.image, item.description, item.author, item.check ? t(`delivery.watch.status.${item.check.status}`) : ''].filter(Boolean).join(' '), { search: widget.search, paging: widget.paging, size: widget.limit });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  if (!data.items.length) return <Quiet icon="rocket">{t(isDashboardWindow(range) ? 'dashboards.widget.deploys.nonePeriod' : 'dashboards.widget.deploys.none')}</Quiet>;
  return (
    <Listed list={list}>
      {list.rows.map((item) => (
        <WidgetLink key={item.id} href={item.resourceId ? `/p/${project.slug}/resources/${item.resourceId}` : `/p/${project.slug}/reliability?tab=deploys`} className="widget-row">
          <Icon name="rocket" size={14} className="faint" />
          <span className="grow trunc small">
            <b>{deployLabel(item)}</b>
            <span className="xs faint"> · {[item.resourceName ?? t('dashboards.widget.findings.project'), translateDynamic(locale, `deploy.source.${item.source}`, {}, item.source), item.author].filter(Boolean).join(' · ')}</span>
          </span>
          {item.check ? <Chip tone={CHECK_TONE[item.check.status]}>{t(`delivery.watch.status.${item.check.status}`)}</Chip> : null}
          <span className="xs faint">{t('dashboards.query.ago', { ago: format.ago(item.at) })}</span>
        </WidgetLink>
      ))}
    </Listed>
  );
}

export function PipelinesWidget({ widget, project, range }: { widget: WidgetOf<'pipelines'>; project: WidgetProject; range: BoardPeriod }) {
  const t = useTranslator();
  const format = useFormat();
  const { data, error } = useWidgetData(project, widget, range);
  const nameOf = (item: PipelinesData['items'][number]) => item.workflow || item.title || item.repository;
  const list = useListTools(data?.items ?? [], (item) => [item.workflow, item.title, `#${item.number}`, item.branch, item.repository, t(`delivery.state.${item.state}`)].filter(Boolean).join(' '), { search: widget.search, paging: widget.paging, size: widget.limit });
  if (error && !data) return <Failed error={error} />;
  if (!data) return <InlineSkeleton lines={4} />;
  const { stats } = data;
  const summary =
    stats && stats.runs
      ? [
          t('dashboards.widget.pipelines.runs', { count: stats.runs }),
          stats.successPct === null ? null : t('dashboards.widget.pipelines.success', { share: format.percent(stats.successPct / 100, 0) }),
          stats.medianMs === null ? null : t('dashboards.widget.pipelines.median', { time: format.duration(stats.medianMs / 1000) }),
          stats.deploys ? t('dashboards.widget.pipelines.deploys', { count: stats.deploys }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : null;
  return (
    <div className="widget-listed">
      {summary ? <div className="xs faint trunc">{summary}</div> : null}
      {data.items.length ? (
        <Listed list={list}>
          {list.rows.map((item) => (
            <WidgetLink key={item.id} href={`/p/${project.slug}/delivery?run=${item.id}`} className="widget-row">
              <StateChip state={item.state} />
              <span className="grow trunc small">
                <b>{nameOf(item)}</b>
                <span className="xs faint"> · {[`#${item.number}`, item.branch, item.repository, item.durationMs === null || item.finishedAt === null ? null : t('dashboards.widget.pipelines.took', { time: format.duration(item.durationMs / 1000) })].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="xs faint">{t('dashboards.query.ago', { ago: format.ago(item.startedAt) })}</span>
            </WidgetLink>
          ))}
        </Listed>
      ) : (
        <Quiet>{t(isDashboardWindow(range) ? 'dashboards.widget.pipelines.nonePeriod' : 'dashboards.widget.pipelines.none')}</Quiet>
      )}
    </div>
  );
}
