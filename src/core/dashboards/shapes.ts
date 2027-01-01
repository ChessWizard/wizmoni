import { niceScale } from '@/core/format/scale';
import { zonedDayKey, zonedParts } from '@/core/time/zone';
import type { Bucket, ResourceLimits, TimeSpan } from '@/core/status/signals';
import { RESOURCE_UP_KEYS, UNREADABLE_RULES, overlapsSpans, resourceFrameKeys, resourceMinuteKind } from '@/core/status/signals';
import type { ResourceKind } from '@/core/resources/kinds';

export type Direction = 'above' | 'below';
export type Tone = 'ok' | 'warn' | 'crit';

export type GaugeUnit = 'percent' | 'ratio' | 'other';

export interface GaugeScale {
  min: number;
  max: number;
}

export function gaugeScale(unit: GaugeUnit, min: number, max: number | null, marks: readonly (number | null)[]): GaugeScale {
  if (max !== null && max > min) return { min, max };
  const highest = marks.reduce<number>((top, mark) => (mark !== null && Number.isFinite(mark) ? Math.max(top, mark) : top), min);
  const natural = unit === 'percent' ? 100 : unit === 'ratio' ? 1 : null;
  if (natural !== null && natural > min && highest <= natural) return { min, max: natural };
  if (highest <= min) return { min, max: min + 1 };
  return { min, max: niceScale(min, min + (highest - min) * 1.1, 4).max };
}

export interface GaugeZone {
  from: number;
  to: number;
  tone: Tone;
}

/** The parts of a dial, as shares of its scale, in the tones the thresholds give them; empty without thresholds. */
export function gaugeZones(scale: GaugeScale, warn: number | null, crit: number | null, direction: Direction): GaugeZone[] {
  if (warn === null && crit === null) return [];
  const share = (value: number) => Math.min(1, Math.max(0, (value - scale.min) / (scale.max - scale.min)));
  const critAt = crit === null ? null : share(crit);
  const warnAt = warn === null ? null : share(warn);
  const zones: GaugeZone[] = [];
  if (direction === 'above') {
    const critFrom = critAt ?? 1;
    const warnFrom = Math.min(warnAt ?? critFrom, critFrom);
    zones.push({ from: 0, to: warnFrom, tone: 'ok' }, { from: warnFrom, to: critFrom, tone: 'warn' }, { from: critFrom, to: 1, tone: 'crit' });
  } else {
    const critTo = critAt ?? 0;
    const warnTo = Math.max(warnAt ?? critTo, critTo);
    zones.push({ from: 0, to: critTo, tone: 'crit' }, { from: critTo, to: warnTo, tone: 'warn' }, { from: warnTo, to: 1, tone: 'ok' });
  }
  return zones.filter((zone) => zone.to - zone.from > 1e-9);
}

export function gaugeShare(value: number | null, scale: GaugeScale): number | null {
  return value === null || !Number.isFinite(value) ? null : Math.min(1, Math.max(0, (value - scale.min) / (scale.max - scale.min)));
}

export const HEAT_LAYOUTS = ['week', 'days'] as const;
export type HeatLayout = (typeof HEAT_LAYOUTS)[number];
export const HEAT_DAYS = [7, 14, 28, 90] as const;
export type HeatDays = (typeof HEAT_DAYS)[number];
export const HEAT_AGGREGATES = ['avg', 'max'] as const;
export type HeatAggregate = (typeof HEAT_AGGREGATES)[number];

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

export interface HourGrid {
  columns: ({ hour: number } | { day: string })[];
  rows: ({ hour: number } | { weekday: number })[];
  cells: (number | null)[][];
}

/** Folds hourly values into the hours of a week, or into every hour of every day, on the clock of `zone`. */
export function hourGrid(points: readonly { at: number; avg: number; max: number }[], zone: string, layout: HeatLayout, how: HeatAggregate): HourGrid {
  const cells = new Map<string, { sum: number; count: number; max: number }>();
  const days = new Set<string>();
  for (const point of points) {
    const value = how === 'max' ? point.max : point.avg;
    if (!Number.isFinite(value)) continue;
    const { hour, weekday } = zonedParts(point.at, zone);
    const day = layout === 'days' ? zonedDayKey(point.at, zone) : '';
    if (day) days.add(day);
    const key = layout === 'days' ? `${hour}|${day}` : `${weekday}|${hour}`;
    const cell = cells.get(key) ?? { sum: 0, count: 0, max: -Infinity };
    cell.sum += value;
    cell.count += 1;
    cell.max = Math.max(cell.max, value);
    cells.set(key, cell);
  }
  const read = (key: string) => {
    const cell = cells.get(key);
    return cell ? (how === 'max' ? cell.max : cell.sum / cell.count) : null;
  };
  if (!cells.size) return { columns: [], rows: [], cells: [] };
  if (layout === 'week') return { columns: HOURS.map((hour) => ({ hour })), rows: WEEK.map((weekday) => ({ weekday })), cells: WEEK.map((weekday) => HOURS.map((hour) => read(`${weekday}|${hour}`))) };
  const dates = [...days].sort();
  return { columns: dates.map((day) => ({ day })), rows: HOURS.map((hour) => ({ hour })), cells: HOURS.map((hour) => dates.map((day) => read(`${hour}|${day}`))) };
}

/** One value per hour of the day, over all the days the points cover. */
export function hourProfile(points: readonly { at: number; avg: number; max: number }[], zone: string, how: HeatAggregate): (number | null)[] {
  const found: number[][] = HOURS.map(() => []);
  for (const point of points) {
    const value = how === 'max' ? point.max : point.avg;
    if (Number.isFinite(value)) found[zonedParts(point.at, zone).hour].push(value);
  }
  return found.map((values) => (values.length ? (how === 'max' ? Math.max(...values) : values.reduce((sum, value) => sum + value, 0) / values.length) : null));
}

export const STATE_MARKS = ['up', 'slow', 'errors', 'partial', 'down', 'none'] as const;
export type StateMark = (typeof STATE_MARKS)[number];

export interface StateRun {
  mark: StateMark;
  from: number;
  to: number;
}

/** The keys a resource's strip is read from; a kind without any counts as up whenever it was read. */
export function stateKeys(kind: ResourceKind): string[] {
  return resourceFrameKeys(kind);
}

export function downRuleOf(kind: ResourceKind): string {
  return `${kind}.down`;
}

interface Marked {
  mark: StateMark;
  share: number | null;
  /** What the time after it counts as until the next reading, when that differs from the bucket itself. */
  after?: Marked;
}

const NOTHING: Marked = { mark: 'none', share: null };

function markOf(kind: ResourceKind, limits: ResourceLimits, values: Record<string, Bucket>, masked: boolean): Marked {
  if (!stateKeys(kind).length) return { mark: 'up', share: 1 };
  const reading = resourceMinuteKind(kind, limits, values);
  if (reading === 'unknown') return NOTHING;
  const upKey = kind === 'worker' ? (limits.consumes ? 'worker.instances' : null) : (RESOURCE_UP_KEYS[kind] ?? null);
  const up = upKey ? values[upKey] : undefined;
  if (masked) return reading === 'down' ? NOTHING : { mark: reading === 'slow' || reading === 'errors' ? reading : 'up', share: 1 };
  if (reading === 'down') return { mark: 'down', share: 0 };
  const share = up ? (kind === 'worker' ? 1 : Math.min(1, Math.max(0, up.avg))) : 1;
  if (up && up.min <= 0) return { mark: up.max <= 0 ? 'errors' : 'partial', share };
  return { mark: reading === 'slow' || reading === 'errors' ? reading : 'up', share };
}

export interface StripInput {
  kind: ResourceKind;
  limits: ResourceLimits;
  from: number;
  bucketMs: number;
  /** How long a reading stands for the time after it, before the time counts as not measured. */
  carryMs: number;
  buckets: (Record<string, Bucket> | null)[];
  down: TimeSpan[];
  unreadable: TimeSpan[];
}

export interface Strip {
  marks: StateMark[];
  up: number | null;
}

function stripOf(found: readonly Marked[]): Strip {
  const known = found.flatMap((item) => item.share ?? []);
  return { marks: found.map((item) => item.mark), up: known.length ? known.reduce((sum, share) => sum + share, 0) / known.length : null };
}

/** Fills the buckets between two readings that come less often than a bucket is long; `undefined` is a bucket without a reading. */
function carried(found: readonly (Marked | undefined)[], bucketMs: number, carryMs: number): Marked[] {
  let last = -1;
  return found.map((item, index) => {
    if (item) last = index;
    if (item) return item;
    const before = found[last]?.after ?? found[last];
    return before && before !== NOTHING && (index - last - 1) * bucketMs < carryMs ? before : NOTHING;
  });
}

function covered(from: number, to: number, spans: readonly TimeSpan[]): number {
  const length = spans.reduce((sum, span) => sum + Math.max(0, Math.min(to, span.to) - Math.max(from, span.from)), 0);
  return Math.min(1, length / (to - from));
}

/** One mark per bucket. A bucket nothing was read in counts as down only while a recorded "does not answer" problem says so. */
export function resourceStrip(input: StripInput): Strip {
  const { kind, limits, bucketMs } = input;
  const masks = UNREADABLE_RULES[kind] ? input.unreadable : [];
  const found = input.buckets.map((values, index): Marked | undefined => {
    const from = input.from + index * bucketMs;
    const to = from + bucketMs;
    const outage = covered(from, to, input.down);
    if (!values) return outage > 0 ? { mark: 'down', share: 0, after: NOTHING } : undefined;
    const result = markOf(kind, limits, values, overlapsSpans(from, to, masks));
    return result.mark === 'up' && outage > 0 ? { mark: 'partial', share: Math.min(result.share ?? 1, 1 - outage), after: result } : result;
  });
  return stripOf(carried(found, bucketMs, input.carryMs));
}

export interface OutageFinding {
  resourceId: string;
  ruleKey: string;
  from: number;
  to: number | null;
}

export interface OutageEvent {
  incidentId: string;
  kind: string;
  at: number;
  findingId: string;
  resourceId: string;
  ruleKey: string;
}

/** When a problem was open: its latest time from the problem itself, the earlier ones from the incidents it took part in. */
export function outageSpans(findings: readonly OutageFinding[], events: readonly OutageEvent[], rules: ReadonlySet<string>, from: number, to: number): Map<string, TimeSpan[]> {
  const spans = new Map<string, TimeSpan[]>();
  const add = (resourceId: string, start: number, end: number) => {
    const span = { from: Math.max(from, start), to: Math.min(to, end) };
    if (span.to > span.from) spans.set(resourceId, [...(spans.get(resourceId) ?? []), span]);
  };
  for (const finding of findings) if (rules.has(finding.ruleKey)) add(finding.resourceId, finding.from, finding.to ?? to);
  const open = new Map<string, OutageEvent>();
  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    if (!rules.has(event.ruleKey)) continue;
    const key = `${event.incidentId}|${event.findingId}`;
    const started = open.get(key);
    if (event.kind === 'finding.resolved') {
      if (started) add(event.resourceId, started.at, event.at);
      open.delete(key);
    } else if (!started) open.set(key, event);
  }
  for (const [resourceId, list] of spans) {
    const merged: TimeSpan[] = [];
    for (const span of list.sort((a, b) => a.from - b.from)) {
      const last = merged[merged.length - 1];
      if (last && span.from <= last.to) last.to = Math.max(last.to, span.to);
      else merged.push({ ...span });
    }
    spans.set(resourceId, merged);
  }
  return spans;
}

export function checkStrip(buckets: (Bucket | null)[], bucketMs: number, carryMs: number): Strip {
  const found = buckets.map((up): Marked | undefined => (up ? { mark: up.max <= 0 ? 'down' : up.min <= 0 ? 'partial' : 'up', share: Math.min(1, Math.max(0, up.avg)) } : undefined));
  return stripOf(carried(found, bucketMs, carryMs));
}

/** Neighbouring buckets of the same mark as one run, for drawing and for reading out. */
export function stateRuns(marks: readonly StateMark[], from: number, bucketMs: number, until: number): StateRun[] {
  const runs: StateRun[] = [];
  marks.forEach((mark, index) => {
    const start = from + index * bucketMs;
    const end = Math.min(until, start + bucketMs);
    const last = runs[runs.length - 1];
    if (last && last.mark === mark) last.to = end;
    else runs.push({ mark, from: start, to: end });
  });
  return runs;
}

/** The share a value changed against an earlier one; null when there is nothing to compare with. */
export function changeOf(value: number | null, previous: number | null): number | null {
  if (value === null || previous === null || !Number.isFinite(value) || !Number.isFinite(previous) || previous === 0) return null;
  return (value - previous) / Math.abs(previous);
}

/** Where a bar starts and how wide it is, as shares of the row, with zero on the same place in every row. */
export function barSpan(value: number, values: readonly number[]): { from: number; width: number } {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const size = high - low;
  if (!(size > 0)) return { from: 0, width: 0 };
  const zero = (0 - low) / size;
  const width = Math.abs(value) / size;
  return { from: value < 0 ? zero - width : zero, width };
}
