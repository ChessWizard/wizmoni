'use client';

import { useId, useState, useTransition } from 'react';
import type { FlowPause, FlowTiming, FlowWindow, RunningRule } from '@/core/botflow/schedule';
import { CLOSED_TEXT_MAX, MAX_FLOW_WINDOWS, RUNNING_RULES, emptyTiming, isTimed, opensAt, overnight, phaseOf, timingNow } from '@/core/botflow/schedule';
import { dateInput, parseDateInput, wallTime, zonedEpoch } from '@/core/reports/model';
import type { FlowCardView } from '@/services/bots/flow-views';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { timeZones } from '@/shared/lib/zones';
import { Icon } from '@/shared/ui/icons';
import { HelpTip } from '@/shared/ui/help-tip';
import { Modal } from '@/shared/ui/interactive';
import { Chip, Notice } from '@/shared/ui/primitives';
import { SelectBox } from '@/shared/ui/select-box';
import { pauseFlowAction, saveFlowTimingAction } from '../flow-actions';
import { errorText } from './bits';

const WEEK = [1, 2, 3, 4, 5, 6, 0] as const;
const WORKDAYS = [1, 2, 3, 4, 5];
const DAY_MS = 86_400_000;

export type TimedFlow = Pick<FlowCardView, 'id' | 'name' | 'enabled' | 'version' | 'timing'>;

export function FlowState({ flow }: { flow: Pick<FlowCardView, 'enabled' | 'version' | 'changed' | 'timing'> }) {
  const t = useTranslator();
  const format = useFormat();
  const now = useNow();
  const { phase, until } = phaseOf(flow, now);
  const version = format.number(flow.version);
  const when = until === null ? '' : format.dateTime(until);
  const live =
    phase === 'draft' ? (
      <Chip tone="muted">{t('botflow.state.draft')}</Chip>
    ) : phase === 'off' ? (
      <Chip tone="muted">{t('botflow.state.off', { version })}</Chip>
    ) : phase === 'live' ? (
      <Chip tone="ok" {...(when ? { title: t('botflow.state.until', { time: when }) } : {})}>
        {t('botflow.state.live', { version })}
      </Chip>
    ) : phase === 'paused' ? (
      <Chip tone="warn">{when ? t('botflow.state.pausedUntil', { time: when }) : t('botflow.state.paused')}</Chip>
    ) : phase === 'ended' ? (
      <Chip tone="muted">{t('botflow.state.ended')}</Chip>
    ) : (
      <Chip tone="info">{t(phase === 'scheduled' ? 'botflow.state.scheduled' : 'botflow.state.resting', { time: when || '—' })}</Chip>
    );
  return (
    <>
      {live}
      {flow.version > 0 && flow.enabled && phase === 'live' && isTimed(flow.timing) ? (
        <Chip tone="muted" title={t('botflow.timing.has')}>
          <Icon name="calendar" size={11} />
          {t('botflow.timing.short')}
        </Chip>
      ) : null}
      {flow.version > 0 && flow.changed ? <Chip tone="warn">{t('botflow.state.changed')}</Chip> : null}
    </>
  );
}

interface TimingForm {
  zone: string;
  from: string;
  until: string;
  windows: FlowWindow[];
  running: RunningRule;
  closedText: string;
}

function toForm(timing: FlowTiming, zone: string): TimingForm {
  const at = (value: string | null) => (value ? dateInput(Date.parse(value), zone) : '');
  return { zone, from: at(timing.from), until: at(timing.until), windows: timing.windows, running: timing.running, closedText: timing.closedText };
}

function toIso(value: string, zone: string): string | null {
  const wall = parseDateInput(value);
  return wall ? new Date(zonedEpoch(wall, zone)).toISOString() : null;
}

function fromForm(form: TimingForm, pause: FlowPause | null): FlowTiming {
  return { zone: form.zone, from: toIso(form.from, form.zone), until: toIso(form.until, form.zone), windows: form.windows, running: form.running, closedText: form.closedText, pause };
}

function WindowRow({ window, index, onWindow, onRemove }: { window: FlowWindow; index: number; onWindow: (window: FlowWindow) => void; onRemove: () => void }) {
  const t = useTranslator();
  const number = index + 1;
  const toggle = (day: number) => {
    const days = window.days.includes(day) ? window.days.filter((item) => item !== day) : [...window.days, day];
    onWindow({ ...window, days: days.sort((a, b) => a - b) });
  };
  return (
    <li className="ft-window">
      <div className="ft-days" role="group" aria-label={t('botflow.timing.daysOf', { number })}>
        {WEEK.map((day) => (
          <button key={day} type="button" className={cn('ft-day', window.days.includes(day) && 'is-on')} aria-pressed={window.days.includes(day)} aria-label={t(`botflow.timing.day.${day}`)} title={t(`botflow.timing.day.${day}`)} onClick={() => toggle(day)}>
            {t(`botflow.timing.dayShort.${day}`)}
          </button>
        ))}
      </div>
      <div className="ft-hours">
        <input type="time" className="input input-sm" value={window.from} aria-label={t('botflow.timing.opensOf', { number })} onChange={(event) => event.target.value && onWindow({ ...window, from: event.target.value.slice(0, 5) })} />
        <span aria-hidden="true">–</span>
        <input type="time" className="input input-sm" value={window.to} aria-label={t('botflow.timing.closesOf', { number })} onChange={(event) => event.target.value && onWindow({ ...window, to: event.target.value.slice(0, 5) })} />
        {overnight(window) ? <small className="faint">{t('botflow.timing.nextDay')}</small> : null}
        <button type="button" className="icon-btn" aria-label={t('botflow.timing.removeHours', { number })} title={t('botflow.timing.removeHours', { number })} onClick={onRemove}>
          <Icon name="x" size={13} />
        </button>
      </div>
      {window.days.length ? null : <span className="error-text xs">{t('botflow.timing.error.days')}</span>}
    </li>
  );
}

function RunningChoice({ value, name, stopHint = '', onValue }: { value: RunningRule; name: string; stopHint?: string; onValue: (value: RunningRule) => void }) {
  const t = useTranslator();
  return (
    <fieldset className="bt-begin" role="radiogroup">
      <legend>{t('botflow.timing.running')}</legend>
      {RUNNING_RULES.map((rule) => (
        <label key={rule} className="check bf-check">
          <input type="radio" name={name} checked={value === rule} onChange={() => onValue(rule)} />
          <span>
            {t(`botflow.timing.running.${rule}`)}
            <small>{(rule === 'stop' && stopHint) || t(`botflow.timing.runningHint.${rule}`)}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function NowLine({ timing, live }: { timing: FlowTiming; live: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const locale = useLocale();
  const now = useNow();
  if (!live) return <Notice tone="info">{t('botflow.timing.notLive')}</Notice>;
  const { state, until } = timingNow(timing, now);
  const opens = state === 'open' ? null : opensAt(timing, now);
  const zone = timing.zone || 'UTC';
  const time = (at: number) => new Date(at).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
  const text =
    state === 'open'
      ? until === null
        ? t('botflow.timing.now.open')
        : t('botflow.timing.now.openUntil', { time: time(until), ago: format.duration((until - now) / 1000) })
      : opens === null
        ? t(state === 'paused' ? 'botflow.timing.now.paused' : 'botflow.timing.now.closed')
        : t('botflow.timing.now.opens', { time: time(opens), ago: format.duration((opens - now) / 1000) });
  return <Notice tone={state === 'open' ? 'ok' : opens === null ? 'warn' : 'info'}>{text}</Notice>;
}

export function FlowSchedule({ botId, flow, timeZone, onSaved, onClose }: { botId: string; flow: TimedFlow; timeZone: string; onSaved: (timing: FlowTiming) => void; onClose: () => void }) {
  const t = useTranslator();
  const id = useId();
  const browser = useTimeZone();
  const [form, setForm] = useState<TimingForm>(() => toForm(flow.timing, flow.timing.zone || timeZone || browser));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<TimingForm>) => {
    setError(null);
    setForm((now) => ({ ...now, ...patch }));
  };
  const timing = fromForm(form, flow.timing.pause);
  const upside = timing.from && timing.until && Date.parse(timing.from) >= Date.parse(timing.until);
  const wrong = upside ? 'botflow.timing.error.order' : form.windows.some((window) => !window.days.length) ? 'botflow.timing.error.days' : null;
  const save = (next: FlowTiming) =>
    start(async () => {
      const result = await saveFlowTimingAction(botId, flow.id, next);
      if ('error' in result) return setError(result.error);
      onSaved(result.timing);
      onClose();
    });
  const addWindow = () => set({ windows: [...form.windows, form.windows.length ? { ...form.windows[form.windows.length - 1], days: [6, 0].filter((day) => !form.windows.some((window) => window.days.includes(day))) } : { days: WORKDAYS, from: '09:00', to: '18:00' }] });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('botflow.timing.title', { name: flow.name })}
      footer={
        <>
          {isTimed(flow.timing) || flow.timing.closedText ? (
            <button type="button" className="btn btn-ghost ft-clear" disabled={pending} onClick={() => save(emptyTiming())}>
              {t('botflow.timing.clear')}
            </button>
          ) : null}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || wrong !== null} onClick={() => save(timing)}>
            {pending ? <Icon name="refresh" size={14} className="spin" /> : null}
            {t('common.save')}
          </button>
        </>
      }
    >
      <div className="form">
        <p className="small muted">{t('botflow.timing.lede')}</p>
        {wrong ? null : <NowLine timing={timing} live={flow.version > 0 && flow.enabled} />}
        <div className="field">
          <label htmlFor={`${id}-zone`}>{t('botflow.timing.zone')}</label>
          <SelectBox id={`${id}-zone`} className="select" value={form.zone} onChange={(event) => set({ zone: event.target.value })}>
            {(timeZones().includes(form.zone) ? timeZones() : [form.zone, ...timeZones()]).map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </SelectBox>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor={`${id}-from`}>{t('botflow.timing.from')}</label>
            <input id={`${id}-from`} type="datetime-local" className="input" value={form.from} onChange={(event) => set({ from: event.target.value })} />
            <span className="hint">{t('botflow.timing.fromHint')}</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-until`}>{t('botflow.timing.until')}</label>
            <input id={`${id}-until`} type="datetime-local" className="input" value={form.until} aria-invalid={Boolean(upside)} onChange={(event) => set({ until: event.target.value })} />
            <span className="hint">{t('botflow.timing.untilHint')}</span>
          </div>
        </div>
        <fieldset className="ft-week">
          <legend>
            {t('botflow.timing.hours')}
            <HelpTip label={t('botflow.timing.hours')}>{t('botflow.timing.hoursHint')}</HelpTip>
          </legend>
          {form.windows.length ? (
            <ul>
              {form.windows.map((window, index) => (
                <WindowRow key={index} window={window} index={index} onWindow={(next) => set({ windows: form.windows.map((item, at) => (at === index ? next : item)) })} onRemove={() => set({ windows: form.windows.filter((_, at) => at !== index) })} />
              ))}
            </ul>
          ) : (
            <p className="hint">{t('botflow.timing.always')}</p>
          )}
          {form.windows.length < MAX_FLOW_WINDOWS ? (
            <button type="button" className="btn btn-sm" onClick={addWindow}>
              <Icon name="plus" size={13} />
              {t('botflow.timing.addHours')}
            </button>
          ) : null}
        </fieldset>
        <RunningChoice value={form.running} name={`${id}-running`} onValue={(running) => set({ running })} />
        <div className="field">
          <label htmlFor={`${id}-text`}>{t('botflow.timing.closedText')}</label>
          <textarea id={`${id}-text`} className="textarea is-text bf-area" rows={3} maxLength={CLOSED_TEXT_MAX} value={form.closedText} placeholder={t('botflow.timing.closedPlaceholder')} onChange={(event) => set({ closedText: event.target.value })} />
          <span className="hint">
            {t('botflow.timing.closedHint')}{' '}
            <button type="button" className="link-button" onClick={() => set({ closedText: `${form.closedText.trimEnd()}${form.closedText.trim() ? ' ' : ''}{{opens|datetime}}` })}>
              {t('botflow.timing.closedInsert')}
            </button>
          </span>
        </div>
        {error ?? wrong ? (
          <p className="error-text small" role="alert">
            {errorText(t, error ?? wrong ?? '')}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

function laterToday(now: number, zone: string): { key: 'hour' | 'tomorrow' | 'monday'; at: string }[] {
  const day = (ahead: number) => {
    const wall = wallTime(now + ahead * DAY_MS, zone);
    return dateInput(zonedEpoch({ ...wall, hour: 9, minute: 0 }, zone), zone);
  };
  const today = wallTime(now, zone);
  const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay();
  return [
    { key: 'hour', at: dateInput(now + 3_600_000, zone) },
    { key: 'tomorrow', at: day(1) },
    { key: 'monday', at: day((8 - weekday) % 7 || 7) },
  ];
}

export function FlowPauseDialog({ botId, flow, timeZone, onSaved, onClose }: { botId: string; flow: TimedFlow; timeZone: string; onSaved: (timing: FlowTiming) => void; onClose: () => void }) {
  const t = useTranslator();
  const id = useId();
  const now = useNow();
  const browser = useTimeZone();
  const zone = flow.timing.zone || timeZone || browser;
  const [until, setUntil] = useState('');
  const [running, setRunning] = useState<RunningRule>('finish');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const at = toIso(until, zone);
  const past = at !== null && Date.parse(at) <= now;
  const save = () =>
    start(async () => {
      const result = await pauseFlowAction(botId, flow.id, { until: at, running });
      if ('error' in result) return setError(result.error);
      onSaved(result.timing);
      onClose();
    });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('botflow.pause.title', { name: flow.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" disabled={pending || past} onClick={save}>
            <Icon name={pending ? 'refresh' : 'pause'} size={14} className={pending ? 'spin' : undefined} />
            {t('botflow.pause.do')}
          </button>
        </>
      }
    >
      <div className="form">
        <p>{t('botflow.pause.lede')}</p>
        <div className="field">
          <label htmlFor={`${id}-until`}>{t('botflow.pause.until')}</label>
          <input id={`${id}-until`} type="datetime-local" className="input" value={until} aria-invalid={past} onChange={(event) => (setError(null), setUntil(event.target.value))} />
          <span className="row wrap">
            {laterToday(now, zone).map((item) => (
              <button key={item.key} type="button" className="chip-btn" onClick={() => setUntil(item.at)}>
                {t(`botflow.pause.quick.${item.key}`)}
              </button>
            ))}
            {until ? (
              <button type="button" className="chip-btn" onClick={() => setUntil('')}>
                {t('botflow.pause.byHand')}
              </button>
            ) : null}
          </span>
          <span className="hint">{t(until ? 'botflow.pause.untilHint' : 'botflow.pause.handHint', { zone })}</span>
        </div>
        <RunningChoice value={running} name={`${id}-running`} stopHint={t('botflow.pause.stopHint')} onValue={setRunning} />
        {error || past ? (
          <p className="error-text small" role="alert">
            {errorText(t, error ?? 'botflow.timing.error.past')}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
