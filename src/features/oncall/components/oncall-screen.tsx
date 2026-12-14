'use client';

import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import type { ReactNode } from 'react';
import useSWR from 'swr';
import type { OnCallAlert, OnCallIncident, OnCallPayload, OnCallProject, OnCallSilence } from '@/services/oncall/mobile';
import { translateDynamic } from '@/shared/i18n/translate';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { fetchJson } from '@/shared/lib/fetcher';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Segmented } from '@/shared/ui/interactive';
import { Chip } from '@/shared/ui/primitives';
import { SeverityChip } from '@/shared/ui/status';
import { LanguageSwitch } from '@/features/shell/components/language-switch';
import { acknowledgeIncidentAction, expireSilenceAction, resolveIncidentAction, silenceFindingAction, silenceIncidentAction } from '@/features/incidents/actions';
import { IncidentStatusChip, incidentTitle } from '@/features/incidents/components/shared';
import { acknowledgeAction } from '@/features/insights/actions';

export const ONCALL_REFRESH_MS = 20_000;
const SILENCE_MINUTES = [30, 60, 120, 240, 480, 1440] as const;

type Tab = 'incidents' | 'alerts' | 'silences' | 'shifts';
type Scope = 'all' | 'mine';
type Sheet = { kind: 'resolve'; incident: OnCallIncident } | { kind: 'silence'; target: { type: 'incident'; item: OnCallIncident } | { type: 'alert'; item: OnCallAlert } };

function useRunner(onDone: () => void) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (work: () => Promise<unknown>) =>
    start(async () => {
      setError(null);
      try {
        const result = (await work()) as { error?: string } | undefined;
        if (result && typeof result === 'object' && 'error' in result && result.error) setError(result.error);
        else onDone();
      } catch {
        setError('mobile.error.failed');
      }
    });
  return { pending, error, run, setError };
}

function ErrorLine({ error }: { error: string | null }) {
  const t = useTranslator();
  if (!error) return null;
  return <div className="error-text small">{hasKey(error) ? t(error as MessageKey) : error}</div>;
}

function useUntil(reference: number) {
  const format = useFormat();
  return (at: number) => format.duration(Math.max(0, (at - reference) / 1000));
}

function minutesLabel(t: ReturnType<typeof useTranslator>, minutes: number): string {
  return minutes % 60 === 0 ? t('mobile.hours', { count: minutes / 60 }) : t('mobile.minutes', { count: minutes });
}

function SheetFrame({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const t = useTranslator();
  return (
    <div className="sheet-backdrop" onMouseDown={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()}>
        <div className="sheet-grip" aria-hidden="true" />
        <div className="row">
          <b className="grow">{title}</b>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
            <Icon name="x" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ResolveSheet({ incident, onClose, onDone }: { incident: OnCallIncident; onClose: () => void; onDone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const [note, setNote] = useState('');
  const { pending, error, run } = useRunner(() => {
    onDone();
    onClose();
  });
  return (
    <SheetFrame title={t('mobile.resolveTitle', { number: incident.number })} onClose={onClose}>
      <p className="small muted">{incidentTitle(locale, incident)}</p>
      <label className="field">
        <span>{t('mobile.resolveNote')}</span>
        <textarea className="textarea" rows={4} maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} placeholder={t('mobile.resolveNotePlaceholder')} />
      </label>
      <ErrorLine error={error} />
      <button type="button" className="btn btn-primary btn-xl" disabled={pending} onClick={() => run(() => resolveIncidentAction(incident.id, note))}>
        {pending ? <Icon name="refresh" size={18} className="spin" /> : <Icon name="check" size={18} />}
        {t('mobile.resolve')}
      </button>
    </SheetFrame>
  );
}

function SilenceSheet({ target, onClose, onDone }: { target: Extract<Sheet, { kind: 'silence' }>['target']; onClose: () => void; onDone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const [minutes, setMinutes] = useState<number>(60);
  const [reason, setReason] = useState('');
  const { pending, error, run } = useRunner(() => {
    onDone();
    onClose();
  });
  const label = target.type === 'incident' ? `#${target.item.number} ${incidentTitle(locale, target.item)}` : translateDynamic(locale, `rule.${target.item.ruleKey}.title`, target.item.params, target.item.ruleKey);
  return (
    <SheetFrame title={t('mobile.silenceTitle')} onClose={onClose}>
      <p className="small muted">{label}</p>
      <div className="oncall-durations" role="radiogroup" aria-label={t('mobile.silenceFor')}>
        {SILENCE_MINUTES.map((value) => (
          <button key={value} type="button" role="radio" aria-checked={minutes === value} className={cn('btn', minutes === value && 'btn-primary')} onClick={() => setMinutes(value)}>
            {minutesLabel(t, value)}
          </button>
        ))}
      </div>
      <label className="field">
        <span>{t('mobile.silenceReason')}</span>
        <input className="input" maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t('mobile.silenceReasonPlaceholder')} />
      </label>
      <p className="xs faint">{target.type === 'incident' ? t('mobile.silenceIncidentHint') : t('mobile.silenceAlertHint')}</p>
      <ErrorLine error={error} />
      <button
        type="button"
        className="btn btn-primary btn-xl"
        disabled={pending}
        onClick={() => run(() => (target.type === 'incident' ? silenceIncidentAction(target.item.id, minutes, reason) : silenceFindingAction(target.item.id, minutes, reason)))}
      >
        {pending ? <Icon name="refresh" size={18} className="spin" /> : <Icon name="mute" size={18} />}
        {t('mobile.silenceButton', { duration: minutesLabel(t, minutes) })}
      </button>
    </SheetFrame>
  );
}

function IncidentCard({ item, project, at, onSheet, onDone }: { item: OnCallIncident; project: OnCallProject | undefined; at: number; onSheet: (sheet: Sheet) => void; onDone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const until = useUntil(at);
  const { pending, error, run } = useRunner(onDone);
  const canOperate = Boolean(project?.canOperate);
  return (
    <article className={cn('oncall-card', `sev-${item.severity}`)}>
      <div className="row wrap" style={{ gap: 6 }}>
        <SeverityChip severity={item.severity} />
        <IncidentStatusChip status={item.status} />
        {item.silencedUntil ? (
          <Chip>
            <Icon name="mute" size={12} /> {t('mobile.silencedFor', { time: until(item.silencedUntil) })}
          </Chip>
        ) : null}
        <span className="grow" />
        <span className="xs faint">{format.ago(item.startedAt)}</span>
      </div>
      <b className="oncall-title">
        <span className="faint mono">#{item.number}</span> {incidentTitle(locale, item)}
      </b>
      <div className="xs muted">
        {[project?.name, item.owner ? t('mobile.owner', { name: item.owner }) : t('mobile.noOwner'), t('mobile.findings', { count: item.findings })].filter(Boolean).join(' · ')}
      </div>
      <ErrorLine error={error} />
      <div className="oncall-actions">
        {canOperate && item.status === 'OPEN' ? (
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => acknowledgeIncidentAction(item.id))}>
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="check" size={16} />}
            {t('mobile.ack')}
          </button>
        ) : null}
        {canOperate ? (
          <button type="button" className="btn" disabled={pending} onClick={() => onSheet({ kind: 'resolve', incident: item })}>
            <Icon name="check" size={16} />
            {t('mobile.resolve')}
          </button>
        ) : null}
        {canOperate ? (
          <button type="button" className="btn" disabled={pending} onClick={() => onSheet({ kind: 'silence', target: { type: 'incident', item } })}>
            <Icon name="mute" size={16} />
            {t('mobile.silence')}
          </button>
        ) : null}
        {project ? (
          <Link className="btn btn-ghost" href={`/p/${project.slug}/incidents/${item.number}`}>
            <Icon name="external" size={16} />
            {t('mobile.open')}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

function AlertCard({ item, project, onSheet, onDone }: { item: OnCallAlert; project: OnCallProject | undefined; onSheet: (sheet: Sheet) => void; onDone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const format = useFormat();
  const { pending, error, run } = useRunner(onDone);
  const canOperate = Boolean(project?.canOperate);
  return (
    <article className={cn('oncall-card', `sev-${item.severity}`, item.silenced && 'is-silenced')}>
      <div className="row wrap" style={{ gap: 6 }}>
        <SeverityChip severity={item.severity} />
        {item.status === 'ACKNOWLEDGED' ? <Chip tone="info">{t('mobile.acknowledged')}</Chip> : null}
        {item.silenced ? (
          <Chip>
            <Icon name="mute" size={12} /> {t('mobile.silenced')}
          </Chip>
        ) : null}
        <span className="grow" />
        <span className="xs faint">{format.ago(item.since)}</span>
      </div>
      <b className="oncall-title">{translateDynamic(locale, `rule.${item.ruleKey}.title`, item.params, item.ruleKey)}</b>
      <div className="xs muted">{[project?.name, item.resourceName, item.incidentNumber ? `#${item.incidentNumber}` : null].filter(Boolean).join(' · ')}</div>
      <ErrorLine error={error} />
      <div className="oncall-actions">
        {canOperate && item.status === 'OPEN' ? (
          <button type="button" className="btn btn-primary" disabled={pending} onClick={() => run(() => acknowledgeAction(item.id))}>
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="check" size={16} />}
            {t('mobile.ack')}
          </button>
        ) : null}
        {canOperate && !item.silenced ? (
          <button type="button" className="btn" disabled={pending} onClick={() => onSheet({ kind: 'silence', target: { type: 'alert', item } })}>
            <Icon name="mute" size={16} />
            {t('mobile.silence')}
          </button>
        ) : null}
        {project ? (
          <Link className="btn btn-ghost" href={item.incidentNumber ? `/p/${project.slug}/incidents/${item.incidentNumber}` : `/p/${project.slug}/insights?f=${item.id}`}>
            <Icon name="external" size={16} />
            {t('mobile.open')}
          </Link>
        ) : null}
      </div>
    </article>
  );
}

function SilenceCard({ item, project, at, onDone }: { item: OnCallSilence; project: OnCallProject | undefined; at: number; onDone: () => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const until = useUntil(at);
  const { pending, error, run } = useRunner(onDone);
  const scope = item.incidentNumber
    ? t('mobile.scopeIncident', { number: item.incidentNumber })
    : item.findingRuleKey
      ? translateDynamic(locale, `rule.${item.findingRuleKey}.title`, {}, item.findingRuleKey)
      : t('mobile.scopeMatchers', { resources: item.resources, rules: item.rules });
  return (
    <article className="oncall-card">
      <div className="row wrap" style={{ gap: 6 }}>
        <Icon name="mute" size={15} />
        <b className="grow">{scope}</b>
        <span className="xs faint">{t('mobile.endsIn', { time: until(item.endsAt) })}</span>
      </div>
      <div className="xs muted">{[project?.name, item.reason, item.createdBy ? t('mobile.by', { name: item.createdBy }) : null].filter(Boolean).join(' · ')}</div>
      <ErrorLine error={error} />
      {project?.canOperate ? (
        <div className="oncall-actions">
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() => {
              if (window.confirm(t('mobile.expireConfirm'))) run(() => expireSilenceAction(item.id));
            }}
          >
            {pending ? <Icon name="refresh" size={16} className="spin" /> : <Icon name="x" size={16} />}
            {t('mobile.expire')}
          </button>
        </div>
      ) : null}
    </article>
  );
}

function Shifts({ data, projects }: { data: OnCallPayload; projects: Map<string, OnCallProject> }) {
  const t = useTranslator();
  const format = useFormat();
  return (
    <div className="stack">
      {data.next ? (
        <div className="oncall-card">
          <b>{t('mobile.nextShift')}</b>
          <div className="small">
            {data.next.scheduleName} · {projects.get(data.next.projectId)?.name}
          </div>
          <div className="xs muted">{t('mobile.shiftSpan', { from: format.dateTime(data.next.from), to: format.dateTime(data.next.to) })}</div>
        </div>
      ) : null}
      {data.shifts.length ? (
        data.shifts.map((shift) => (
          <div key={`${shift.scheduleId}-${shift.userId}`} className={cn('oncall-card', shift.me && 'is-me')}>
            <div className="row" style={{ gap: 8 }}>
              <Icon name={shift.me ? 'phone' : 'users'} size={16} />
              <b className="grow">{shift.me ? t('mobile.you') : shift.name}</b>
              {shift.override ? <Chip tone="warn">{t('mobile.override')}</Chip> : null}
            </div>
            <div className="small">
              {shift.scheduleName} · {projects.get(shift.projectId)?.name}
            </div>
            <div className="xs muted">{t('mobile.until', { time: format.dateTime(shift.until) })}</div>
          </div>
        ))
      ) : (
        <div className="empty small">{t('mobile.noShifts')}</div>
      )}
    </div>
  );
}

export function OnCallScreen({ initial }: { initial: OnCallPayload }) {
  const t = useTranslator();
  const format = useFormat();
  const { data = initial, mutate, error: loadError, isValidating } = useSWR<OnCallPayload>('/api/oncall', fetchJson, { fallbackData: initial, refreshInterval: ONCALL_REFRESH_MS, revalidateOnFocus: true });
  const [tab, setTab] = useState<Tab>('incidents');
  const [scope, setScope] = useState<Scope>('all');
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const until = useUntil(data.at);
  const projects = useMemo(() => new Map(data.projects.map((project) => [project.id, project])), [data.projects]);
  const myProjects = useMemo(() => new Set(data.shifts.filter((shift) => shift.me).map((shift) => shift.projectId)), [data.shifts]);
  const mine = (projectId: string, owned: boolean) => owned || myProjects.has(projectId);
  const incidents = scope === 'mine' ? data.incidents.filter((item) => mine(item.projectId, item.mine)) : data.incidents;
  const alerts = scope === 'mine' ? data.alerts.filter((item) => mine(item.projectId, false)) : data.alerts;
  const silences = scope === 'mine' ? data.silences.filter((item) => mine(item.projectId, false)) : data.silences;
  const onDuty = data.shifts.filter((shift) => shift.me);
  const refresh = () => void mutate();

  const tabs: { id: Tab; icon: 'incident' | 'insights' | 'mute' | 'calendar'; label: string; count: number | null }[] = [
    { id: 'incidents', icon: 'incident', label: t('mobile.tab.incidents'), count: incidents.length },
    { id: 'alerts', icon: 'insights', label: t('mobile.tab.alerts'), count: alerts.filter((item) => !item.silenced).length },
    { id: 'silences', icon: 'mute', label: t('mobile.tab.silences'), count: silences.length },
    { id: 'shifts', icon: 'calendar', label: t('mobile.tab.shifts'), count: null },
  ];

  return (
    <main className="oncall">
      <header className="oncall-head">
        <div className="row" style={{ gap: 8 }}>
          <Icon name="phoneScreen" size={18} />
          <b className="grow">{t('mobile.title')}</b>
          <button type="button" className="icon-btn" aria-label={t('mobile.refresh')} title={t('mobile.refresh')} onClick={refresh}>
            <Icon name="refresh" size={16} className={isValidating ? 'spin' : undefined} />
          </button>
          <LanguageSwitch />
          <Link href="/" className="icon-btn" aria-label={t('mobile.console')} title={t('mobile.console')}>
            <Icon name="external" size={16} />
          </Link>
        </div>
        <div className={cn('oncall-duty', onDuty.length ? 'is-on' : 'is-off')}>
          {onDuty.length
            ? t('mobile.onDuty', { schedules: onDuty.map((shift) => shift.scheduleName).join(', '), time: format.dateTime(Math.min(...onDuty.map((shift) => shift.until))) })
            : data.next
              ? t('mobile.offDutyNext', { time: until(data.next.from) })
              : t('mobile.offDuty')}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Segmented<Scope> value={scope} onChange={setScope} options={(['all', 'mine'] as Scope[]).map((value) => ({ value, label: t(`mobile.scope.${value}` as MessageKey) }))} />
          <span className="grow" />
          <span className="xs faint">{loadError ? t('mobile.stale') : t('mobile.updated', { ago: format.ago(data.at) })}</span>
        </div>
      </header>

      <section className="oncall-list" aria-live="polite">
        {tab === 'incidents' ? (
          incidents.length ? (
            incidents.map((item) => <IncidentCard key={item.id} item={item} project={projects.get(item.projectId)} at={data.at} onSheet={setSheet} onDone={refresh} />)
          ) : (
            <div className="oncall-empty">
              <Icon name="check" size={28} />
              <b>{t('mobile.noIncidents')}</b>
            </div>
          )
        ) : null}
        {tab === 'alerts' ? (
          alerts.length ? (
            alerts.map((item) => <AlertCard key={item.id} item={item} project={projects.get(item.projectId)} onSheet={setSheet} onDone={refresh} />)
          ) : (
            <div className="oncall-empty">
              <Icon name="check" size={28} />
              <b>{t('mobile.noAlerts')}</b>
            </div>
          )
        ) : null}
        {tab === 'silences' ? (
          silences.length ? (
            silences.map((item) => <SilenceCard key={item.id} item={item} project={projects.get(item.projectId)} at={data.at} onDone={refresh} />)
          ) : (
            <div className="oncall-empty">
              <Icon name="mute" size={28} />
              <b>{t('mobile.noSilences')}</b>
            </div>
          )
        ) : null}
        {tab === 'shifts' ? <Shifts data={data} projects={projects} /> : null}
      </section>

      <nav className="oncall-tabs" aria-label={t('mobile.title')}>
        {tabs.map((item) => (
          <button key={item.id} type="button" className={cn('oncall-tab', tab === item.id && 'is-on')} aria-current={tab === item.id ? 'page' : undefined} onClick={() => setTab(item.id)}>
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
            {item.count ? <span className="oncall-badge">{item.count > 99 ? '99+' : item.count}</span> : null}
          </button>
        ))}
      </nav>

      {sheet?.kind === 'resolve' ? <ResolveSheet incident={sheet.incident} onClose={() => setSheet(null)} onDone={refresh} /> : null}
      {sheet?.kind === 'silence' ? <SilenceSheet target={sheet.target} onClose={() => setSheet(null)} onDone={refresh} /> : null}
    </main>
  );
}
