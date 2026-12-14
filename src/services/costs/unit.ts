import type { BillingSourceConfig } from '@/core/costs/billing';
import { addDays, UNASSIGNED } from '@/core/costs/query';
import type { VolumeKey, VolumeSource } from '@/core/costs/settings';
import { VOLUME_KEYS, volumeKeysFor } from '@/core/costs/settings';
import type { UnitDay, UnitRange, UnitShare, UnitSummary } from '@/core/costs/unit';
import { dailyVolumes, lastCompleteCostDay, localDay, UNIT_RANGE_DAYS, unitDays, unitShares, unitSummary, validTimeZone } from '@/core/costs/unit';
import type { ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { readWindow } from '@/services/metrics/store';
import { costRows } from './read';
import { costSettings } from './settings';

const HOUR = 3_600_000;
const DAY = 86_400_000;

export interface VolumeOption {
  resourceId: string;
  name: string;
  kind: ResourceKind;
  key: VolumeKey;
}

export interface UnitCostReport {
  range: UnitRange;
  from: string;
  to: string;
  source: (VolumeOption & { auto: boolean }) | null;
  options: VolumeOption[];
  timeZone: string;
  currency: string;
  otherCurrencies: string[];
  current: UnitSummary;
  previous: UnitSummary;
  change: number | null;
  days: UnitDay[];
  resources: UnitShare[];
  services: UnitShare[];
  hasCosts: boolean;
}

async function averageRate(resourceId: string, key: VolumeKey, now: number): Promise<number> {
  const window = await readWindow(resourceId, [key], { from: now - 7 * DAY, to: now, tier: '1h', bucketSec: 7 * 86_400 });
  const points = window.series[key] ?? [];
  return points.reduce((sum, point) => sum + point.avg, 0) / Math.max(1, points.length);
}

export async function pickSource(options: VolumeOption[], chosen: VolumeSource | null, now: number): Promise<(VolumeOption & { auto: boolean }) | null> {
  if (chosen) {
    const match = options.find((option) => option.resourceId === chosen.resourceId && option.key === chosen.key);
    if (match) return { ...match, auto: false };
  }
  for (const key of VOLUME_KEYS) {
    const candidates = options.filter((option) => option.key === key);
    if (!candidates.length) continue;
    if (candidates.length === 1) return { ...candidates[0], auto: true };
    const rates = await Promise.all(candidates.map((option) => averageRate(option.resourceId, option.key, now).catch(() => 0)));
    const best = rates.indexOf(Math.max(...rates));
    return { ...candidates[best], auto: true };
  }
  return null;
}

export async function volumeOptions(projectId: string): Promise<VolumeOption[]> {
  const resources = await prisma.resource.findMany({ where: { projectId }, select: { id: true, name: true, kind: true }, orderBy: { name: 'asc' } });
  return resources.flatMap((resource) => volumeKeysFor(resource.kind as ResourceKind).map((key) => ({ resourceId: resource.id, name: resource.name, kind: resource.kind as ResourceKind, key })));
}

export async function costTimeZone(projectId: string): Promise<string> {
  const source = await prisma.costSource.findFirst({ where: { projectId }, orderBy: { name: 'asc' }, select: { config: true } });
  const zone = (source?.config as unknown as BillingSourceConfig | null)?.timeZone;
  return zone && validTimeZone(zone) ? zone : 'UTC';
}

export async function unitCostReport(projectId: string, range: UnitRange, now = Date.now()): Promise<UnitCostReport> {
  const [settings, options, timeZone] = await Promise.all([costSettings(projectId), volumeOptions(projectId), costTimeZone(projectId)]);
  const source = await pickSource(options, settings.volume, now);
  const today = localDay(now, timeZone);
  const span = UNIT_RANGE_DAYS[range];
  const { rows } = await costRows(projectId, addDays(today, -(span * 2 + 3)), today, today);
  const currencies = new Map<string, number>();
  for (const row of rows) currencies.set(row.currency, (currencies.get(row.currency) ?? 0) + Math.abs(row.cost));
  const ranked = [...currencies.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code);
  const currency = ranked[0] ?? 'USD';
  const main = rows.filter((row) => row.currency === currency);
  const lastBilling = main.filter((row) => row.origin === 'billing').reduce<string | null>((last, row) => (!last || row.day > last ? row.day : last), null);
  const to = lastCompleteCostDay(lastBilling, today);
  const from = addDays(to, -(span - 1));
  const previousTo = addDays(from, -1);
  const previousFrom = addDays(previousTo, -(span - 1));
  const costs = new Map<string, number>();
  const byResource = new Map<string, { key: string; label: string; resourceId: string | null; kind: string | null; byDay: Map<string, number> }>();
  const byService = new Map<string, { key: string; label: string; resourceId: string | null; kind: string | null; byDay: Map<string, number> }>();
  for (const row of main) {
    const amount = row.cost + row.credits;
    costs.set(row.day, (costs.get(row.day) ?? 0) + amount);
    const resourceKey = row.resourceId ?? UNASSIGNED;
    const resource = byResource.get(resourceKey) ?? { key: resourceKey, label: row.resourceId ? row.resourceName : UNASSIGNED, resourceId: row.resourceId, kind: row.kind, byDay: new Map<string, number>() };
    resource.byDay.set(row.day, (resource.byDay.get(row.day) ?? 0) + amount);
    byResource.set(resourceKey, resource);
    const serviceKey = row.service || '—';
    const service = byService.get(serviceKey) ?? { key: serviceKey, label: serviceKey, resourceId: null, kind: null, byDay: new Map<string, number>() };
    service.byDay.set(row.day, (service.byDay.get(row.day) ?? 0) + amount);
    byService.set(serviceKey, service);
  }
  let volumes = new Map<string, { volume: number; hours: number }>();
  if (source) {
    const start = Date.parse(`${previousFrom}T00:00:00Z`) - 2 * DAY;
    const window = await readWindow(source.resourceId, [source.key], { from: start, to: now, tier: '1h', bucketSec: 3600 });
    const points = (window.series[source.key] ?? []).filter((point) => point.at + HOUR <= now).map((point) => ({ at: point.at, rate: point.avg }));
    volumes = dailyVolumes(points, timeZone);
  }
  const days = unitDays(costs, volumes, from, to);
  const current = unitSummary(days);
  const previous = unitSummary(unitDays(costs, volumes, previousFrom, previousTo));
  return {
    range,
    from,
    to,
    source,
    options,
    timeZone,
    currency,
    otherCurrencies: ranked.slice(1),
    current,
    previous,
    change: current.unit !== null && previous.unit !== null && previous.unit > 0 ? Math.round(((current.unit - previous.unit) / previous.unit) * 1e4) / 1e4 : null,
    days,
    resources: unitShares([...byResource.values()], days),
    services: unitShares([...byService.values()], days),
    hasCosts: rows.length > 0,
  };
}
