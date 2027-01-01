'use client';

import type { ForecastUnit } from '@/core/planning/forecast';
import { DAY_MS } from '@/core/planning/forecast';
import type { Verdict } from '@/core/planning/chaos';
import type { MessageKey } from '@/shared/i18n/translate';
import { useNumberLocale, useTranslator } from '@/shared/i18n/provider';
import { useTimeZone } from '@/shared/lib/clock';
import { useFormat } from '@/shared/lib/format';
import { Chip } from '@/shared/ui/primitives';

export function useUnitValue() {
  const format = useFormat();
  return (unit: ForecastUnit | 'ms', value: number | null | undefined): string => {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    if (unit === 'bytes') return format.bytes(value);
    if (unit === 'rate') return format.rate(value);
    if (unit === 'pct') return format.percent(value / 100, value < 10 ? 1 : 0);
    if (unit === 'ms') return `${format.number(value, value < 10 ? 1 : 0)} ms`;
    return format.number(value, value < 10 && !Number.isInteger(value) ? 1 : 0);
  };
}

export function metricLabel(t: ReturnType<typeof useTranslator>, key: string): string {
  return t(`forecast.metric.${key}` as MessageKey);
}

export function useDay() {
  const locale = useNumberLocale();
  const timeZone = useTimeZone();
  return (at: number) => new Date(at).toLocaleDateString(locale, { dateStyle: 'medium', timeZone });
}

export function useWhen() {
  const t = useTranslator();
  const format = useFormat();
  const day = useDay();
  return (at: number | null | undefined, now: number, options: { extrapolated?: boolean; already?: boolean } = {}): string => {
    if (options.already) return t('forecast.when.already');
    if (at === null || at === undefined) return t('forecast.when.never');
    const days = Math.max(0, (at - now) / DAY_MS);
    const date = day(at);
    if (options.extrapolated) return t('forecast.when.extrapolated', { days: format.number(days, 0), date });
    return t('forecast.when.in', { days: format.number(days, days < 10 ? 1 : 0), date });
  };
}

const VERDICT_TONE: Record<Verdict, 'ok' | 'crit' | 'warn' | 'muted'> = { passed: 'ok', failed: 'crit', aborted: 'warn', inconclusive: 'muted' };

export function VerdictChip({ verdict }: { verdict: Verdict | null }) {
  const t = useTranslator();
  if (!verdict) return <Chip tone="muted">{t('chaos.verdict.none')}</Chip>;
  return <Chip tone={VERDICT_TONE[verdict]}>{t(`chaos.verdict.${verdict}` as MessageKey)}</Chip>;
}

export function toLocalInput(at: number | null): string {
  if (!at) return '';
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const at = new Date(value).getTime();
  return Number.isFinite(at) ? at : null;
}
