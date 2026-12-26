'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useTransition } from 'react';
import type { DashboardRange } from '@/core/dashboards/model';
import { DASHBOARD_RANGES } from '@/core/dashboards/model';
import { RANGES } from '@/core/metrics/tiers';
import type { ReportCadence, ReportFormat, ReportWindow } from '@/core/reports/model';
import { REPORT_CADENCES, REPORT_FORMATS, REPORT_LINK_DAYS, REPORT_NOTE_MAX, customWindow, dateInput, periodPresets } from '@/core/reports/model';
import { useAllowed } from '@/features/access/components/access-provider';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import type { ReportOverview, RunView, ScheduleView } from '@/services/reports/schedules';
import type { MessageKey } from '@/shared/i18n/translate';
import { hasKey } from '@/shared/i18n/translate';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { usePaged } from '@/shared/lib/use-paged';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';
import { LoadMore, Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { InlineSkeleton } from '@/shared/ui/skeleton';
import { SelectBox } from '@/shared/ui/select-box';
import { deleteReportScheduleAction, reportOverviewAction, reportRunsAction, saveReportScheduleAction, sendReportAction, toggleReportScheduleAction } from '../report-actions';

type Tab = 'export' | 'send' | 'schedules' | 'history';

const TAB_ICON: Record<Tab, IconName> = { export: 'download', send: 'send', schedules: 'calendar', history: 'clock' };
const FORMAT_ICON: Record<ReportFormat, IconName> = { pdf: 'book', xlsx: 'grid', csv: 'columns' };
const MINUTES = [0, 15, 30, 45];

interface ScheduleDraft {
  id: string | null;
  channelId: string;
  cadence: ReportCadence;
  hour: number;
  minute: number;
  weekday: number;
  monthday: number;
  timeZone: string;
  range: DashboardRange;
  formats: ReportFormat[];
  note: string;
  enabled: boolean;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function zones(): string[] {
  const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return list.includes('UTC') ? list : ['UTC', ...list];
}

function weekdayName(locale: string, day: number): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + day)));
}

function useMessage() {
  const t = useTranslator();
  return (key: string | null | undefined) => (!key ? '' : hasKey(key) ? t(key as MessageKey) : key);
}

function FormatPicker({ value, onChange, multiple }: { value: ReportFormat[]; onChange: (formats: ReportFormat[]) => void; multiple: boolean }) {
  const t = useTranslator();
  return (
    <div className="report-formats" role={multiple ? 'group' : 'radiogroup'} aria-label={t('dashboards.report.formats')}>
      {REPORT_FORMATS.map((format) => {
        const on = value.includes(format);
        return (
          <button
            key={format}
            type="button"
            role={multiple ? 'checkbox' : 'radio'}
            aria-checked={on}
            className={cn('report-format', on && 'is-on')}
            onClick={() => onChange(multiple ? (on ? value.filter((item) => item !== format) : REPORT_FORMATS.filter((item) => item === format || value.includes(item))) : [format])}
          >
            <Icon name={FORMAT_ICON[format]} size={16} />
            <span className="report-format-text">
              <b>{t(`dashboards.report.format.${format}`)}</b>
              <span className="xs muted">{t(`dashboards.report.format.${format}.hint`)}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RangeSelect({ id, value, onChange }: { id: string; value: DashboardRange; onChange: (range: DashboardRange) => void }) {
  const t = useTranslator();
  return (
    <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value as DashboardRange)}>
      {DASHBOARD_RANGES.map((range) => (
        <option key={range} value={range}>
          {t(`dashboards.report.range.${range}`)}
        </option>
      ))}
    </SelectBox>
  );
}

interface PeriodValue {
  range: DashboardRange | 'custom';
  startDate: string;
  endDate: string;
}

function usePeriodText() {
  const locale = useLocale();
  const timeZone = useTimeZone();
  const format = useFormat();
  return useMemo(() => {
    const formatter = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { dateStyle: 'medium', timeStyle: 'short', timeZone });
    return (window: ReportWindow) => ({ from: formatter.format(window.from), to: formatter.format(window.to - 1), length: format.duration(Math.max(1, Math.round((window.to - window.from) / 60_000)) * 60) });
  }, [locale, timeZone, format]);
}

function periodCheck(value: PeriodValue, timeZone: string, now: number): ReportWindow | { error: string } | null {
  return value.range === 'custom' ? customWindow({ startDate: value.startDate, endDate: value.endDate, timeZone, now }) : null;
}

function periodQuery(value: PeriodValue): string {
  return value.range === 'custom' ? `startDate=${encodeURIComponent(value.startDate)}&endDate=${encodeURIComponent(value.endDate)}` : `range=${value.range}`;
}

function PeriodPicker({ id, value, onChange }: { id: string; value: PeriodValue; onChange: (value: PeriodValue) => void }) {
  const t = useTranslator();
  const message = useMessage();
  const timeZone = useTimeZone();
  const text = usePeriodText();
  const now = useNow();
  const presets = useMemo(() => periodPresets(now, timeZone), [now, timeZone]);
  const check = periodCheck(value, timeZone, now);
  const choose = (next: string) => {
    if (next !== 'custom') {
      onChange({ ...value, range: next as DashboardRange });
      return;
    }
    if (value.startDate && value.endDate) {
      onChange({ ...value, range: 'custom' });
      return;
    }
    const now = Date.now();
    const seconds = value.range === 'custom' ? RANGES['24h'].seconds : RANGES[value.range].seconds;
    onChange({ range: 'custom', startDate: dateInput(now - seconds * 1000, timeZone), endDate: dateInput(now, timeZone) });
  };
  return (
    <div className="field report-period">
      <label htmlFor={id}>{t('dashboards.report.rangeLabel')}</label>
      <SelectBox id={id} className="select" value={value.range} onChange={(event) => choose(event.target.value)}>
        {DASHBOARD_RANGES.map((range) => (
          <option key={range} value={range}>
            {t(`dashboards.report.range.${range}`)}
          </option>
        ))}
        <option value="custom">{t('dashboards.report.period.pick')}</option>
      </SelectBox>
      {value.range === 'custom' ? (
        <div className="report-period-custom">
          <div className="report-presets" role="group" aria-label={t('dashboards.report.period.presets')}>
            {presets.map((preset) => {
              const on = preset.startDate === value.startDate && preset.endDate === value.endDate;
              return (
                <button key={preset.key} type="button" className={cn('chip-btn', on && 'is-on')} aria-pressed={on} onClick={() => onChange({ ...value, startDate: preset.startDate, endDate: preset.endDate })}>
                  {t(`dashboards.report.period.preset.${preset.key}`)}
                </button>
              );
            })}
          </div>
          <div className="report-period-inputs">
            <div className="field">
              <label htmlFor={`${id}-start`}>{t('dashboards.report.period.start')}</label>
              <input id={`${id}-start`} className="input" type="datetime-local" step={60} required value={value.startDate} onChange={(event) => onChange({ ...value, startDate: event.target.value })} />
            </div>
            <div className="field">
              <label htmlFor={`${id}-end`}>{t('dashboards.report.period.end')}</label>
              <input id={`${id}-end`} className="input" type="datetime-local" step={60} required value={value.endDate} onChange={(event) => onChange({ ...value, endDate: event.target.value })} />
            </div>
          </div>
          {check && 'error' in check ? (
            <span className="xs error-text" role="alert">
              {message(check.error)}
            </span>
          ) : check ? (
            <span className="xs muted">
              <Icon name="calendar" size={12} /> {t('dashboards.report.period.summary', text(check))}
            </span>
          ) : null}
        </div>
      ) : null}
      <span className="xs muted">{t(value.range === 'custom' ? 'dashboards.report.period.zoneCustom' : 'dashboards.report.period.zone', { zone: timeZone })}</span>
    </div>
  );
}

function filenameOf(header: string | null): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '');
  if (encoded) return decodeURIComponent(encoded[1]);
  return /filename="([^"]+)"/i.exec(header ?? '')?.[1] ?? null;
}

function ExportTab({ projectId, dashboardId, initialRange }: { projectId: string; dashboardId: string; initialRange: DashboardRange }) {
  const t = useTranslator();
  const message = useMessage();
  const timeZone = useTimeZone();
  const [format, setFormat] = useState<ReportFormat>('pdf');
  const [period, setPeriod] = useState<PeriodValue>({ range: initialRange, startDate: '', endDate: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const now = useNow();
  const check = periodCheck(period, timeZone, now);
  const invalid = check !== null && 'error' in check;

  const download = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const response = await fetch(withBasePath(`/api/projects/${encodeURIComponent(projectId)}/dashboards/${encodeURIComponent(dashboardId)}/export?format=${format}&${periodQuery(period)}&tz=${encodeURIComponent(timeZone)}`));
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(message(body?.error ?? 'dashboards.report.error.download'));
      }
      const blob = await response.blob();
      const name = filenameOf(response.headers.get('content-disposition')) ?? `report.${format === 'csv' ? 'zip' : format}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      setDone(name);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('dashboards.report.error.download'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p className="small muted">{t('dashboards.report.export.lede')}</p>
      <FormatPicker value={[format]} onChange={(formats) => setFormat(formats[0] ?? 'pdf')} multiple={false} />
      <PeriodPicker id="report-export-range" value={period} onChange={setPeriod} />
      <div className="row wrap">
        <button type="button" className="btn btn-primary" onClick={() => void download()} disabled={busy || invalid}>
          {busy ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="download" size={14} />}
          {busy ? t('dashboards.report.preparing') : t('dashboards.report.downloadFormat', { format: t(`dashboards.report.format.${format}`) })}
        </button>
        {done ? (
          <span className="xs ok-text">
            <Icon name="check" size={13} /> {t('dashboards.report.downloaded', { name: done })}
          </span>
        ) : null}
      </div>
      {error ? <Notice tone="crit">{error}</Notice> : null}
    </div>
  );
}

function NoChannels({ projectSlug }: { projectSlug: string }) {
  const t = useTranslator();
  return (
    <Notice tone="info">
      {t('dashboards.report.noChannels')}{' '}
      <Link href={`/p/${projectSlug}/notifications`} className="link">
        {t('dashboards.report.addChannel')}
      </Link>
    </Notice>
  );
}

function SendTab({ projectId, dashboardId, projectSlug, overview, initialRange, onOverview }: { projectId: string; dashboardId: string; projectSlug: string; overview: ReportOverview; initialRange: DashboardRange; onOverview: (overview: ReportOverview) => void }) {
  const t = useTranslator();
  const message = useMessage();
  const timeZone = useTimeZone();
  const usable = overview.channels.filter((channel) => channel.enabled);
  const [channelId, setChannelId] = useState(usable[0]?.id ?? '');
  const [period, setPeriod] = useState<PeriodValue>({ range: initialRange, startDate: '', endDate: '' });
  const [formats, setFormats] = useState<ReportFormat[]>(['pdf', 'xlsx']);
  const [note, setNote] = useState('');
  const now = useNow();
  const [result, setResult] = useState<{ tone: 'ok' | 'crit'; text: string } | null>(null);
  const [busy, start] = useTransition();
  if (!overview.channels.length) return <NoChannels projectSlug={projectSlug} />;
  const channelName = overview.channels.find((channel) => channel.id === channelId)?.name ?? '';
  const check = periodCheck(period, timeZone, now);
  const invalid = check !== null && 'error' in check;

  const send = () =>
    start(async () => {
      setResult(null);
      const dates = period.range === 'custom' ? { startDate: period.startDate, endDate: period.endDate } : {};
      const outcome = await sendReportAction(projectId, dashboardId, { channelId, range: period.range === 'custom' ? initialRange : period.range, ...dates, formats, note, timeZone });
      if ('error' in outcome) {
        setResult({ tone: 'crit', text: message(outcome.error) });
        return;
      }
      onOverview(outcome.overview);
      setResult(outcome.sent ? { tone: 'ok', text: t('dashboards.report.sent', { channel: channelName }) } : { tone: 'crit', text: t('dashboards.report.sendFailed', { error: message(outcome.failure) }) });
    });

  return (
    <div className="stack">
      <p className="small muted">{t('dashboards.report.send.lede', { days: REPORT_LINK_DAYS })}</p>
      <div className="field">
        <label htmlFor="report-send-channel">{t('dashboards.report.channel')}</label>
        <SelectBox id="report-send-channel" className="select" value={channelId} onChange={(event) => setChannelId(event.target.value)}>
          {overview.channels.map((channel) => (
            <option key={channel.id} value={channel.id} disabled={!channel.enabled}>
              {channel.enabled ? channel.name : t('dashboards.report.channelOff', { name: channel.name })}
            </option>
          ))}
        </SelectBox>
      </div>
      <PeriodPicker id="report-send-range" value={period} onChange={setPeriod} />
      <div className="field">
        <span className="label">{t('dashboards.report.attach')}</span>
        <FormatPicker value={formats} onChange={setFormats} multiple />
      </div>
      <div className="field">
        <label htmlFor="report-send-note">{t('dashboards.report.note')}</label>
        <textarea id="report-send-note" className="textarea" rows={2} maxLength={REPORT_NOTE_MAX} value={note} placeholder={t('dashboards.report.notePlaceholder')} onChange={(event) => setNote(event.target.value)} />
      </div>
      {!overview.linksReady ? <Notice tone="warn">{t('dashboards.report.noPublicUrl')}</Notice> : null}
      <div className="row wrap">
        <button type="button" className="btn btn-primary" onClick={send} disabled={busy || !channelId || !formats.length || invalid}>
          {busy ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="send" size={14} />}
          {busy ? t('dashboards.report.sending') : t('dashboards.report.sendNow')}
        </button>
      </div>
      {result ? <Notice tone={result.tone}>{result.text}</Notice> : null}
    </div>
  );
}

function useCadenceText() {
  const t = useTranslator();
  const locale = useLocale();
  return (schedule: Pick<ScheduleView, 'cadence' | 'hour' | 'minute' | 'weekday' | 'monthday'>) => {
    const time = `${pad(schedule.hour)}:${pad(schedule.minute)}`;
    if (schedule.cadence === 'weekly') return t('dashboards.report.cadence.weeklyAt', { day: weekdayName(locale, schedule.weekday ?? 1), time });
    if (schedule.cadence === 'monthly') return t('dashboards.report.cadence.monthlyAt', { day: schedule.monthday ?? 1, time });
    return t(`dashboards.report.cadence.${schedule.cadence}At`, { time });
  };
}

function draftFrom(schedule: ScheduleView | null, channelId: string, timeZone: string, range: DashboardRange): ScheduleDraft {
  return schedule
    ? { id: schedule.id, channelId: schedule.channelId, cadence: schedule.cadence, hour: schedule.hour, minute: schedule.minute, weekday: schedule.weekday ?? 1, monthday: schedule.monthday ?? 1, timeZone: schedule.timeZone, range: schedule.range, formats: schedule.formats, note: schedule.note, enabled: schedule.enabled }
    : { id: null, channelId, cadence: 'weekdays', hour: 9, minute: 0, weekday: 1, monthday: 1, timeZone, range: range === '15m' || range === '1h' ? '24h' : range, formats: ['pdf', 'xlsx'], note: '', enabled: true };
}

function ScheduleForm({ projectId, dashboardId, overview, draft, onDraft, onDone }: { projectId: string; dashboardId: string; overview: ReportOverview; draft: ScheduleDraft; onDraft: (draft: ScheduleDraft) => void; onDone: (overview: ReportOverview) => void }) {
  const t = useTranslator();
  const locale = useLocale();
  const message = useMessage();
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const zoneList = useMemo(() => zones(), []);
  const set = (patch: Partial<ScheduleDraft>) => onDraft({ ...draft, ...patch });
  const save = () =>
    start(async () => {
      setError(null);
      const { id, ...input } = draft;
      const outcome = await saveReportScheduleAction(projectId, dashboardId, id, input);
      if ('error' in outcome) setError(message(outcome.error));
      else onDone(outcome.overview);
    });
  return (
    <div className="report-schedule-form stack">
      <div className="form-grid">
        <div className="field">
          <label htmlFor="report-schedule-channel">{t('dashboards.report.channel')}</label>
          <SelectBox id="report-schedule-channel" className="select" value={draft.channelId} onChange={(event) => set({ channelId: event.target.value })}>
            {overview.channels.map((channel) => (
              <option key={channel.id} value={channel.id}>
                {channel.enabled ? channel.name : t('dashboards.report.channelOff', { name: channel.name })}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="field">
          <label htmlFor="report-schedule-cadence">{t('dashboards.report.cadence')}</label>
          <SelectBox id="report-schedule-cadence" className="select" value={draft.cadence} onChange={(event) => set({ cadence: event.target.value as ReportCadence })}>
            {REPORT_CADENCES.map((cadence) => (
              <option key={cadence} value={cadence}>
                {t(`dashboards.report.cadence.${cadence}`)}
              </option>
            ))}
          </SelectBox>
        </div>
        {draft.cadence === 'weekly' ? (
          <div className="field">
            <label htmlFor="report-schedule-weekday">{t('dashboards.report.weekday')}</label>
            <SelectBox id="report-schedule-weekday" className="select" value={draft.weekday} onChange={(event) => set({ weekday: Number(event.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 0].map((day) => (
                <option key={day} value={day}>
                  {weekdayName(locale, day)}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        {draft.cadence === 'monthly' ? (
          <div className="field">
            <label htmlFor="report-schedule-monthday">{t('dashboards.report.monthday')}</label>
            <SelectBox id="report-schedule-monthday" className="select" value={draft.monthday} onChange={(event) => set({ monthday: Number(event.target.value) })}>
              {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </SelectBox>
          </div>
        ) : null}
        <div className="field">
          <span className="label">{t('dashboards.report.time')}</span>
          <div className="row report-time">
            <SelectBox className="select" aria-label={t('dashboards.report.hour')} value={draft.hour} onChange={(event) => set({ hour: Number(event.target.value) })}>
              {Array.from({ length: 24 }, (_, hour) => (
                <option key={hour} value={hour}>
                  {pad(hour)}
                </option>
              ))}
            </SelectBox>
            <span>:</span>
            <SelectBox className="select" aria-label={t('dashboards.report.minute')} value={draft.minute} onChange={(event) => set({ minute: Number(event.target.value) })}>
              {(MINUTES.includes(draft.minute) ? MINUTES : [...MINUTES, draft.minute].sort((a, b) => a - b)).map((minute) => (
                <option key={minute} value={minute}>
                  {pad(minute)}
                </option>
              ))}
            </SelectBox>
          </div>
        </div>
        <div className="field">
          <label htmlFor="report-schedule-zone">{t('dashboards.report.timeZone')}</label>
          <input id="report-schedule-zone" className="input mono" list="report-zones" value={draft.timeZone} onChange={(event) => set({ timeZone: event.target.value })} />
          <datalist id="report-zones">
            {zoneList.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </div>
        <div className="field">
          <label htmlFor="report-schedule-range">{t('dashboards.report.rangeLabel')}</label>
          <RangeSelect id="report-schedule-range" value={draft.range} onChange={(range) => set({ range })} />
        </div>
      </div>
      <div className="field">
        <span className="label">{t('dashboards.report.attach')}</span>
        <FormatPicker value={draft.formats} onChange={(formats) => set({ formats })} multiple />
      </div>
      <div className="field">
        <label htmlFor="report-schedule-note">{t('dashboards.report.note')}</label>
        <textarea id="report-schedule-note" className="textarea" rows={2} maxLength={REPORT_NOTE_MAX} value={draft.note} placeholder={t('dashboards.report.notePlaceholder')} onChange={(event) => set({ note: event.target.value })} />
      </div>
      <label className="check">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => set({ enabled: event.target.checked })} />
        <span>{t('dashboards.report.enabled')}</span>
      </label>
      <span className="hint">{t('dashboards.report.ownerHint')}</span>
      {error ? <Notice tone="crit">{error}</Notice> : null}
      <div className="row wrap">
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy || !draft.channelId || !draft.formats.length}>
          {busy ? <Icon name="refresh" size={14} className="spin" /> : <Icon name="check" size={14} />}
          {draft.id ? t('common.save') : t('dashboards.report.schedule.create')}
        </button>
        <button type="button" className="btn" onClick={() => onDone(overview)} disabled={busy}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function StatusChip({ status }: { status: string | null }) {
  const t = useTranslator();
  if (!status) return null;
  return <Chip tone={status === 'sent' ? 'ok' : status === 'failed' ? 'crit' : 'muted'}>{t(`dashboards.report.status.${status === 'sent' || status === 'failed' ? status : 'running'}`)}</Chip>;
}

function SchedulesTab({ projectId, dashboardId, projectSlug, overview, initialRange, onOverview }: { projectId: string; dashboardId: string; projectSlug: string; overview: ReportOverview; initialRange: DashboardRange; onOverview: (overview: ReportOverview) => void }) {
  const t = useTranslator();
  const format = useFormat();
  const message = useMessage();
  const timeZone = useTimeZone();
  const cadenceText = useCadenceText();
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (!overview.channels.length) return <NoChannels projectSlug={projectSlug} />;
  const act = (work: () => Promise<{ overview: ReportOverview } | { error: string }>) =>
    start(async () => {
      setError(null);
      const outcome = await work();
      if ('error' in outcome) setError(message(outcome.error));
      else onOverview(outcome.overview);
      setConfirm(null);
    });
  if (draft) {
    return (
      <ScheduleForm
        projectId={projectId}
        dashboardId={dashboardId}
        overview={overview}
        draft={draft}
        onDraft={setDraft}
        onDone={(next) => {
          onOverview(next);
          setDraft(null);
        }}
      />
    );
  }
  return (
    <div className="stack">
      <p className="small muted">{t('dashboards.report.schedules.lede')}</p>
      {overview.schedules.length ? (
        <ul className="report-list">
          {overview.schedules.map((schedule) => (
            <li key={schedule.id} className={cn('report-item', !schedule.enabled && 'is-off')}>
              <div className="report-item-main">
                <b className="small">{cadenceText(schedule)}</b>
                <span className="xs muted">
                  #{schedule.channelName} · {t(`dashboards.report.range.${schedule.range}`)} · {schedule.formats.map((item) => t(`dashboards.report.format.${item}`)).join(', ')} · <span className="mono">{schedule.timeZone}</span>
                </span>
                <span className="xs faint">
                  {schedule.enabled && schedule.nextRunAt ? t('dashboards.report.nextRun', { time: format.dateTime(schedule.nextRunAt) }) : t('dashboards.report.paused')}
                  {schedule.owner ? ` · ${t('dashboards.report.owner', { name: schedule.owner })}` : ''}
                </span>
                {schedule.lastStatus === 'failed' && schedule.lastError ? <span className="xs error-text">{message(schedule.lastError)}</span> : null}
              </div>
              <div className="report-item-actions">
                <StatusChip status={schedule.lastStatus} />
                <label className="check" title={t('dashboards.report.enabled')}>
                  <input type="checkbox" checked={schedule.enabled} disabled={busy} onChange={(event) => act(() => toggleReportScheduleAction(projectId, dashboardId, schedule.id, event.target.checked))} />
                  <span className="sr-only">{t('dashboards.report.enabled')}</span>
                </label>
                <button type="button" className="icon-btn" aria-label={t('common.edit')} title={t('common.edit')} onClick={() => setDraft(draftFrom(schedule, schedule.channelId, timeZone, initialRange))}>
                  <Icon name="edit" size={14} />
                </button>
                {confirm === schedule.id ? (
                  <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => act(() => deleteReportScheduleAction(projectId, dashboardId, schedule.id))}>
                    {t('dashboards.report.schedule.deleteConfirm')}
                  </button>
                ) : (
                  <button type="button" className="icon-btn" aria-label={t('common.delete')} title={t('common.delete')} onClick={() => setConfirm(schedule.id)}>
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="report-empty small muted">{t('dashboards.report.schedules.empty')}</div>
      )}
      {!overview.linksReady ? <Notice tone="warn">{t('dashboards.report.noPublicUrl')}</Notice> : null}
      {error ? <Notice tone="crit">{error}</Notice> : null}
      <div className="row wrap">
        <button type="button" className="btn" onClick={() => setDraft(draftFrom(null, overview.channels.find((channel) => channel.enabled)?.id ?? overview.channels[0].id, timeZone, initialRange))}>
          <Icon name="plus" size={14} />
          {t('dashboards.report.schedule.new')}
        </button>
      </div>
    </div>
  );
}

function RunRow({ run }: { run: RunView }) {
  const t = useTranslator();
  const format = useFormat();
  const message = useMessage();
  const text = usePeriodText();
  const period = run.period ? text(run.period) : null;
  return (
    <li className="report-item">
      <div className="report-item-main">
        <b className="small">{format.dateTime(run.createdAt)}</b>
        <span className="xs muted">
          {t(`dashboards.report.trigger.${run.trigger}`)}
          {run.channelName ? ` · #${run.channelName}` : ''}
          {period ? ` · ${period.from} – ${period.to}` : hasKey(`dashboards.report.range.${run.range}`) ? ` · ${t(`dashboards.report.range.${run.range}` as MessageKey)}` : ''}
          {run.by ? ` · ${run.by}` : ''}
        </span>
        {run.error ? <span className="xs error-text">{message(run.error)}</span> : null}
      </div>
      <div className="report-item-actions">
        <StatusChip status={run.status} />
        {run.links.map((link) => (
          <a key={link.format} className="btn btn-sm" href={withBasePath(link.path)} download>
            <Icon name="download" size={12} />
            {t(`dashboards.report.format.${link.format}`)}
          </a>
        ))}
      </div>
    </li>
  );
}

function HistoryTab({ projectId, dashboardId, overview }: { projectId: string; dashboardId: string; overview: ReportOverview }) {
  const t = useTranslator();
  const paged = usePaged({ items: overview.runs, next: overview.runsNext }, (cursor) => reportRunsAction(projectId, dashboardId, cursor));
  return (
    <div className="stack">
      <p className="small muted">{t('dashboards.report.history.lede', { days: REPORT_LINK_DAYS })}</p>
      {paged.items.length ? (
        <ul className="report-list">
          {paged.items.map((run) => (
            <RunRow key={run.id} run={run} />
          ))}
        </ul>
      ) : (
        <div className="report-empty small muted">{t('dashboards.report.history.empty')}</div>
      )}
      <LoadMore shown={paged.items.length} next={paged.next} pending={paged.pending} error={paged.error} onMore={paged.loadMore} />
    </div>
  );
}

export function ReportModal({ projectId, projectSlug, dashboardId, range, onClose }: { projectId: string; projectSlug: string; dashboardId: string; range: DashboardRange; onClose: () => void }) {
  const allowed = useAllowed();
  const t = useTranslator();
  const message = useMessage();
  const [tab, setTab] = useState<Tab>('export');
  const [overview, setOverview] = useState<ReportOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canReport = allowed('dashboards.reports');
  const tabs: Tab[] = canReport ? ['export', 'send', 'schedules', 'history'] : ['export'];

  useEffect(() => {
    if (!canReport) return;
    let live = true;
    void reportOverviewAction(projectId, dashboardId).then((result) => {
      if (!live) return;
      if ('error' in result) setError(result.error);
      else setOverview(result.overview);
    });
    return () => {
      live = false;
    };
  }, [canReport, projectId, dashboardId]);

  const body = () => {
    if (tab === 'export') return <ExportTab projectId={projectId} dashboardId={dashboardId} initialRange={range} />;
    if (error) return <Notice tone="crit">{message(error)}</Notice>;
    if (!overview) return <InlineSkeleton lines={4} />;
    if (tab === 'send') return <SendTab projectId={projectId} dashboardId={dashboardId} projectSlug={projectSlug} overview={overview} initialRange={range} onOverview={setOverview} />;
    if (tab === 'schedules') return <SchedulesTab projectId={projectId} dashboardId={dashboardId} projectSlug={projectSlug} overview={overview} initialRange={range} onOverview={setOverview} />;
    return <HistoryTab projectId={projectId} dashboardId={dashboardId} overview={overview} />;
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboards.report.title')}
      size="lg"
      className="report-modal"
      footer={
        <button type="button" className="btn" onClick={onClose}>
          {t('common.close')}
        </button>
      }
    >
      <div className="report-dialog">
        {tabs.length > 1 ? (
          <div className="impact-tabs" role="tablist" aria-label={t('dashboards.report.title')}>
            {tabs.map((item) => (
              <button key={item} type="button" role="tab" id={`report-tab-${item}`} aria-selected={tab === item} aria-controls="report-pane" className={cn('impact-tab', tab === item && 'is-on')} onClick={() => setTab(item)}>
                <Icon name={TAB_ICON[item]} size={14} />
                <span>{t(`dashboards.report.tab.${item}`)}</span>
                {item === 'schedules' && overview?.schedules.length ? <span className="impact-tab-count">{overview.schedules.length}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="report-pane" id="report-pane" role="tabpanel" aria-labelledby={`report-tab-${tab}`}>
          {body()}
        </div>
      </div>
    </Modal>
  );
}
