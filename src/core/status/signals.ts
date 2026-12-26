import { z } from 'zod';
import type { Indicator } from '@/core/slo/model';
import type { ResourceDerived } from '@/core/resources/derived';
import type { ResourceKind } from '@/core/resources/kinds';
import { servesHttp } from '@/core/resources/kinds';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const LOOKBACK_MS = 3 * HOUR_MS;
export const SLO_CONTEXT_MS = 6 * HOUR_MS;
export const STALE_MS = 10 * MINUTE_MS;
export const MIN_TRAFFIC_PER_MINUTE = 10;

export const SIGNAL_KINDS = ['slow', 'errors', 'down', 'internal'] as const;
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export const READING_KINDS = ['ok', 'unknown', ...SIGNAL_KINDS] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

export const SHOW_LEVELS = ['hidden', 'degraded', 'partial', 'major'] as const;
export type ShowLevel = (typeof SHOW_LEVELS)[number];
export type ShowMap = Record<SignalKind, ShowLevel>;

export const SLO_MEANINGS = ['auto', 'latency', 'errors'] as const;
export type SloMeaningSetting = (typeof SLO_MEANINGS)[number];
export type SloMeaning = Exclude<SloMeaningSetting, 'auto'>;

export type SignalLevel = 'operational' | 'degraded' | 'partial' | 'major';

export const DEFAULT_GRACE_MIN = 10;
export const DEFAULT_RECOVERY_MIN = 10;
export const MAX_WAIT_MIN = 60;
export const DEFAULT_DOWN_BELOW = 50;
export const DEFAULT_SHOW: ShowMap = { slow: 'degraded', errors: 'degraded', down: 'major', internal: 'hidden' };

const INVALID = 'statusPage.error.signals';

const showLevel = (fallback: ShowLevel) => z.enum(SHOW_LEVELS, { message: INVALID }).default(fallback);
const waitMinutes = (fallback: number) => z.number({ message: INVALID }).int(INVALID).min(0, INVALID).max(MAX_WAIT_MIN, INVALID).default(fallback);

export const signalSettingsSchema = z.object({
  graceMin: waitMinutes(DEFAULT_GRACE_MIN),
  recoveryMin: waitMinutes(DEFAULT_RECOVERY_MIN),
  show: z
    .object({ slow: showLevel(DEFAULT_SHOW.slow), errors: showLevel(DEFAULT_SHOW.errors), down: showLevel(DEFAULT_SHOW.down), internal: showLevel(DEFAULT_SHOW.internal) })
    .default(() => ({ ...DEFAULT_SHOW })),
  meaning: z.enum(SLO_MEANINGS, { message: INVALID }).default('auto'),
  fastBurn: z.number({ message: INVALID }).min(1, INVALID).max(1000, INVALID).nullable().default(null),
  slowBurn: z.number({ message: INVALID }).min(1, INVALID).max(1000, INVALID).nullable().default(null),
  downBelow: z.number({ message: INVALID }).min(0, INVALID).max(100, INVALID).default(DEFAULT_DOWN_BELOW),
  failAfter: z.number({ message: INVALID }).int(INVALID).min(1, INVALID).max(100, INVALID).nullable().default(null),
});
export type SignalSettings = z.infer<typeof signalSettingsSchema>;

export function defaultSignals(): SignalSettings {
  return { graceMin: DEFAULT_GRACE_MIN, recoveryMin: DEFAULT_RECOVERY_MIN, show: { ...DEFAULT_SHOW }, meaning: 'auto', fastBurn: null, slowBurn: null, downBelow: DEFAULT_DOWN_BELOW, failAfter: null };
}

export interface Reading {
  at: number;
  kind: ReadingKind;
}

const SHOW_RANK: Record<ShowLevel, number> = { hidden: 0, degraded: 1, partial: 2, major: 3 };
const KIND_WEIGHT: Record<ReadingKind, number> = { unknown: 0, ok: 1, internal: 2, slow: 3, errors: 4, down: 5 };
const LEVELS: SignalLevel[] = ['operational', 'degraded', 'partial', 'major'];

export function isSignal(kind: ReadingKind): kind is SignalKind {
  return kind !== 'ok' && kind !== 'unknown';
}

export function rankOf(kind: ReadingKind, show: ShowMap): number {
  return isSignal(kind) ? SHOW_RANK[show[kind]] : 0;
}

export function shownLevel(kind: ReadingKind, show: ShowMap): SignalLevel {
  return LEVELS[rankOf(kind, show)];
}

export function worseKind(a: ReadingKind, b: ReadingKind): ReadingKind {
  return KIND_WEIGHT[b] > KIND_WEIGHT[a] ? b : a;
}

export function minuteFloor(at: number): number {
  return Math.floor(at / MINUTE_MS) * MINUTE_MS;
}

export function minuteGrid(from: number, to: number): number[] {
  const out: number[] = [];
  for (let at = minuteFloor(from); at <= minuteFloor(to); at += MINUTE_MS) out.push(at);
  return out;
}

export function combineReadings(lists: Reading[][], show: ShowMap): Reading[] {
  const [first, ...rest] = lists;
  if (!first) return [];
  return first.map((reading, index) => {
    let best = reading.kind;
    for (const list of rest) {
      const other = list[index]?.kind;
      if (!other) continue;
      const delta = rankOf(other, show) - rankOf(best, show);
      if (delta > 0 || (delta === 0 && KIND_WEIGHT[other] > KIND_WEIGHT[best])) best = other;
    }
    return { at: reading.at, kind: best };
  });
}

export function runSince(readings: Reading[]): number | null {
  const last = readings.at(-1);
  if (!last) return null;
  let since = last.at;
  for (let index = readings.length - 2; index >= 0 && readings[index].kind === last.kind; index -= 1) since = readings[index].at;
  return since;
}

export interface Settled {
  level: SignalLevel;
  kind: SignalKind | null;
  since: number | null;
  pending: { level: SignalLevel; kind: SignalKind; since: number; showAt: number } | null;
  clearing: { since: number; clearAt: number } | null;
}

interface Tier {
  active: boolean;
  onSince: number | null;
  offSince: number | null;
  activeSince: number | null;
  kind: SignalKind | null;
}

export function settle(readings: Reading[], options: { show: ShowMap; graceMs: number; recoveryMs: number }): Settled {
  const tiers: Tier[] = [1, 2, 3].map(() => ({ active: false, onSince: null, offSince: null, activeSince: null, kind: null }));
  for (const reading of readings) {
    const rank = rankOf(reading.kind, options.show);
    tiers.forEach((tier, index) => {
      if (rank >= index + 1 && isSignal(reading.kind)) {
        tier.offSince = null;
        if ((tier.onSince === null && !tier.active) || rank === index + 1 || !tier.kind) tier.kind = reading.kind;
        tier.onSince ??= reading.at;
        if (!tier.active && reading.at - tier.onSince >= options.graceMs) {
          tier.active = true;
          tier.activeSince = tier.onSince;
        }
        return;
      }
      tier.onSince = null;
      if (!tier.active) return;
      tier.offSince ??= reading.at;
      if (reading.at - tier.offSince >= options.recoveryMs) {
        tier.active = false;
        tier.activeSince = null;
        tier.offSince = null;
      }
    });
  }
  let shown = 0;
  tiers.forEach((tier, index) => {
    if (tier.active) shown = index + 1;
  });
  const top = shown ? tiers[shown - 1] : null;
  let pending: Settled['pending'] = null;
  for (let index = tiers.length - 1; index >= shown; index -= 1) {
    const tier = tiers[index];
    if (!tier.active && tier.onSince !== null && tier.kind) {
      pending = { level: LEVELS[index + 1], kind: tier.kind, since: tier.onSince, showAt: tier.onSince + options.graceMs };
      break;
    }
  }
  return {
    level: LEVELS[shown],
    kind: top?.kind ?? null,
    since: top?.activeSince ?? null,
    pending,
    clearing: top && top.offSince !== null ? { since: top.offSince, clearAt: top.offSince + options.recoveryMs } : null,
  };
}

export function sloMeaningOf(indicator: Indicator | null, setting: SloMeaningSetting): SloMeaning {
  if (setting !== 'auto') return setting;
  if (indicator?.kind === 'traces') return indicator.mode === 'latency' ? 'latency' : 'errors';
  if (indicator?.kind === 'threshold' && indicator.op === 'below' && /latenc|duration|(^|[._])p\d{2}$|(^|[._])ms$|_ms$|rtt/i.test(indicator.key)) return 'latency';
  return 'errors';
}

export interface SloPoint {
  at: number;
  good: number;
  total: number;
}

export interface SloWindowFacts {
  m5: number | null;
  m30: number | null;
  h1: number | null;
  h6: number | null;
}

export interface SloFacts {
  meaning: SloMeaning;
  objective: number;
  fastBurn: number | null;
  slowBurn: number | null;
  downBelow: number;
  burn: SloWindowFacts;
  sli: SloWindowFacts;
  at: number | null;
  stale: boolean;
}

const SPANS = { m5: 5, m30: 30, h1: 60, h6: 360 } as const;
type Span = keyof typeof SPANS;

function clampRatio(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function sloReadings(input: {
  samples: SloPoint[];
  grid: number[];
  objective: number;
  meaning: SloMeaning;
  fastBurn: number | null;
  slowBurn: number | null;
  downBelow: number;
  dataEnd: number | null;
}): { readings: Reading[]; facts: SloFacts } {
  const { grid, objective, meaning, fastBurn, slowBurn, downBelow, dataEnd } = input;
  const empty: SloWindowFacts = { m5: null, m30: null, h1: null, h6: null };
  const facts: SloFacts = { meaning, objective, fastBurn, slowBurn, downBelow, burn: { ...empty }, sli: { ...empty }, at: null, stale: false };
  if (!grid.length || dataEnd === null) return { readings: grid.map((at) => ({ at, kind: 'unknown' as const })), facts: { ...facts, stale: dataEnd === null } };
  const base = grid[0] - SPANS.h6 * MINUTE_MS;
  const size = Math.round((grid[grid.length - 1] - base) / MINUTE_MS) + 1;
  const goodSum = new Float64Array(size + 1);
  const totalSum = new Float64Array(size + 1);
  const good = new Float64Array(size);
  const total = new Float64Array(size);
  for (const sample of input.samples) {
    const index = Math.floor((sample.at - base) / MINUTE_MS);
    if (index < 0 || index >= size || !Number.isFinite(sample.good) || !Number.isFinite(sample.total)) continue;
    good[index] += Math.max(0, sample.good);
    total[index] += Math.max(0, sample.total);
  }
  for (let index = 0; index < size; index += 1) {
    goodSum[index + 1] = goodSum[index] + good[index];
    totalSum[index + 1] = totalSum[index] + total[index];
  }
  const allowed = Math.max(0, 1 - objective / 100);
  const target = objective / 100;
  const windowAt = (index: number, span: Span) => {
    const start = Math.max(0, index - SPANS[span]);
    const end = Math.max(0, Math.min(size, index));
    return { good: goodSum[end] - goodSum[start], total: totalSum[end] - totalSum[start] };
  };
  const evaluate = (at: number): { kind: ReadingKind; burn: SloWindowFacts; sli: SloWindowFacts } => {
    const index = Math.round((at - base) / MINUTE_MS);
    const burn = { ...empty };
    const sli = { ...empty };
    for (const span of Object.keys(SPANS) as Span[]) {
      const sums = windowAt(index, span);
      if (sums.total > 0) {
        sli[span] = clampRatio(sums.good / sums.total);
        burn[span] = allowed > 0 ? (1 - (sli[span] ?? 1)) / allowed : null;
      }
    }
    if (sli.m30 === null) return { kind: 'unknown', burn, sli };
    if (meaning === 'latency') {
      const missed = sli.m5 !== null && sli.m5 < target - 1e-12 && sli.m30 < target - 1e-12;
      return { kind: missed ? 'slow' : 'ok', burn, sli };
    }
    if (downBelow > 0 && sli.m5 !== null && sli.m5 * 100 < downBelow) return { kind: 'down', burn, sli };
    const fast = fastBurn !== null && burn.h1 !== null && burn.m5 !== null && burn.h1 >= fastBurn && burn.m5 >= fastBurn;
    const slow = slowBurn !== null && burn.h6 !== null && burn.m30 !== null && burn.h6 >= slowBurn && burn.m30 >= slowBurn;
    return { kind: fast || slow ? 'errors' : 'ok', burn, sli };
  };
  const end = minuteFloor(dataEnd);
  const readings: Reading[] = [];
  let last: ReadingKind = 'unknown';
  for (const at of grid) {
    if (at <= end) {
      last = evaluate(at).kind;
      readings.push({ at, kind: last });
    } else {
      readings.push({ at, kind: at - end <= STALE_MS ? last : 'unknown' });
    }
  }
  const factAt = Math.min(end, grid[grid.length - 1]);
  const current = factAt >= grid[0] ? evaluate(factAt) : null;
  return {
    readings,
    facts: { ...facts, burn: current?.burn ?? facts.burn, sli: current?.sli ?? facts.sli, at: current ? factAt : null, stale: grid[grid.length - 1] - end > STALE_MS },
  };
}

export interface CheckRunPoint {
  at: number;
  ok: boolean;
}

export interface CheckState {
  enabled: boolean;
  intervalSec: number;
  lastRunAt: number | null;
  lastOk: boolean | null;
  failures: number;
}

export interface CheckFacts {
  failures: number;
  failAfter: number;
  lastRunAt: number | null;
  lastOk: boolean | null;
  failingSince: number | null;
  stale: boolean;
  enabled: boolean;
}

export function checkStaleMs(intervalSec: number): number {
  return Math.max(3 * Math.max(1, intervalSec) * 1000, 5 * MINUTE_MS);
}

export function checkReadings(input: { runs: CheckRunPoint[]; grid: number[]; check: CheckState; failAfter: number; now: number }): { readings: Reading[]; facts: CheckFacts } {
  const { check, grid } = input;
  const failAfter = Math.max(1, input.failAfter);
  const staleMs = checkStaleMs(check.intervalSec);
  const baseFacts: CheckFacts = {
    failures: check.failures,
    failAfter,
    lastRunAt: check.lastRunAt,
    lastOk: check.lastOk,
    failingSince: null,
    stale: check.lastRunAt !== null && input.now - check.lastRunAt > staleMs,
    enabled: check.enabled,
  };
  if (!check.enabled || check.lastRunAt === null) return { readings: grid.map((at) => ({ at, kind: 'unknown' as const })), facts: baseFacts };
  let runs = [...input.runs].sort((a, b) => a.at - b.at);
  if (!runs.length && check.lastOk === false && check.failures > 0) {
    const step = Math.max(1, check.intervalSec) * 1000;
    const count = Math.min(check.failures, 500);
    const lastRunAt = check.lastRunAt;
    runs = Array.from({ length: count }, (_, index) => ({ at: lastRunAt - (count - 1 - index) * step, ok: false }));
  }
  const states: { at: number; down: boolean }[] = [];
  let streak = 0;
  let failingSince: number | null = null;
  for (const run of runs) {
    if (run.ok) {
      streak = 0;
      failingSince = null;
    } else {
      streak += 1;
      failingSince ??= run.at;
    }
    states.push({ at: run.at, down: !run.ok && streak >= failAfter });
  }
  const readings: Reading[] = [];
  let pointer = -1;
  for (const at of grid) {
    while (pointer + 1 < states.length && states[pointer + 1].at <= at + MINUTE_MS - 1) pointer += 1;
    if (at > check.lastRunAt + staleMs) {
      readings.push({ at, kind: 'unknown' });
      continue;
    }
    readings.push({ at, kind: pointer >= 0 && states[pointer].down ? 'down' : 'ok' });
  }
  return { readings, facts: { ...baseFacts, failingSince: check.lastOk === false ? failingSince : null } };
}

export const RESOURCE_CAUSES = ['ok', 'probeDown', 'slow', 'errorShare', 'noInstances', 'noQuorum', 'unhealthy', 'collection', 'platform', 'warning', 'member', 'unknown', 'disabled'] as const;
export type ResourceCause = (typeof RESOURCE_CAUSES)[number];

export type LiveResourceStatus = 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';

export interface ResourceView {
  kind: ResourceKind;
  enabled: boolean;
  status: LiveResourceStatus;
  error: string | null;
  derived: ResourceDerived | null;
  config: unknown;
}

export interface ResourceLimits {
  slowMs: number | null;
  errorPct: number | null;
  health: boolean;
  consumes: boolean;
}

function numberField(config: unknown, path: string[]): number | null {
  let value: unknown = config;
  for (const key of path) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringField(config: unknown, path: string[]): string {
  let value: unknown = config;
  for (const key of path) value = value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  return typeof value === 'string' ? value.trim() : '';
}

export function resourceLimits(kind: ResourceKind, config: unknown, derived: ResourceDerived | null): ResourceLimits {
  return {
    slowMs: kind === 'endpoint' ? (numberField(config, ['slowMs']) ?? 1000) : null,
    errorPct: servesHttp(kind) || kind === 'proxy' ? (numberField(config, ['errorPct']) ?? 1) : null,
    health: servesHttp(kind) ? Boolean(stringField(config, ['health', 'target']) || (kind === 'webapp' && stringField(config, ['url']))) : false,
    consumes: derived?.kind === 'worker' ? derived.consumes.length > 0 : false,
  };
}

export const RESOURCE_UP_KEYS: Partial<Record<ResourceKind, string>> = { nats: 'server.up', api: 'health.up', webapp: 'health.up', proxy: 'px.up', zitadel: 'zt.up', endpoint: 'endpoint.up', cluster: 'cluster.quorum', stack: 'stack.ok' };

export const REQUEST_ERROR_KEY = 'api.error_pct';
export const MIN_MEASURED_HOURS = 1;

export type AvailabilityBasis = 'up' | 'requests';

export interface HourPoint {
  at: number;
  samples: number;
  values: Record<string, { avg: number; weight: number }>;
}

export interface WeightedPoint {
  at: number;
  avg: number;
  weight: number;
}

export function resourceAvailabilityKeys(kind: ResourceKind, limits: ResourceLimits): string[] {
  if (servesHttp(kind)) return limits.health ? [REQUEST_ERROR_KEY, 'health.up'] : [REQUEST_ERROR_KEY];
  const key = RESOURCE_UP_KEYS[kind];
  return key ? [key] : [];
}

export function seriesOf(hours: HourPoint[], key: string, map: (avg: number) => number = (avg) => avg): WeightedPoint[] {
  const out: WeightedPoint[] = [];
  for (const hour of hours) {
    const value = hour.values[key];
    if (value && value.weight > 0 && Number.isFinite(value.avg)) out.push({ at: hour.at, avg: map(value.avg), weight: value.weight });
  }
  return out;
}

export interface TimeSpan {
  from: number;
  to: number;
}

export const UNREADABLE_RULES: Partial<Record<ResourceKind, { rule: string; keys: string[]; whole: boolean }>> = {
  endpoint: { rule: 'endpoint.unreadable', keys: ['endpoint.up', 'endpoint.latency_ms'], whole: true },
  api: { rule: 'api.health.failing', keys: ['health.up'], whole: false },
  webapp: { rule: 'api.health.failing', keys: ['health.up'], whole: false },
};

export function overlapsSpans(from: number, to: number, spans: TimeSpan[]): boolean {
  return spans.some((span) => span.from < to && span.to > from);
}

export function spanAt(at: number, spans: TimeSpan[]): TimeSpan | null {
  return spans.find((span) => span.from <= at && span.to >= at) ?? null;
}

export function resourceUnits(kind: ResourceKind, limits: ResourceLimits, hours: HourPoint[], intervalSec: number, unreadable: TimeSpan[] = []): { units: Map<string, DayUnits>; basis: AvailabilityBasis } | null {
  const hidden = UNREADABLE_RULES[kind]?.keys ?? [];
  const points = (key: string, map?: (avg: number) => number) => {
    const series = seriesOf(hours, key, map);
    return hidden.includes(key) && unreadable.length ? series.filter((point) => !overlapsSpans(point.at, point.at + HOUR_MS, unreadable)) : series;
  };
  if (servesHttp(kind)) {
    const requests = points(REQUEST_ERROR_KEY, (avg) => 1 - avg / 100);
    if (requests.length) return { units: hourlyUnits(requests, intervalSec), basis: 'requests' };
    return limits.health ? { units: hourlyUnits(points('health.up'), intervalSec), basis: 'up' } : null;
  }
  const key = RESOURCE_UP_KEYS[kind];
  return key ? { units: hourlyUnits(points(key), intervalSec), basis: 'up' } : null;
}

export function resourceFrameKeys(kind: ResourceKind): string[] {
  switch (kind) {
    case 'endpoint':
      return ['endpoint.up', 'endpoint.latency_ms'];
    case 'proxy':
      return ['px.up', 'px.error_pct', 'px.request_rate'];
    case 'zitadel':
      return ['zt.up'];
    case 'stack':
      return ['stack.ok', 'stack.up'];
    case 'api':
    case 'webapp':
      return ['health.up', 'api.error_pct', 'api.request_rate', 'api.rate.2xx', 'api.rate.3xx', 'api.instances'];
    case 'nats':
      return ['server.up'];
    case 'cluster':
      return ['cluster.quorum', 'cluster.up'];
    case 'worker':
      return ['worker.instances'];
    default:
      return [];
  }
}

export interface Bucket {
  avg: number;
  min: number;
  max: number;
}

export function resourceMinuteKind(kind: ResourceKind, limits: ResourceLimits, values: Record<string, Bucket> | undefined): ReadingKind {
  if (!values || !Object.keys(values).length) return 'unknown';
  switch (kind) {
    case 'endpoint': {
      const up = values['endpoint.up'];
      if (!up) return 'unknown';
      if (up.max <= 0) return 'down';
      const latency = values['endpoint.latency_ms'];
      return up.min >= 1 && latency && limits.slowMs !== null && latency.min > limits.slowMs ? 'slow' : 'ok';
    }
    case 'proxy': {
      const up = values['px.up'];
      if (!up) return 'unknown';
      if (up.max <= 0) return 'down';
      const errors = values['px.error_pct'];
      const rate = values['px.request_rate'];
      return errors && rate && limits.errorPct !== null && errors.avg >= limits.errorPct && rate.avg * 60 >= MIN_TRAFFIC_PER_MINUTE ? 'errors' : 'ok';
    }
    case 'zitadel': {
      const up = values['zt.up'];
      if (!up) return 'unknown';
      return up.max <= 0 ? 'down' : 'ok';
    }
    case 'stack': {
      const ok = values['stack.ok'];
      if (!ok) return 'unknown';
      return ok.max <= 0 ? 'down' : 'ok';
    }
    case 'api':
    case 'webapp': {
      const health = values['health.up'];
      const serving = (values['api.rate.2xx']?.max ?? 0) + (values['api.rate.3xx']?.max ?? 0);
      if (health && health.max <= 0 && serving <= 0) return 'down';
      const errors = values['api.error_pct'];
      const rate = values['api.request_rate'];
      if (errors && rate && limits.errorPct !== null && errors.avg >= limits.errorPct && rate.avg * 60 >= MIN_TRAFFIC_PER_MINUTE) return 'errors';
      return 'ok';
    }
    case 'nats': {
      const up = values['server.up'];
      if (!up) return 'unknown';
      return up.max <= 0 ? 'errors' : 'ok';
    }
    case 'cluster': {
      const quorum = values['cluster.quorum'];
      const up = values['cluster.up'];
      if ((quorum && quorum.max <= 0) || (up && up.max <= 0)) return 'down';
      return quorum || up ? 'ok' : 'unknown';
    }
    case 'worker': {
      const instances = values['worker.instances'];
      return instances && instances.max <= 0 && limits.consumes ? 'down' : 'ok';
    }
    default:
      return 'ok';
  }
}

export function resourceCause(view: ResourceView): { kind: ReadingKind; cause: ResourceCause } {
  if (!view.enabled) return { kind: 'unknown', cause: 'disabled' };
  if (view.status === 'UNKNOWN') return { kind: 'unknown', cause: 'unknown' };
  if (view.status === 'UP') return { kind: 'ok', cause: 'ok' };
  const derived = view.derived;
  const limits = resourceLimits(view.kind, view.config, derived);
  if (view.status === 'DOWN') {
    if (view.error) return { kind: 'down', cause: 'collection' };
    if (derived?.kind === 'worker' && derived.instances === 0) return { kind: 'down', cause: 'noInstances' };
    if (derived?.kind === 'cluster' && (!derived.health.hasQuorum || derived.health.up === 0)) return { kind: 'down', cause: 'noQuorum' };
    return { kind: 'down', cause: 'probeDown' };
  }
  if (derived?.kind === 'endpoint' && derived.slow) return { kind: 'slow', cause: 'slow' };
  if (derived?.kind === 'proxy') {
    const rate = (derived.traffic.requestRate ?? 0) * 60;
    if (derived.traffic.errorShare !== null && limits.errorPct !== null && derived.traffic.errorShare * 100 >= limits.errorPct && rate >= MIN_TRAFFIC_PER_MINUTE) return { kind: 'errors', cause: 'errorShare' };
  }
  if (derived?.kind === 'zitadel' && derived.ready === false) return { kind: 'errors', cause: 'unhealthy' };
  if (derived?.kind === 'stack') return { kind: 'internal', cause: 'member' };
  if (derived?.kind === 'api' || derived?.kind === 'webapp') {
    const rate = (derived.traffic?.requestRate ?? 0) * 60;
    if (derived.errorShare !== null && limits.errorPct !== null && derived.errorShare * 100 >= limits.errorPct && rate >= MIN_TRAFFIC_PER_MINUTE) return { kind: 'errors', cause: 'errorShare' };
    if (!derived.platformInfo.reachable) return { kind: 'internal', cause: 'platform' };
  }
  if (derived?.kind === 'worker' && !derived.platformInfo.reachable) return { kind: 'internal', cause: 'platform' };
  if (derived?.kind === 'nats' && !derived.server.healthy) return { kind: 'errors', cause: 'unhealthy' };
  if (derived?.kind === 'cluster') return { kind: 'internal', cause: 'member' };
  return { kind: 'internal', cause: 'warning' };
}

const FRAME_CAUSES = new Set<ResourceCause>(['probeDown', 'slow', 'errorShare', 'noInstances', 'noQuorum', 'unhealthy']);

export function causeInFrames(cause: ResourceCause): boolean {
  return FRAME_CAUSES.has(cause);
}

export function rememberSince(previous: { cause: ResourceCause; since: number } | undefined, cause: ResourceCause, now: number, lastSuccessAt: number | null): { cause: ResourceCause; since: number } {
  if (previous && previous.cause === cause) return previous;
  if (cause === 'collection' && lastSuccessAt !== null && lastSuccessAt <= now) return { cause, since: lastSuccessAt };
  return { cause, since: now };
}

export function resourceReadings(input: {
  grid: number[];
  kind: ResourceKind;
  limits: ResourceLimits;
  minutes: Map<number, Record<string, Bucket>>;
  live: { kind: ReadingKind; cause: ResourceCause; collectedAt: number | null; intervalSec: number };
  overlaySince: number | null;
  unreadable?: TimeSpan[];
}): Reading[] {
  const { grid, live } = input;
  const framed = resourceFrameKeys(input.kind).length > 0 && input.minutes.size > 0;
  const staleMs = Math.max(3 * Math.max(1, live.intervalSec) * 1000, 5 * MINUTE_MS);
  const freshUntil = live.collectedAt === null ? null : live.collectedAt + staleMs;
  const overlay = isSignal(live.kind) && input.overlaySince !== null && (!framed || !causeInFrames(live.cause)) ? minuteFloor(input.overlaySince) : null;
  const rule = UNREADABLE_RULES[input.kind];
  const spans = rule ? (input.unreadable ?? []) : [];
  const masked = (at: number) => spans.length > 0 && overlapsSpans(at, at + MINUTE_MS, spans);
  let carried: ReadingKind = 'unknown';
  let carriedAt: number | null = null;
  const kinds = grid.map((at): ReadingKind => {
    const inSpan = masked(at);
    const found = framed ? input.minutes.get(at) : undefined;
    const values = found && inSpan && rule ? Object.fromEntries(Object.entries(found).filter(([key]) => !rule.keys.includes(key))) : found;
    if (values && Object.keys(values).length) {
      carried = resourceMinuteKind(input.kind, input.limits, values);
      carriedAt = at;
      return carried;
    }
    if (inSpan) return 'unknown';
    if (framed) return carriedAt !== null && at - carriedAt <= staleMs ? carried : 'unknown';
    return freshUntil !== null && at <= freshUntil ? 'ok' : 'unknown';
  });
  const last = grid.at(-1);
  if (framed && live.kind !== 'down' && live.cause !== 'disabled' && freshUntil !== null && last !== undefined && last <= freshUntil) {
    for (let index = kinds.length - 1; index >= 0 && kinds[index] === 'down'; index -= 1) kinds[index] = live.kind;
  }
  return grid.map((at, index) => {
    const kind = overlay !== null && at >= overlay ? worseKind(kinds[index], live.kind) : kinds[index];
    return { at, kind: masked(at) && (rule?.whole || kind === 'down') ? 'unknown' : kind };
  });
}

export interface DayUnits {
  good: number;
  total: number;
}

export function dayKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function measuredHours(weight: number, intervalSec: number): number {
  if (!(weight > 0)) return 0;
  return Math.min(1, (weight * Math.max(1, intervalSec) * 1000) / HOUR_MS);
}

export function hourlyUnits(points: WeightedPoint[], intervalSec: number): Map<string, DayUnits> {
  const out = new Map<string, DayUnits>();
  for (const point of points) {
    const hours = measuredHours(point.weight, intervalSec);
    if (!Number.isFinite(point.avg) || hours <= 0) continue;
    const day = dayKey(point.at);
    const units = out.get(day) ?? { good: 0, total: 0 };
    units.good += clampRatio(point.avg) * hours;
    units.total += hours;
    out.set(day, units);
  }
  for (const [day, units] of out) if (units.total < MIN_MEASURED_HOURS - 1e-9) out.delete(day);
  return out;
}

export function unitsUptime(units: Map<string, DayUnits>, days: string[]): number | null {
  let good = 0;
  let total = 0;
  for (const day of days) {
    const value = units.get(day);
    if (!value || !(value.total > 0)) continue;
    good += Math.min(value.good, value.total);
    total += value.total;
  }
  return total > 0 ? clampRatio(good / total) : null;
}

export function mergeSloDays(input: { live: Map<string, DayUnits>; stored: Map<string, DayUnits>; liveFrom: string }): Map<string, DayUnits> {
  const out = new Map<string, DayUnits>(input.stored);
  for (const [day, units] of input.live) {
    if (day >= input.liveFrom || !out.has(day)) out.set(day, units);
  }
  return out;
}

export function closedSloDays(input: { live: Map<string, DayUnits>; today: string; liveFrom: string; evaluatedDay: string | null }): [string, DayUnits][] {
  const { evaluatedDay } = input;
  if (evaluatedDay === null) return [];
  return [...input.live].filter(([day, units]) => units.total > 0 && day >= input.liveFrom && day < input.today && day < evaluatedDay);
}
