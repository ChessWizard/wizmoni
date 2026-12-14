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

function Bars({ days }: { days: DayBar[] }) {
  const t = useTranslator();
  const format = useFormat();
  const label = useDayLabel();
  return (
    <div className="status-bars" role="img" aria-label={t('statusPage.barsLabel', { days: days.length })}>
      {days.map((day) => {
        const text = [label(day.day), day.uptime === null ? t('statusPage.noData') : t('statusPage.uptimeValue', { value: format.percent(day.uptime, 2) }), day.incidents ? t('statusPage.incidentsOnDay', { count: day.incidents }) : null].filter(Boolean).join(' · ');
        return <span key={day.day} className={cn('status-bar', `lvl-${day.level ?? 'none'}`)} title={text} />;
      })}
    </div>
  );
}

function incidentTitle(incident: PublicIncident, t: ReturnType<typeof useTranslator>): string {
  if (incident.title) return incident.title;
  if (incident.notice) return t('statusPage.noticeUntitled');
  return incident.components.length ? `${t(`statusPage.level.${incident.level}` as MessageKey)} · ${incident.components.join(', ')}` : t('statusPage.incidentUntitled');
}

function Uptime({ value, digits }: { value: number | null; digits: number }) {
  const t = useTranslator();
  const format = useFormat();
  return <span className="xs faint num">{value === null ? t('statusPage.noData') : t('statusPage.uptimeValue', { value: format.percent(value, digits) })}</span>;
}

function ComponentRow({ component, layout, uptimeDays }: { component: PublicComponent; layout: PublicStatus['layout']; uptimeDays: number }) {
  const t = useTranslator();
  const format = useFormat();
  if (layout === 'compact') {
    return (
      <div className="status-component is-compact row">
        <span className="grow trunc">
          <b>{component.name}</b>
          {component.description ? <span className="xs faint"> · {component.description}</span> : null}
        </span>
        <Uptime value={component.uptime} digits={2} />
        <LevelText level={component.level} />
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
        <Bars days={component.days.slice(-MOBILE_DAYS)} />
        <div className="row xs faint">
          <span className="grow">{t('statusPage.daysAgo', { days: Math.min(MOBILE_DAYS, uptimeDays) })}</span>
          <Uptime value={component.uptime} digits={2} />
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
      <Bars days={component.days} />
      <div className="row xs faint status-axis">
        <span className="status-axis-from">{t('statusPage.daysAgo', { days: uptimeDays })}</span>
        <span className="status-axis-from-short">{t('statusPage.daysAgo', { days: Math.min(MOBILE_DAYS, uptimeDays) })}</span>
        <span className="grow status-axis-line" />
        <span>{component.uptime === null ? t('statusPage.noData') : t('statusPage.uptimeValue', { value: format.percent(component.uptime, 3) })}</span>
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
            <b>{t(`statusPage.banner.${status.level}` as MessageKey)}</b>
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
          <div className="row wrap xs faint status-legend">
            {(['operational', 'degraded', 'partial', 'major', 'maintenance'] as StatusLevel[]).map((level) => (
              <span key={level} className="row" style={{ gap: 6 }}>
                <span className={cn('status-bar is-key', `lvl-${level}`)} aria-hidden="true" />
                {t(`statusPage.level.${level}` as MessageKey)}
              </span>
            ))}
            <span className="row" style={{ gap: 6 }}>
              <span className="status-bar is-key lvl-none" aria-hidden="true" />
              {t('statusPage.noData')}
            </span>
          </div>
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
