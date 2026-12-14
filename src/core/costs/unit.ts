import { DAYS_PER_MONTH } from './rates';
import { addDays } from './query';

export const UNIT_PER = 1000;
export const UNIT_RANGES = ['7d', '30d', '90d'] as const;
export type UnitRange = (typeof UNIT_RANGES)[number];
export const UNIT_RANGE_DAYS: Record<UnitRange, number> = { '7d': 7, '30d': 30, '90d': 90 };

export function unitRange(value: string | undefined): UnitRange {
  return (UNIT_RANGES as readonly string[]).includes(value ?? '') ? (value as UnitRange) : '30d';
}
export const MIN_DAY_HOURS = 20;

export interface HourlyRate {
  at: number;
  rate: number;
}

export interface DayVolume {
  volume: number;
  hours: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

export function localDay(at: number, timeZone: string): string {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timeZone, formatter);
  }
  return formatter.format(new Date(at));
}

export function validTimeZone(timeZone: string): boolean {
  try {
    localDay(0, timeZone);
    return true;
  } catch {
    return false;
  }
}

export function dailyVolumes(points: HourlyRate[], timeZone: string): Map<string, DayVolume> {
  const out = new Map<string, DayVolume>();
  for (const point of points) {
    if (!Number.isFinite(point.rate) || point.rate < 0) continue;
    const day = localDay(point.at, timeZone);
    const current = out.get(day) ?? { volume: 0, hours: 0 };
    current.volume += point.rate * 3600;
    current.hours += 1;
    out.set(day, current);
  }
  return out;
}

export interface UnitDay {
  day: string;
  cost: number | null;
  volume: number | null;
  unit: number | null;
  counted: boolean;
}

export interface UnitSummary {
  cost: number;
  volume: number;
  unit: number | null;
  days: number;
  perDay: number | null;
}

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function countedDay(cost: number | undefined, volume: DayVolume | undefined): boolean {
  return cost !== undefined && volume !== undefined && volume.hours >= MIN_DAY_HOURS && volume.volume > 0;
}

export function unitDays(costs: Map<string, number>, volumes: Map<string, DayVolume>, from: string, to: string): UnitDay[] {
  const out: UnitDay[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const cost = costs.get(day);
    const volume = volumes.get(day);
    const counted = countedDay(cost, volume);
    out.push({
      day,
      cost: cost === undefined ? null : round(cost),
      volume: volume ? Math.round(volume.volume) : null,
      unit: counted && cost !== undefined && volume ? round((cost / volume.volume) * UNIT_PER) : null,
      counted,
    });
  }
  return out;
}

export function unitSummary(days: UnitDay[]): UnitSummary {
  let cost = 0;
  let volume = 0;
  let counted = 0;
  for (const day of days) {
    if (!day.counted || day.cost === null || day.volume === null) continue;
    cost += day.cost;
    volume += day.volume;
    counted += 1;
  }
  return { cost: round(cost), volume: Math.round(volume), unit: volume > 0 ? round((cost / volume) * UNIT_PER) : null, days: counted, perDay: counted ? Math.round(volume / counted) : null };
}

export interface UnitShare {
  key: string;
  label: string;
  resourceId: string | null;
  kind: string | null;
  cost: number;
  unit: number | null;
  share: number;
}

export function unitShares(groups: { key: string; label: string; resourceId: string | null; kind: string | null; byDay: Map<string, number> }[], days: UnitDay[]): UnitShare[] {
  const counted = days.filter((day) => day.counted);
  const volume = counted.reduce((sum, day) => sum + (day.volume ?? 0), 0);
  const total = counted.reduce((sum, day) => sum + (day.cost ?? 0), 0);
  return groups
    .map((group) => {
      const cost = counted.reduce((sum, day) => sum + (group.byDay.get(day.day) ?? 0), 0);
      return { key: group.key, label: group.label, resourceId: group.resourceId, kind: group.kind, cost: round(cost), unit: volume > 0 ? round((cost / volume) * UNIT_PER) : null, share: total > 0 ? round(cost / total) : 0 };
    })
    .filter((group) => Math.abs(group.cost) > 0)
    .sort((a, b) => b.cost - a.cost);
}

export function monthlyAt(unit: number, dailyVolume: number): number {
  return round((unit * dailyVolume * DAYS_PER_MONTH) / UNIT_PER, 2);
}

export function lastCompleteCostDay(lastBillingDay: string | null, today: string): string {
  const yesterday = addDays(today, -1);
  if (!lastBillingDay) return yesterday;
  const day = lastBillingDay >= yesterday ? addDays(lastBillingDay, -1) : lastBillingDay;
  return day < yesterday ? day : yesterday;
}
