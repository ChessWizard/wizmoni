import type { ResourceKind } from '@/core/resources/kinds';
import type { Sample } from './forecast';
import { DAY_MS, HOUR_MS, cleanSamples } from './forecast';

export const RATE_KEYS: Partial<Record<ResourceKind, string>> = { api: 'api.request_rate', webapp: 'api.request_rate', proxy: 'px.request_rate', worker: 'worker.arrival_rate' };

export interface EntryProfile {
  entryId: string;
  days: number;
  meanRate: number | null;
  peakRate: number | null;
  peakFactor: number | null;
  dailyVolume: number | null;
  growthPerWeek: number | null;
  growthPct: number | null;
}

const SUFFIX: Record<string, number> = { k: 1e3, bin: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, milyon: 1e6, b: 1e9, bn: 1e9, g: 1e9, billion: 1e9, milyar: 1e9 };

export function parseVolume(text: string): number | null {
  const compact = text.trim().toLowerCase().replace(/[\s_']/g, '');
  const match = /^([\d.,]+)([a-z]*)$/.exec(compact);
  if (!match) return null;
  const [, digits, suffix] = match;
  let normal: string;
  if (!suffix && /^\d{1,3}([.,]\d{3})+$/.test(digits)) normal = digits.replace(/[.,]/g, '');
  else if (/^\d+([.,]\d+)?$/.test(digits)) normal = digits.replace(',', '.');
  else return null;
  const base = Number(normal);
  if (!Number.isFinite(base) || base <= 0) return null;
  if (!suffix) return base;
  const factor = SUFFIX[suffix];
  return factor ? base * factor : null;
}

export function entryProfile(entryId: string, hourly: Sample[], now: number): EntryProfile {
  const samples = cleanSamples(hourly).filter((sample) => sample.at <= now && sample.value >= 0);
  const week = samples.filter((sample) => sample.at >= now - 7 * DAY_MS);
  const empty: EntryProfile = { entryId, days: 0, meanRate: null, peakRate: null, peakFactor: null, dailyVolume: null, growthPerWeek: null, growthPct: null };
  if (week.length < 6) return empty;
  const meanRate = week.reduce((total, sample) => total + sample.value, 0) / week.length;
  const peakRate = Math.max(...week.map((sample) => sample.value));
  const days = new Map<number, number[]>();
  for (const sample of samples) {
    const day = Math.floor(sample.at / DAY_MS) * DAY_MS;
    const list = days.get(day) ?? [];
    list.push(sample.value);
    days.set(day, list);
  }
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const daily = [...days.entries()]
    .filter(([day, values]) => day < today && values.length >= 18)
    .map(([day, values]) => ({ day, volume: (values.reduce((total, value) => total + value, 0) / values.length) * (DAY_MS / 1000) }))
    .sort((a, b) => a.day - b.day);
  let growthPerWeek: number | null = null;
  if (daily.length >= 7) {
    const xs = daily.map((item) => (item.day - daily[0].day) / DAY_MS);
    const ys = daily.map((item) => item.volume);
    const mx = xs.reduce((total, value) => total + value, 0) / xs.length;
    const my = ys.reduce((total, value) => total + value, 0) / ys.length;
    let sxx = 0;
    let sxy = 0;
    for (let index = 0; index < xs.length; index++) {
      sxx += (xs[index] - mx) ** 2;
      sxy += (xs[index] - mx) * (ys[index] - my);
    }
    growthPerWeek = sxx > 0 ? (sxy / sxx) * 7 : null;
  }
  const dailyVolume = meanRate * (DAY_MS / 1000);
  return {
    entryId,
    days: Math.round(((week[week.length - 1].at - week[0].at) / DAY_MS + 1 / 24) * 10) / 10,
    meanRate,
    peakRate,
    peakFactor: meanRate > 0 ? Math.max(1, peakRate / meanRate) : null,
    dailyVolume,
    growthPerWeek,
    growthPct: growthPerWeek !== null && dailyVolume > 0 ? growthPerWeek / dailyVolume : null,
  };
}

export function peakRateFor(dailyVolume: number, peakFactor: number): number {
  return (dailyVolume / (DAY_MS / 1000)) * Math.max(1, peakFactor);
}

export function factorForVolume(dailyVolume: number, peakFactor: number, currentRate: number | null): number | null {
  if (!currentRate || currentRate <= 0 || dailyVolume <= 0) return null;
  return peakRateFor(dailyVolume, peakFactor) / currentRate;
}

export function volumeAtFactor(currentRate: number | null, factor: number, peakFactor: number): number | null {
  if (!currentRate || currentRate <= 0 || factor <= 0) return null;
  return ((currentRate * factor) / Math.max(1, peakFactor)) * (DAY_MS / 1000);
}

export function weeksToVolume(profile: Pick<EntryProfile, 'dailyVolume' | 'growthPerWeek'>, targetDaily: number | null): number | null {
  if (targetDaily === null || profile.dailyVolume === null) return null;
  if (targetDaily <= profile.dailyVolume) return 0;
  if (!profile.growthPerWeek || profile.growthPerWeek <= 0) return null;
  return (targetDaily - profile.dailyVolume) / profile.growthPerWeek;
}

export function dateAfterWeeks(now: number, weeks: number | null): number | null {
  return weeks === null ? null : now + weeks * 7 * DAY_MS;
}

export const HOURS_IN_WEEK = (7 * DAY_MS) / HOUR_MS;
