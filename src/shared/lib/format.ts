'use client';

import { useMemo } from 'react';
import { formatAgo, formatBytes, formatCompact, formatDuration, formatNumber, formatPercent, formatRate } from '@/core/format/units';
import { useNumberLocale } from '@/shared/i18n/provider';
import { useNow, useTimeZone } from './clock';

/** Number formatting bound to the viewer's locale. */
export function useFormat() {
  const locale = useNumberLocale();
  const now = useNow();
  const timeZone = useTimeZone();
  return useMemo(
    () => ({
      number: (value: number | null | undefined, digits = 0) => formatNumber(value, locale, digits),
      amount: ({ count, about }: { count: number; about: boolean }) => `${about ? '≈ ' : ''}${formatNumber(count, locale, 0)}`,
      compact: (value: number | null | undefined) => formatCompact(value, locale),
      rate: (value: number | null | undefined) => formatRate(value, locale),
      bytes: (value: number | null | undefined) => formatBytes(value, locale),
      percent: (value: number | null | undefined, digits = 1) => formatPercent(value, locale, digits),
      duration: (seconds: number | null | undefined) => formatDuration(seconds, locale),
      ago: (at: number | Date | null | undefined) => formatAgo(at, now, locale),
      date: (at: number | string | Date | null | undefined, zone: string = timeZone) =>
        at === null || at === undefined ? '—' : new Date(at).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: zone }),
      day: (at: number | Date | null | undefined) => (at === null || at === undefined ? '—' : new Date(at).toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' })),
      time: (at: number | Date) => new Date(at).toLocaleTimeString(locale, { timeStyle: 'medium', timeZone }),
      dateTime: (at: number | string | Date | null | undefined) =>
        at === null || at === undefined ? '—' : new Date(at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone }),
    }),
    [locale, now, timeZone],
  );
}
