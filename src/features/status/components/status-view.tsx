'use client';

import { useRouter } from 'next/navigation';
import type { CSSProperties } from 'react';
import { useEffect } from 'react';
import type { DayBar, StatusLevel } from '@/core/status/model';
import type { PublicComponent, PublicIncident, PublicMaintenance, PublicStatus } from '@/services/status/page';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { LanguageSwitch } from '@/features/shell/components/language-switch';

const REFRESH_MS = 60_000;
const MOBILE_DAYS = 30;
const LEGEND: StatusLevel[] = ['operational', 'degraded', 'partial', 'major', 'maintenance'];

const LEVEL_ICON: Record<StatusLevel, IconName> = {
  operational: 'check',
  maintenance: 'settings',
  degraded: 'alert',
  partial: 'alert',
  major: 'x',
};

function LevelText({ level }: { level: StatusLevel }) {
  const t = useTranslator();
  return (
    <span className={cn('status-level', `lvl-${level}`)}>
      <span className="status-dot" aria-hidden="true" />
      {t(`statusPage.level.${level}` as MessageKey)}
    </span>
  );
}

function useDayLabel() {
  const locale = useLocale();
  return (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' });
}

function Bars({ days, measured }: { days: DayBar[]; measured: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const label = useDayLabel();
  const last = days.at(-1)?.day;
  return (
    <div className={cn('status-bars', !measured && 'is-unmeasured')} role="img" aria-label={t(measured ? 'statusPage.barsLabel' : 'statusPage.barsLabelUnmeasured', { days: days.length })}>
      {days.map((day) => {
        const value = !measured ? t('statusPage.notMeasured') : day.uptime === null ? t('statusPage.noData') : t('statusPage.uptimeValue', { value: format.percent(day.uptime, 2) });
        const coverage = measured && day.uptime !== null && day.coverage !== null && day.coverage !== undefined && day.coverage < 1 ? t('statusPage.coverage', { value: format.percent(day.coverage, 0) }) : null;
        const text = [
          t('statusPage.dayUtc', { day: label(day.day) }),
          day.day === last ? t('statusPage.todaySoFar') : null,
          value,
          coverage,
          day.incidents ? t('statusPage.incidentsOnDay', { count: day.incidents }) : null,
        ]
          .filter(Boolean)
          .join(' · ');
        return <span key={day.day} className={cn('status-bar', `lvl-${day.level ?? 'none'}`, !measured && day.level === null && 'is-unmeasured')} title={text} />;
      })}
    </div>
  );
}

function Reason({ component }: { component: PublicComponent }) {
  const t = useTranslator();
  const format = useFormat();
  if (component.level === 'operational' || !component.reason) return null;
  const since = component.since !== null && component.reason !== 'incident' && component.reason !== 'maintenance' ? t('statusPage.sinceAgo', { ago: format.ago(component.since) }) : null;
  return (
    <div className={cn('status-reason xs', `lvl-${component.level}`)}>
      {t(`statusPage.reason.${component.reason}` as MessageKey)}
      {since ? <span className="faint"> · {since}</span> : null}
    </div>
  );
}

function incidentTitle(incident: PublicIncident, t: ReturnType<typeof useTranslator>): string {
  if (incident.title) return incident.title;
  if (incident.notice) return t('statusPage.noticeUntitled');
  return incident.components.length ? `${t(`statusPage.level.${incident.level}` as MessageKey)} · ${incident.components.join(', ')}` : t('statusPage.incidentUntitled');
}

function uptimeText(component: PublicComponent, total: number, digits: number, t: ReturnType<typeof useTranslator>, format: ReturnType<typeof useFormat>): string {
  if (!component.measured) return t('statusPage.notMeasured');
  if (component.uptime === null) return t('statusPage.noData');
  const value = format.percent(component.uptime, digits);
  return component.measuredDays < total ? t('statusPage.uptimeOver', { value, days: component.measuredDays }) : t('statusPage.uptimeValue', { value });
}

function Uptime({ component, total, digits }: { component: PublicComponent; total: number; digits: number }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <span className="xs faint num" title={component.measured ? undefined : t('statusPage.notMeasuredHint')}>
      {uptimeText(component, total, digits, t, format)}
    </span>
  );
}

function ComponentRow({ component, layout, uptimeDays }: { component: PublicComponent; layout: PublicStatus['layout']; uptimeDays: number }) {
  const t = useTranslator();
  const format = useFormat();
  if (layout === 'compact') {
    return (
      <div className="status-component is-compact">
        <div className="row">
          <span className="grow trunc">
            <b>{component.name}</b>
            {component.description ? <span className="xs faint"> · {component.description}</span> : null}
          </span>
          <Uptime component={component} total={uptimeDays} digits={2} />
          <LevelText level={component.level} />
        </div>
        <Reason component={component} />
      </div>
    );
  }
  if (layout === 'cards') {
    return (
      <div className={cn('status-component is-card', `lvl-${component.level}`)}>
        <div className="row" style={{ gap: 8 }}>
          <b className="grow trunc">{component.name}</b>
          <LevelText level={component.level} />
        </div>
        {component.description ? <div className="xs faint">{component.description}</div> : null}
        <Reason component={component} />
        <Bars days={component.days.slice(-MOBILE_DAYS)} measured={component.measured} />
        <div className="row xs faint">
          <span className="grow">{t('statusPage.daysAgo', { days: Math.min(MOBILE_DAYS, uptimeDays) })}</span>
          <Uptime component={component} total={uptimeDays} digits={2} />
        </div>
      </div>
    );
  }
  return (
    <div className="status-component">
      <div className="row wrap" style={{ gap: 8 }}>
        <span className="grow">
          <b>{component.name}</b>
          {component.description ? <span className="xs faint"> · {component.description}</span> : null}
        </span>
        <LevelText level={component.level} />
      </div>
      <Reason component={component} />
      <Bars days={component.days} measured={component.measured} />
      <div className="row xs faint status-axis">
        <span className="status-axis-from">{t('statusPage.daysAgo', { days: uptimeDays })}</span>
        <span className="status-axis-from-short">{t('statusPage.daysAgo', { days: Math.min(MOBILE_DAYS, uptimeDays) })}</span>
        <span className="grow status-axis-line" />
        <span title={component.measured ? undefined : t('statusPage.notMeasuredHint')}>{uptimeText(component, uptimeDays, 3, t, format)}</span>
        <span className="grow status-axis-line" />
        <span>{t('statusPage.today')}</span>
      </div>
    </div>
  );
}

function Updates({ incident }: { incident: PublicIncident }) {
  const t = useTranslator();
  const format = useFormat();
  if (!incident.updates.length) return null;
  return (
    <ol className="status-updates">
      {incident.updates.map((update, index) => (
        <li key={`${update.at}-${index}`}>
          <div className="row wrap" style={{ gap: 8 }}>
            {update.status ? <b>{hasKey(`incident.updateStatus.${update.status}`) ? t(`incident.updateStatus.${update.status}` as MessageKey) : update.status}</b> : null}
            <span className="xs faint">{format.dateTime(update.at)}</span>
          </div>
          <p className="small">{update.text}</p>
        </li>
      ))}
    </ol>
  );
}

function IncidentCard({ incident, active }: { incident: PublicIncident; active: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <article id={`incident-${incident.id}`} className={cn('panel status-incident', active && (incident.notice ? 'is-notice' : `lvl-${incident.level}`))}>
      <header className="row wrap" style={{ gap: 8 }}>
        {incident.notice ? <Icon name="info" size={15} /> : null}
        <b className="grow">{incidentTitle(incident, t)}</b>
        {incident.notice && incident.status !== 'resolved' ? (
          <span className="status-chip is-notice">{t('statusPage.notice')}</span>
        ) : (
          <span className={cn('status-chip', `is-${incident.status}`)}>{t(`statusPage.incident.${incident.status}` as MessageKey)}</span>
        )}
      </header>
      <div className="xs faint">
        {incident.resolvedAt
          ? t('statusPage.incidentSpan', { from: format.dateTime(incident.startedAt), to: format.dateTime(incident.resolvedAt) })
          : t('statusPage.incidentSince', { from: format.dateTime(incident.startedAt), ago: format.ago(incident.startedAt) })}
      </div>
      {incident.components.length ? <div className="xs muted">{t('statusPage.affects', { components: incident.components.join(', ') })}</div> : null}
      <Updates incident={incident} />
    </article>
  );
}

function MaintenanceCard({ item }: { item: PublicMaintenance }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <article className={cn('panel status-incident', item.active && 'lvl-maintenance')}>
      <header className="row wrap" style={{ gap: 8 }}>
        <Icon name="settings" size={15} />
        <b className="grow">{item.name}</b>
        <span className={cn('status-chip', item.active ? 'is-maintenance' : 'is-scheduled')}>{item.active ? t('statusPage.maintenanceNow') : t('statusPage.maintenanceScheduled')}</span>
      </header>
      <div className="xs faint">{t('statusPage.incidentSpan', { from: format.dateTime(item.from), to: format.dateTime(item.to) })}</div>
      {item.components.length ? <div className="xs muted">{t('statusPage.affects', { components: item.components.join(', ') })}</div> : <div className="xs muted">{t('statusPage.affectsAll')}</div>}
      {item.description ? <p className="small">{item.description}</p> : null}
    </article>
  );
}

export function StatusView({ status, brandName, feedHref, jsonHref, preview = false }: { status: PublicStatus; brandName: string; feedHref: string; jsonHref: string; preview?: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const router = useRouter();

  useEffect(() => {
    if (preview) return;
    const timer = window.setInterval(() => router.refresh(), REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [router, preview]);

  const maintenanceNow = status.maintenance.filter((item) => item.active);
  const upcoming = status.maintenance.filter((item) => !item.active);
  const grouped = status.groups.length > 1 || status.groups.some((group) => group.name);
  const notices = status.active.filter((incident) => incident.notice);
  const incidents = status.active.filter((incident) => !incident.notice);
  const style = status.accent ? ({ '--accent': status.accent } as CSSProperties) : undefined;
  const affected = status.groups.flatMap((group) => group.components).filter((component) => component.level !== 'operational').map((component) => component.name);
  const banner = status.level === 'degraded' && status.reason ? (`statusPage.banner.degraded${status.reason === 'slow' ? 'Slow' : 'Errors'}` as MessageKey) : (`statusPage.banner.${status.level}` as MessageKey);
  const unmeasured = status.groups.some((group) => group.components.some((component) => !component.measured));

  return (
    <div className={cn('sp-root', preview && 'is-preview')} data-sp-theme={status.theme} data-sp-layout={status.layout} style={style}>
      <main className="status-page">
        <div className="status-top row">
          <span className="grow" />
          {preview ? null : <LanguageSwitch />}
        </div>
        <header className="status-head">
          <h1>{status.title}</h1>
          {status.description ? <p className="muted">{status.description}</p> : null}
        </header>

        <section className={cn('status-banner', `lvl-${status.level}`)} aria-live="polite">
          <Icon name={LEVEL_ICON[status.level]} size={22} />
          <div className="grow">
            <b>{t(banner)}</b>
            {affected.length && status.level !== 'operational' ? <div className="small">{t('statusPage.bannerAffected', { components: affected.join(', ') })}</div> : null}
            <div className="xs">{t('statusPage.updated', { ago: format.ago(status.updatedAt) })}</div>
          </div>
        </section>

        {notices.length ? (
          <section className="stack" aria-labelledby="status-notices">
            <h2 id="status-notices" className="status-section-title">
              {t('statusPage.notices')}
            </h2>
            {notices.map((incident) => (
              <IncidentCard key={incident.id} incident={incident} active />
            ))}
          </section>
        ) : null}

        {incidents.length ? (
          <section className="stack" aria-labelledby="status-active">
            <h2 id="status-active" className="status-section-title">
              {t('statusPage.activeIncidents')}
            </h2>
            {incidents.map((incident) => (
              <IncidentCard key={incident.id} incident={incident} active />
            ))}
          </section>
        ) : null}

        {maintenanceNow.length ? (
          <section className="stack" aria-labelledby="status-maintenance-now">
            <h2 id="status-maintenance-now" className="status-section-title">
              {t('statusPage.maintenanceNow')}
            </h2>
            {maintenanceNow.map((item) => (
              <MaintenanceCard key={item.id} item={item} />
            ))}
          </section>
        ) : null}

        <section className="panel status-components" aria-labelledby="status-components">
          <div className="row spread wrap">
            <h2 id="status-components" className="status-section-title">
              {t('statusPage.components')}
            </h2>
            <span className="xs faint">{t('statusPage.uptimeWindow', { days: status.uptimeDays })}</span>
          </div>
          {status.groups.map((group, index) => (
            <div key={`${group.name}-${index}`} className="status-group">
              {grouped ? (
                <div className="status-group-head row">
                  <b className="grow">{group.name || t('statusPage.otherGroup')}</b>
                  <LevelText level={group.level} />
                </div>
              ) : null}
              <div className={cn('status-group-items', status.layout === 'cards' && 'is-cards')}>
                {group.components.map((component) => (
                  <ComponentRow key={component.id} component={component} layout={status.layout} uptimeDays={status.uptimeDays} />
                ))}
              </div>
            </div>
          ))}
          <ul className="xs status-legend status-legend-list" aria-label={t('statusPage.legend')}>
            {LEGEND.map((level) => (
              <li key={level}>
                <span className={cn('status-bar is-key', `lvl-${level}`)} aria-hidden="true" />
                <b>{t(`statusPage.level.${level}` as MessageKey)}</b>
                <span className="faint">{t(`statusPage.levelHint.${level}` as MessageKey)}</span>
              </li>
            ))}
            <li>
              <span className="status-bar is-key lvl-none" aria-hidden="true" />
              <b>{t('statusPage.noData')}</b>
              <span className="faint">{t('statusPage.noDataHint')}</span>
            </li>
            {unmeasured ? (
              <li>
                <span className="status-bar is-key lvl-none is-unmeasured" aria-hidden="true" />
                <b>{t('statusPage.notMeasured')}</b>
                <span className="faint">{t('statusPage.notMeasuredHint')}</span>
              </li>
            ) : null}
            <li className="status-legend-note faint">{t('statusPage.barsUtc')}</li>
          </ul>
        </section>

        {upcoming.length ? (
          <section className="stack" aria-labelledby="status-upcoming">
            <h2 id="status-upcoming" className="status-section-title">
              {t('statusPage.upcomingMaintenance')}
            </h2>
            {upcoming.map((item) => (
              <MaintenanceCard key={item.id} item={item} />
            ))}
          </section>
        ) : null}

        <section className="stack" aria-labelledby="status-past">
          <h2 id="status-past" className="status-section-title">
            {t('statusPage.pastIncidents', { days: status.historyDays })}
          </h2>
          {status.past.length ? status.past.map((incident) => <IncidentCard key={incident.id} incident={incident} active={false} />) : <div className="panel empty small">{t('statusPage.noPast', { days: status.historyDays })}</div>}
        </section>

        <footer className="status-foot row wrap xs faint">
          <a href={preview ? undefined : feedHref} className="row" style={{ gap: 6 }}>
            <Icon name="signal" size={14} />
            {t('statusPage.subscribeFeed')}
          </a>
          <a href={preview ? undefined : jsonHref} className="row" style={{ gap: 6 }}>
            <Icon name="code" size={14} />
            JSON
          </a>
          <span className="grow" />
          <span>{t('statusPage.poweredBy', { name: brandName })}</span>
        </footer>
      </main>
    </div>
  );
}
