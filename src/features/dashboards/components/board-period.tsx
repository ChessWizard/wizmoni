'use client';

import { useMemo, useState } from 'react';
import type { BoardPeriod, DashboardWindow } from '@/core/dashboards/model';
import { MAX_WINDOW_DAYS, isDashboardWindow } from '@/core/dashboards/model';
import { RANGES } from '@/core/metrics/tiers';
import { customWindow, dateInput, periodPresets } from '@/core/reports/model';
import { NUMBER_LOCALE } from '@/shared/i18n/config';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from '@/shared/lib/clock';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';
import { Icon } from '@/shared/ui/icons';
import { Modal } from '@/shared/ui/interactive';

export interface CustomPeriod extends DashboardWindow {
  startDate: string;
  endDate: string;
}

export type PeriodError = 'dashboards.period.error' | 'dashboards.period.error.order' | 'dashboards.period.error.future' | 'dashboards.period.error.tooLong';

export function resolvePeriod(startDate: string, endDate: string, timeZone: string, now: number): CustomPeriod | { error: PeriodError } {
  const window = customWindow({ startDate, endDate, timeZone, now });
  if ('error' in window) {
    const reason = window.error.split('.').pop();
    return { error: reason === 'order' || reason === 'future' || reason === 'tooLong' ? `dashboards.period.error.${reason}` : 'dashboards.period.error' };
  }
  if (window.to - window.from > MAX_WINDOW_DAYS * 86_400_000) return { error: 'dashboards.period.error.tooLong' };
  return { ...window, startDate, endDate };
}

export function usePeriodText(): (window: DashboardWindow) => { from: string; to: string; length: string } {
  const locale = useLocale();
  const timeZone = useTimeZone();
  const format = useFormat();
  return useMemo(() => {
    const formatter = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { dateStyle: 'medium', timeStyle: 'short', timeZone });
    return (window: DashboardWindow) => ({ from: formatter.format(window.from), to: formatter.format(window.to - 1), length: format.duration(Math.max(1, Math.round((window.to - window.from) / 60_000)) * 60) });
  }, [locale, timeZone, format]);
}

export function useShortPeriod(): (window: DashboardWindow) => string {
  const locale = useLocale();
  const timeZone = useTimeZone();
  return useMemo(() => {
    const days = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { day: 'numeric', month: 'short', timeZone });
    const times = new Intl.DateTimeFormat(NUMBER_LOCALE[locale], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone });
    const midnight = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
    return (window: DashboardWindow) => {
      const whole = midnight.format(window.from) === '00:00' && midnight.format(window.to) === '00:00';
      return (whole ? days : times).formatRange(window.from, window.to - (whole ? 1 : 0));
    };
  }, [locale, timeZone]);
}

export function usePeriodLabel(): (period: BoardPeriod) => string {
  const t = useTranslator();
  const text = usePeriodText();
  return (period) => (isDashboardWindow(period) ? t('dashboards.report.period.summary', text(period)) : period);
}

export function PeriodModal({ current, fallback, onApply, onClose }: { current: CustomPeriod | null; fallback: keyof typeof RANGES; onApply: (period: CustomPeriod) => void; onClose: () => void }) {
  const t = useTranslator();
  const timeZone = useTimeZone();
  const now = useNow();
  const text = usePeriodText();
  const [value, setValue] = useState(() => {
    if (current) return { startDate: current.startDate, endDate: current.endDate };
    const at = Date.now();
    return { startDate: dateInput(at - RANGES[fallback].seconds * 1000, timeZone), endDate: dateInput(at, timeZone) };
  });
  const presets = useMemo(() => periodPresets(now, timeZone), [now, timeZone]);
  const check = resolvePeriod(value.startDate, value.endDate, timeZone, now);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboards.period.title')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={'error' in check}
            onClick={() => {
              const applied = resolvePeriod(value.startDate, value.endDate, timeZone, Date.now());
              if (!('error' in applied)) onApply(applied);
            }}
          >
            {t('dashboards.period.apply')}
          </button>
        </>
      }
    >
      <div className="report-period-custom">
        <p className="small muted">{t('dashboards.period.hint')}</p>
        <div className="report-presets" role="group" aria-label={t('dashboards.report.period.presets')}>
          {presets.map((preset) => {
            const on = preset.startDate === value.startDate && preset.endDate === value.endDate;
            return (
              <button key={preset.key} type="button" className={cn('chip-btn', on && 'is-on')} aria-pressed={on} onClick={() => setValue({ startDate: preset.startDate, endDate: preset.endDate })}>
                {t(`dashboards.report.period.preset.${preset.key}`)}
              </button>
            );
          })}
        </div>
        <div className="report-period-inputs">
          <div className="field">
            <label htmlFor="board-period-start">{t('dashboards.report.period.start')}</label>
            <input id="board-period-start" className="input" type="datetime-local" step={60} required value={value.startDate} onChange={(event) => setValue((old) => ({ ...old, startDate: event.target.value }))} />
          </div>
          <div className="field">
            <label htmlFor="board-period-end">{t('dashboards.report.period.end')}</label>
            <input id="board-period-end" className="input" type="datetime-local" step={60} required value={value.endDate} onChange={(event) => setValue((old) => ({ ...old, endDate: event.target.value }))} />
          </div>
        </div>
        {'error' in check ? (
          <span className="xs error-text" role="alert">
            {t(check.error)}
          </span>
        ) : (
          <span className="xs muted">
            <Icon name="calendar" size={12} /> {t('dashboards.report.period.summary', text(check))}
          </span>
        )}
        <span className="xs muted">{t('dashboards.period.zone', { zone: timeZone })}</span>
      </div>
    </Modal>
  );
}
