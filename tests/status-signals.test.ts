import { describe, expect, it } from 'vitest';
import type { ResourceDerived } from '@/core/resources/derived';
import type { Bucket, DayUnits, HourPoint, Reading, ReadingKind, ShowMap, SloPoint } from '@/core/status/signals';
import {
  DEFAULT_SHOW,
  HOUR_MS,
  LOOKBACK_MS,
  MIN_MEASURED_HOURS,
  MINUTE_MS,
  READING_KINDS,
  RESOURCE_CAUSES,
  SHOW_LEVELS,
  SIGNAL_KINDS,
  SLO_MEANINGS,
  checkReadings,
  closedSloDays,
  combineReadings,
  dayKey,
  defaultSignals,
  hourlyUnits,
  measuredHours,
  mergeSloDays,
  minuteFloor,
  minuteGrid,
  rememberSince,
  resourceAvailabilityKeys,
  resourceCause,
  resourceLimits,
  resourceReadings,
  resourceUnits,
  settle,
  shownLevel,
  sloMeaningOf,
  sloReadings,
  spanAt,
  unitsUptime,
} from '@/core/status/signals';
import {
  DAY_MS,
  PUBLIC_REASONS,
  STATUS_LEVELS,
  bannerReason,
  componentSources,
  componentState,
  dayBars,
  dayKeyOf,
  readComponents,
  sloSignal,
  statusComponentSchema,
  statusPreviewSchema,
  uptimeLevel,
} from '@/core/status/model';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const EN = en as Record<string, string>;
const TR = tr as Record<string, string>;
const NOW = Date.UTC(2026, 11, 16, 12, 0, 0);
const GRID = minuteGrid(NOW - LOOKBACK_MS, NOW);

function settleWith(readings: Reading[], options: { grace?: number; recovery?: number; show?: ShowMap } = {}) {
  return settle(readings, { show: options.show ?? DEFAULT_SHOW, graceMs: (options.grace ?? 10) * MINUTE_MS, recoveryMs: (options.recovery ?? 10) * MINUTE_MS });
}

function run(...parts: [ReadingKind, number][]): Reading[] {
  const total = parts.reduce((sum, [, minutes]) => sum + minutes, 0);
  const out: Reading[] = [];
  let at = NOW - (total - 1) * MINUTE_MS;
  for (const [kind, minutes] of parts) {
    for (let index = 0; index < minutes; index += 1) {
      out.push({ at, kind });
      at += MINUTE_MS;
    }
  }
  return out;
}

function samples(badShare: (at: number) => number, perMinute = 100): SloPoint[] {
  const out: SloPoint[] = [];
  for (let at = GRID[0] - 6 * HOUR_MS; at <= NOW; at += MINUTE_MS) out.push({ at, total: perMinute, good: perMinute * (1 - badShare(at)) });
  return out;
}

function sloRun(points: SloPoint[], options: { objective?: number; meaning?: 'latency' | 'errors'; fastBurn?: number | null; slowBurn?: number | null; downBelow?: number } = {}) {
  return sloReadings({
    samples: points,
    grid: GRID,
    objective: options.objective ?? 99.9,
    meaning: options.meaning ?? 'errors',
    fastBurn: options.fastBurn === undefined ? 14.4 : options.fastBurn,
    slowBurn: options.slowBurn === undefined ? 6 : options.slowBurn,
    downBelow: options.downBelow ?? 50,
    dataEnd: NOW,
  });
}

describe('status signals: burn-rate alerts', () => {
  it('keep a single bad minute off the page although the SLO alert fires for it', () => {
    const blip = NOW - 20 * MINUTE_MS;
    const { readings, facts } = sloRun(samples((at) => (at === blip ? 1 : 0)));
    expect(readings.filter((reading) => reading.kind === 'errors')).toHaveLength(5);
    expect(facts.meaning).toBe('errors');
    const settled = settleWith(readings);
    expect(settled).toMatchObject({ level: 'operational', kind: null, since: null, pending: null, clearing: null });
    expect(sloSignal({ enabled: true, total: 100, remaining: 0.5, firing: ['slo.fastBurn'] })).toBe('degraded');
  });

  it('show errors once both windows of a pair agree for longer than the grace period', () => {
    const start = NOW - 30 * MINUTE_MS;
    const { readings } = sloRun(samples((at) => (at >= start ? 0.05 : 0)));
    const first = readings.find((reading) => reading.kind === 'errors');
    expect(first).toBeDefined();
    expect(first?.at).toBeGreaterThan(start);
    const settled = settleWith(readings);
    expect(settled.level).toBe('degraded');
    expect(settled.kind).toBe('errors');
    expect(settled.since).toBe(first?.at);
    expect(NOW - (settled.since ?? NOW)).toBeGreaterThanOrEqual(10 * MINUTE_MS);
    const waiting = settleWith(readings, { grace: 30 });
    expect(waiting.level).toBe('operational');
    expect(waiting.pending).toMatchObject({ level: 'degraded', kind: 'errors', since: first?.at, showAt: (first?.at ?? 0) + 30 * MINUTE_MS });
  });

  it('use the slow pair for a steady burn and ignore burns while thresholds are off', () => {
    const start = NOW - 300 * MINUTE_MS;
    const points = samples((at) => (at >= start ? 0.008 : 0));
    expect(settleWith(sloRun(points).readings)).toMatchObject({ level: 'degraded', kind: 'errors' });
    expect(settleWith(sloRun(points, { fastBurn: null, slowBurn: null }).readings).level).toBe('operational');
    expect(settleWith(sloRun(points, { fastBurn: 14.4, slowBurn: null }).readings).level).toBe('operational');
  });

  it('treat most events failing as down and a missing evaluation as no data', () => {
    const start = NOW - 20 * MINUTE_MS;
    const { readings } = sloRun(samples((at) => (at >= start ? 0.8 : 0)));
    expect(readings.at(-1)?.kind).toBe('down');
    expect(settleWith(readings)).toMatchObject({ level: 'major', kind: 'down' });
    expect(settleWith(sloRun(samples((at) => (at >= start ? 0.8 : 0)), { downBelow: 0 }).readings)).toMatchObject({ level: 'degraded', kind: 'errors' });
    const stale = sloReadings({ samples: [], grid: GRID, objective: 99.9, meaning: 'errors', fastBurn: 14.4, slowBurn: 6, downBelow: 50, dataEnd: null });
    expect(stale.readings.every((reading) => reading.kind === 'unknown')).toBe(true);
    expect(stale.facts.stale).toBe(true);
    const old = sloReadings({ samples: samples(() => 1), grid: GRID, objective: 99.9, meaning: 'errors', fastBurn: 14.4, slowBurn: 6, downBelow: 50, dataEnd: NOW - 30 * MINUTE_MS });
    expect(old.readings.at(-1)?.kind).toBe('unknown');
    expect(old.facts.stale).toBe(true);
  });
});

describe('status signals: grace period and recovery', () => {
  it('wait for the recovery time before clearing and keep the original start through flapping', () => {
    const clearing = settleWith(run(['ok', 60], ['errors', 20], ['ok', 5]));
    expect(clearing.level).toBe('degraded');
    expect(clearing.clearing).toEqual({ since: NOW - 4 * MINUTE_MS, clearAt: NOW + 6 * MINUTE_MS });
    expect(settleWith(run(['ok', 60], ['errors', 20], ['ok', 11])).level).toBe('operational');
    const flapping = settleWith(run(['ok', 60], ['errors', 20], ['ok', 5], ['errors', 3], ['ok', 4]));
    expect(flapping.level).toBe('degraded');
    expect(flapping.since).toBe(NOW - 31 * MINUTE_MS);
    expect(settleWith(run(['ok', 60], ['errors', 9], ['ok', 1], ['errors', 9])).level).toBe('operational');
  });

  it('count missing data as clear and settle each public level on its own', () => {
    expect(settleWith(run(['errors', 20], ['unknown', 15])).level).toBe('operational');
    const escalating = settleWith(run(['ok', 30], ['slow', 30], ['down', 5]));
    expect(escalating).toMatchObject({ level: 'degraded', kind: 'slow' });
    expect(escalating.pending).toMatchObject({ level: 'major', kind: 'down', since: NOW - 4 * MINUTE_MS });
    const eased = settleWith(run(['ok', 30], ['down', 30], ['slow', 5]));
    expect(eased).toMatchObject({ level: 'major', kind: 'down' });
    expect(eased.clearing).toEqual({ since: NOW - 4 * MINUTE_MS, clearAt: NOW + 6 * MINUTE_MS });
    expect(settleWith(run(['ok', 30], ['slow', 30]), { grace: 0, recovery: 0 }).level).toBe('degraded');
    expect(settleWith(run(['slow', 3], ['ok', 1]), { grace: 0, recovery: 0 }).level).toBe('operational');
  });

  it('combine several sources by the worst public level they map to', () => {
    const slow = run(['slow', 2]);
    const internal = run(['internal', 1], ['down', 1]);
    expect(combineReadings([slow, internal], DEFAULT_SHOW).map((reading) => reading.kind)).toEqual(['slow', 'down']);
    expect(combineReadings([slow, internal], { ...DEFAULT_SHOW, internal: 'major' }).map((reading) => reading.kind)).toEqual(['internal', 'down']);
    expect(combineReadings([], DEFAULT_SHOW)).toEqual([]);
  });
});

describe('status signals: latency and availability SLOs', () => {
  it('detect what an SLO measures and allow an override', () => {
    expect(sloMeaningOf({ kind: 'traces', service: 'orders-api', mode: 'latency' }, 'auto')).toBe('latency');
    expect(sloMeaningOf({ kind: 'traces', service: 'orders-api', mode: 'errors' }, 'auto')).toBe('errors');
    expect(sloMeaningOf({ kind: 'threshold', sourceId: 'r1', key: 'api.latency_p95', op: 'below', value: 300 }, 'auto')).toBe('latency');
    expect(sloMeaningOf({ kind: 'threshold', sourceId: 'r1', key: 'http.duration_ms', op: 'below', value: 300 }, 'auto')).toBe('latency');
    expect(sloMeaningOf({ kind: 'threshold', sourceId: 'r1', key: 'api.error_pct', op: 'below', value: 1 }, 'auto')).toBe('errors');
    expect(sloMeaningOf({ kind: 'check', checkId: 'k1' }, 'auto')).toBe('errors');
    expect(sloMeaningOf(null, 'auto')).toBe('errors');
    expect(sloMeaningOf({ kind: 'check', checkId: 'k1' }, 'latency')).toBe('latency');
  });

  it('call a missed latency objective slow and the same numbers under an availability objective fine', () => {
    const start = NOW - 40 * MINUTE_MS;
    const points = samples((at) => (at >= start ? 0.03 : 0));
    const latency = sloRun(points, { objective: 99, meaning: 'latency' });
    expect(latency.readings.at(-1)?.kind).toBe('slow');
    const settled = settleWith(latency.readings);
    expect(settled).toMatchObject({ level: 'degraded', kind: 'slow' });
    const errors = sloRun(points, { objective: 99, meaning: 'errors' });
    expect(errors.readings.every((reading) => reading.kind === 'ok')).toBe(true);
    const shortDip = sloRun(samples((at) => (at >= NOW - 6 * MINUTE_MS ? 0.03 : 0)), { objective: 99, meaning: 'latency' });
    expect(shortDip.readings.at(-1)?.kind).toBe('ok');
  });

  it('give the public page a reason and a matching banner', () => {
    const slow = componentState({ automatic: true, declared: [], maintenance: false, signal: { level: 'degraded', kind: 'slow', since: NOW - HOUR_MS } });
    expect(slow).toEqual({ level: 'degraded', reason: 'slow', since: NOW - HOUR_MS, cause: 'signal' });
    const errors = componentState({ automatic: true, declared: [], maintenance: false, signal: { level: 'degraded', kind: 'errors', since: NOW } });
    expect(bannerReason([slow, { level: 'operational', reason: null }], 'degraded')).toBe('slow');
    expect(bannerReason([errors], 'degraded')).toBe('errors');
    expect(bannerReason([slow, errors], 'degraded')).toBeNull();
    expect(bannerReason([slow, { level: 'degraded', reason: 'incident' }], 'degraded')).toBeNull();
    expect(bannerReason([{ level: 'partial', reason: 'errors' }], 'partial')).toBeNull();
    const incident = componentState({ automatic: true, declared: [{ level: 'partial', since: NOW - 300_000 }, { level: 'degraded', since: NOW - 900_000 }], maintenance: true, signal: { level: 'major', kind: 'down', since: NOW } });
    expect(incident).toEqual({ level: 'partial', reason: 'incident', since: NOW - 900_000, cause: 'incident' });
    expect(componentState({ automatic: true, declared: [], maintenance: true, signal: { level: 'major', kind: 'down', since: NOW } })).toMatchObject({ level: 'maintenance', reason: 'maintenance' });
    expect(componentState({ automatic: false, declared: [], maintenance: false, signal: { level: 'major', kind: 'down', since: NOW } })).toMatchObject({ level: 'operational', reason: null, cause: 'manual' });
    expect(componentState({ automatic: true, declared: [], maintenance: false, signal: { level: 'operational', kind: null, since: null } })).toMatchObject({ level: 'operational', reason: null, cause: 'clear' });
  });
});

describe('status signals: synthetic checks', () => {
  const check = { enabled: true, intervalSec: 60, lastRunAt: NOW - 30_000, lastOk: false, failures: 2 };

  it('keep failures below the threshold off the page', () => {
    const runs = [
      { at: NOW - HOUR_MS, ok: true },
      { at: NOW - 2 * MINUTE_MS, ok: false },
      { at: NOW - MINUTE_MS, ok: false },
    ];
    const { readings, facts } = checkReadings({ runs, grid: GRID, check, failAfter: 3, now: NOW });
    expect(readings.every((reading) => reading.kind === 'ok')).toBe(true);
    expect(facts).toMatchObject({ failures: 2, failAfter: 3, failingSince: NOW - 2 * MINUTE_MS, stale: false });
    expect(settleWith(readings).level).toBe('operational');
  });

  it('show a sustained run of failures as down and honour a component override', () => {
    const runs = Array.from({ length: 15 }, (_, index) => ({ at: NOW - (14 - index) * MINUTE_MS, ok: false }));
    const failing = { ...check, failures: 15 };
    const down = checkReadings({ runs, grid: GRID, check: failing, failAfter: 3, now: NOW });
    expect(down.readings.at(-1)?.kind).toBe('down');
    expect(settleWith(down.readings)).toMatchObject({ level: 'major', kind: 'down', since: NOW - 12 * MINUTE_MS });
    const patient = checkReadings({ runs, grid: GRID, check: failing, failAfter: 20, now: NOW });
    expect(settleWith(patient.readings).level).toBe('operational');
    const counted = checkReadings({ runs: [], grid: GRID, check: { ...check, failures: 20 }, failAfter: 3, now: NOW });
    expect(settleWith(counted.readings)).toMatchObject({ level: 'major', kind: 'down' });
  });

  it('read a silent, disabled or never-run check as no data', () => {
    const stale = checkReadings({ runs: [], grid: GRID, check: { ...check, failures: 9, lastRunAt: NOW - 2 * HOUR_MS }, failAfter: 1, now: NOW });
    expect(stale.readings.at(-1)?.kind).toBe('unknown');
    expect(stale.facts.stale).toBe(true);
    expect(settleWith(stale.readings).level).toBe('operational');
    expect(checkReadings({ runs: [], grid: GRID, check: { ...check, enabled: false }, failAfter: 1, now: NOW }).readings.every((reading) => reading.kind === 'unknown')).toBe(true);
    expect(checkReadings({ runs: [], grid: GRID, check: { ...check, lastRunAt: null, lastOk: null }, failAfter: 1, now: NOW }).readings.every((reading) => reading.kind === 'unknown')).toBe(true);
  });
});

describe('status signals: resources', () => {
  const api = (patch: Record<string, unknown>) => ({ kind: 'api', errorShare: null, traffic: null, health: null, platformInfo: { reachable: true }, ...patch }) as unknown as ResourceDerived;

  it('keep internal warnings internal and pass customer-facing problems through', () => {
    const view = { kind: 'api' as const, enabled: true, error: null, config: { errorPct: 1 } };
    expect(resourceCause({ ...view, status: 'DEGRADED', derived: api({ platformInfo: { reachable: false } }) })).toEqual({ kind: 'internal', cause: 'platform' });
    expect(resourceCause({ ...view, status: 'DEGRADED', derived: api({ errorShare: 0.05, traffic: { requestRate: 1 } }) })).toEqual({ kind: 'errors', cause: 'errorShare' });
    expect(resourceCause({ ...view, status: 'DEGRADED', derived: api({ errorShare: 0.5, traffic: { requestRate: 0.05 }, platformInfo: { reachable: false } }) })).toEqual({ kind: 'internal', cause: 'platform' });
    expect(resourceCause({ ...view, status: 'DOWN', error: 'connect ECONNREFUSED', derived: null })).toEqual({ kind: 'down', cause: 'collection' });
    expect(resourceCause({ ...view, status: 'UNKNOWN', error: 'getaddrinfo ENOTFOUND', derived: null })).toEqual({ kind: 'unknown', cause: 'unknown' });
    expect(resourceCause({ ...view, status: 'DOWN', derived: api({ health: { up: false } }) })).toEqual({ kind: 'down', cause: 'probeDown' });
    expect(resourceCause({ kind: 'worker', enabled: true, error: null, config: {}, status: 'DOWN', derived: { kind: 'worker', instances: 0, consumes: ['orders'], platformInfo: { reachable: true } } as unknown as ResourceDerived })).toEqual({ kind: 'down', cause: 'noInstances' });
    expect(resourceCause({ kind: 'cluster', enabled: true, error: null, config: {}, status: 'DOWN', derived: { kind: 'cluster', health: { hasQuorum: false, up: 1 } } as unknown as ResourceDerived })).toEqual({ kind: 'down', cause: 'noQuorum' });
    expect(resourceCause({ kind: 'cluster', enabled: true, error: null, config: {}, status: 'DEGRADED', derived: { kind: 'cluster', health: { hasQuorum: true, up: 2 } } as unknown as ResourceDerived })).toEqual({ kind: 'internal', cause: 'member' });
    expect(resourceCause({ kind: 'endpoint', enabled: true, error: null, config: {}, status: 'DEGRADED', derived: { kind: 'endpoint', slow: true } as unknown as ResourceDerived })).toEqual({ kind: 'slow', cause: 'slow' });
    expect(resourceCause({ kind: 'nats', enabled: true, error: null, config: {}, status: 'DEGRADED', derived: { kind: 'nats', server: { healthy: false } } as unknown as ResourceDerived })).toEqual({ kind: 'errors', cause: 'unhealthy' });
    expect(resourceCause({ kind: 'redis', enabled: true, error: null, config: {}, status: 'DEGRADED', derived: { kind: 'redis' } as unknown as ResourceDerived })).toEqual({ kind: 'internal', cause: 'warning' });
    expect(resourceCause({ kind: 'redis', enabled: true, error: null, config: {}, status: 'UP', derived: null })).toEqual({ kind: 'ok', cause: 'ok' });
    expect(resourceCause({ kind: 'redis', enabled: false, error: null, config: {}, status: 'DOWN', derived: null })).toEqual({ kind: 'unknown', cause: 'disabled' });
    expect(shownLevel('internal', DEFAULT_SHOW)).toBe('operational');
  });

  it('hide an internal warning by default and show it only when mapped', () => {
    const limits = resourceLimits('api', { errorPct: 1 }, null);
    const readings = resourceReadings({ grid: GRID, kind: 'api', limits, minutes: new Map(), live: { kind: 'internal', cause: 'platform', collectedAt: NOW - 5_000, intervalSec: 10 }, overlaySince: NOW - HOUR_MS });
    expect(readings.at(-1)?.kind).toBe('internal');
    expect(readings[0].kind).toBe('ok');
    expect(settleWith(readings).level).toBe('operational');
    expect(settleWith(readings, { show: { ...DEFAULT_SHOW, internal: 'degraded' } })).toMatchObject({ level: 'degraded', kind: 'internal', since: NOW - HOUR_MS });
    const since = rememberSince(undefined, 'collection', NOW, NOW - 20 * MINUTE_MS);
    expect(since).toEqual({ cause: 'collection', since: NOW - 20 * MINUTE_MS });
    expect(rememberSince(since, 'collection', NOW + MINUTE_MS, NOW)).toBe(since);
    expect(rememberSince(since, 'platform', NOW, null)).toEqual({ cause: 'platform', since: NOW });
  });

  it('call an endpoint slow only when whole minutes are slow and down when probes fail', () => {
    const limits = resourceLimits('endpoint', { slowMs: 1000 }, null);
    const minutes = (kind: (at: number) => 'fast' | 'slow' | 'down') =>
      new Map(
        GRID.map((at) => {
          const state = kind(at);
          return [at, { 'endpoint.up': state === 'down' ? { avg: 0, min: 0, max: 0 } : { avg: 1, min: 1, max: 1 }, 'endpoint.latency_ms': state === 'slow' ? { avg: 1600, min: 1400, max: 1900 } : { avg: 120, min: 90, max: 1500 } }];
        }),
      );
    const live = { kind: 'ok' as const, cause: 'ok' as const, collectedAt: NOW, intervalSec: 10 };
    const sustained = resourceReadings({ grid: GRID, kind: 'endpoint', limits, minutes: minutes((at) => (at > NOW - 15 * MINUTE_MS ? 'slow' : 'fast')), live, overlaySince: null });
    expect(settleWith(sustained)).toMatchObject({ level: 'degraded', kind: 'slow' });
    const blip = resourceReadings({ grid: GRID, kind: 'endpoint', limits, minutes: minutes((at) => (at === NOW - 5 * MINUTE_MS ? 'slow' : 'fast')), live, overlaySince: null });
    expect(blip.filter((reading) => reading.kind === 'slow')).toHaveLength(1);
    expect(settleWith(blip).level).toBe('operational');
    const down = resourceReadings({ grid: GRID, kind: 'endpoint', limits, minutes: minutes((at) => (at > NOW - 12 * MINUTE_MS ? 'down' : 'fast')), live: { ...live, kind: 'down', cause: 'probeDown' }, overlaySince: null });
    expect(settleWith(down)).toMatchObject({ level: 'major', kind: 'down' });
    const sparse = minutes(() => 'fast');
    for (const at of GRID.slice(-20)) sparse.delete(at);
    const gap = resourceReadings({ grid: GRID, kind: 'endpoint', limits, minutes: sparse, live, overlaySince: null });
    expect(gap.at(-16)?.kind).toBe('ok');
    expect(gap.at(-15)?.kind).toBe('unknown');
  });

  it('keep a failing health check off the page while requests succeed and let the latest status overrule recent minutes', () => {
    const limits = resourceLimits('api', { errorPct: 1 }, null);
    const minutes = (failing: number, served: number) =>
      new Map(
        GRID.map((at) => {
          const health = at > NOW - failing * MINUTE_MS ? 0 : 1;
          return [at, { 'health.up': { avg: health, min: health, max: health }, 'api.rate.2xx': { avg: served, min: served, max: served } }];
        }),
      );
    const down = { kind: 'down' as const, cause: 'probeDown' as const, collectedAt: NOW - 5_000, intervalSec: 10 };
    const serving = resourceReadings({ grid: GRID, kind: 'api', limits, minutes: minutes(30, 4), live: down, overlaySince: null });
    expect(serving.every((reading) => reading.kind === 'ok')).toBe(true);
    const outage = resourceReadings({ grid: GRID, kind: 'api', limits, minutes: minutes(30, 0), live: down, overlaySince: null });
    expect(settleWith(outage)).toMatchObject({ level: 'major', kind: 'down', since: NOW - 29 * MINUTE_MS });
    const unsure = resourceReadings({ grid: GRID, kind: 'api', limits, minutes: minutes(30, 0), live: { ...down, kind: 'unknown', cause: 'unknown' }, overlaySince: null });
    expect(unsure.slice(-30).every((reading) => reading.kind === 'unknown')).toBe(true);
    expect(settleWith(unsure).level).toBe('operational');
    const silent = resourceReadings({ grid: GRID, kind: 'api', limits, minutes: minutes(30, 0), live: { ...down, kind: 'unknown', cause: 'unknown', collectedAt: NOW - HOUR_MS }, overlaySince: null });
    expect(silent.at(-1)?.kind).toBe('down');
    const noFrames = resourceReadings({ grid: GRID, kind: 'worker', limits: resourceLimits('worker', {}, null), minutes: new Map(), live: { ...down, cause: 'noInstances' }, overlaySince: NOW - 20 * MINUTE_MS });
    expect(settleWith(noFrames)).toMatchObject({ level: 'major', kind: 'down', since: NOW - 20 * MINUTE_MS });
  });

  it('count the time wizmoni could not read a resource as unknown, in readings and in availability', () => {
    const unreadable = { from: NOW - 40 * MINUTE_MS, to: NOW - 5 * MINUTE_MS };
    const inside = (at: number) => at >= unreadable.from && at < unreadable.to;
    const probes = new Map(GRID.map((at) => [at, { 'endpoint.up': inside(at) ? { avg: 0, min: 0, max: 0 } : { avg: 1, min: 1, max: 1 } }]));
    const live = { kind: 'ok' as const, cause: 'ok' as const, collectedAt: NOW - 5_000, intervalSec: 30 };
    const endpointLimits = resourceLimits('endpoint', { slowMs: 1000 }, null);
    const counted = resourceReadings({ grid: GRID, kind: 'endpoint', limits: endpointLimits, minutes: probes, live, overlaySince: null });
    expect(settleWith(counted)).toMatchObject({ level: 'major', kind: 'down' });
    const known = resourceReadings({ grid: GRID, kind: 'endpoint', limits: endpointLimits, minutes: probes, live, overlaySince: null, unreadable: [unreadable] });
    expect(known.filter((reading) => reading.kind === 'down')).toHaveLength(0);
    expect(known.filter((reading) => reading.kind === 'unknown')).toHaveLength(35);
    expect(settleWith(known).level).toBe('operational');

    const apiLimits = resourceLimits('api', { errorPct: 1 }, null);
    const health = (failingErrors: number) =>
      new Map(
        GRID.map((at): [number, Record<string, Bucket>] => [
          at,
          inside(at)
            ? { 'health.up': { avg: 0, min: 0, max: 0 }, 'api.request_rate': { avg: 1, min: 1, max: 1 }, 'api.error_pct': { avg: failingErrors, min: failingErrors, max: failingErrors } }
            : { 'health.up': { avg: 1, min: 1, max: 1 } },
        ]),
      );
    const quiet = resourceReadings({ grid: GRID, kind: 'api', limits: apiLimits, minutes: health(0), live: { ...live, kind: 'down', cause: 'probeDown' }, overlaySince: null, unreadable: [unreadable] });
    expect(quiet.filter((reading) => inside(reading.at)).every((reading) => reading.kind === 'ok')).toBe(true);
    const failing = resourceReadings({ grid: GRID, kind: 'api', limits: apiLimits, minutes: health(60), live, overlaySince: null, unreadable: [unreadable] });
    expect(failing.filter((reading) => inside(reading.at)).every((reading) => reading.kind === 'errors')).toBe(true);

    const hourAt = (index: number) => Date.UTC(2026, 11, 15, index, 0, 0);
    const hours: HourPoint[] = Array.from({ length: 6 }, (_, index) => ({ at: hourAt(index), samples: 120, values: { 'endpoint.up': { avg: index === 2 ? 0.2 : 1, weight: 120 } } }));
    const blind = { from: hourAt(2) + 10 * MINUTE_MS, to: hourAt(2) + 50 * MINUTE_MS };
    expect(resourceUnits('endpoint', endpointLimits, hours, 30)?.units.get('2026-12-15')).toEqual({ good: 5.2, total: 6 });
    expect(resourceUnits('endpoint', endpointLimits, hours, 30, [blind])?.units.get('2026-12-15')).toEqual({ good: 5, total: 5 });
    const requests: HourPoint[] = hours.map((hour) => ({ ...hour, values: { 'health.up': { avg: 0, weight: 120 }, 'api.error_pct': { avg: 0, weight: 120 } } }));
    expect(resourceUnits('api', apiLimits, requests, 30, [blind])?.units.get('2026-12-15')).toEqual({ good: 6, total: 6 });
    expect(spanAt(NOW - 20 * MINUTE_MS, [unreadable])).toBe(unreadable);
    expect(spanAt(NOW, [unreadable])).toBeNull();
  });
});

describe('status availability', () => {
  it('say which sources can measure availability', () => {
    const withHealth = resourceLimits('api', { health: { target: 'https://orders-api.example.test/health' } }, null);
    expect(resourceAvailabilityKeys('worker', resourceLimits('worker', {}, null))).toEqual([]);
    expect(resourceAvailabilityKeys('redis', resourceLimits('redis', {}, null))).toEqual([]);
    expect(resourceAvailabilityKeys('postgres', resourceLimits('postgres', {}, null))).toEqual([]);
    expect(resourceAvailabilityKeys('api', resourceLimits('api', {}, null))).toEqual(['api.error_pct']);
    expect(resourceAvailabilityKeys('api', withHealth)).toEqual(['api.error_pct', 'health.up']);
    expect(resourceAvailabilityKeys('endpoint', resourceLimits('endpoint', {}, null))).toEqual(['endpoint.up']);
    expect(resourceAvailabilityKeys('nats', resourceLimits('nats', {}, null))).toEqual(['server.up']);
    expect(resourceAvailabilityKeys('cluster', resourceLimits('cluster', {}, null))).toEqual(['cluster.quorum']);
    expect(resourceUnits('api', resourceLimits('api', {}, null), [], 30)).toBeNull();
    expect(resourceUnits('api', withHealth, [], 30)).toEqual({ units: new Map(), basis: 'up' });
    expect(resourceUnits('worker', resourceLimits('worker', {}, null), [], 30)).toBeNull();
    expect(resourceUnits('endpoint', resourceLimits('endpoint', {}, null), [], 30)).toEqual({ units: new Map(), basis: 'up' });
  });

  it('show an unmeasured component as unmeasured days, never as green bars', () => {
    const bars = dayBars({ days: 5, end: NOW, units: new Map(), hourly: false, incidents: [{ from: NOW - 2 * DAY_MS, to: NOW - 2 * DAY_MS + HOUR_MS, severity: 'WARN' }], assumeUp: false });
    expect(bars.map((bar) => bar.level)).toEqual([null, null, 'partial', null, null]);
    expect(bars.every((bar) => bar.uptime === null && bar.coverage === null)).toBe(true);
    expect(unitsUptime(new Map(), bars.map((bar) => bar.day))).toBeNull();
  });

  it('build the bars and the percentage from the same hourly units in UTC', () => {
    const today = dayKey(NOW);
    const at = (daysAgo: number, hour: number) => Date.UTC(2026, 11, 16 - daysAgo, hour, 0, 0);
    const points: { at: number; avg: number; weight: number }[] = [];
    for (let hour = 0; hour < 24; hour += 1) points.push({ at: at(2, hour), avg: hour < 2 ? 0.5 : 1, weight: 60 });
    for (let hour = 12; hour < 24; hour += 1) points.push({ at: at(1, hour), avg: 1, weight: 60 });
    for (let hour = 0; hour < 12; hour += 1) points.push({ at: at(0, hour), avg: hour === 3 ? 0 : 1, weight: 60 });
    points.push({ at: at(0, 5), avg: Number.NaN, weight: 60 });
    const units = hourlyUnits(points, 60);
    expect(units.get(today)).toEqual({ good: 11, total: 12 });
    const bars = dayBars({ days: 4, end: NOW, units, hourly: true, incidents: [], target: 0.999, assumeUp: false });
    expect(bars.map((bar) => bar.day)).toEqual([at(3, 0), at(2, 0), at(1, 0), at(0, 0)].map(dayKey));
    expect(bars[0]).toMatchObject({ uptime: null, level: null, coverage: 0, partial: false });
    expect(bars[1]).toMatchObject({ uptime: 23 / 24, coverage: 1, partial: false, level: uptimeLevel(23 / 24, 0.999) });
    expect(bars[2]).toMatchObject({ uptime: 1, coverage: 0.5, partial: true, level: 'operational' });
    expect(bars[3]).toMatchObject({ uptime: 11 / 12, coverage: 1, partial: true });
    const period = unitsUptime(units, bars.map((bar) => bar.day));
    expect(period).toBeCloseTo(46 / 48, 10);
    const weighted = bars.reduce((sum, bar) => sum + (bar.uptime ?? 0) * (units.get(bar.day)?.total ?? 0), 0) / bars.reduce((sum, bar) => sum + (units.get(bar.day)?.total ?? 0), 0);
    expect(weighted).toBeCloseTo(period ?? 0, 10);
    for (const moment of [Date.UTC(2026, 11, 14, 23, 59, 59), Date.UTC(2026, 11, 15, 0, 0, 0), NOW]) expect(dayKey(moment)).toBe(dayKeyOf(moment));
    expect(hourlyUnits([{ at: Date.UTC(2026, 11, 14, 23, 30), avg: 1, weight: 60 }], 60).has('2026-12-14')).toBe(true);
  });

  it('weigh each hour by the time it was measured and take an API\'s availability from its requests', () => {
    const at = (day: number, hour: number) => Date.UTC(2026, 11, day, hour, 0, 0);
    const hour = (moment: number, samples: number, values: Record<string, [number, number]>): HourPoint => ({
      at: moment,
      samples,
      values: Object.fromEntries(Object.entries(values).map(([key, [avg, weight]]) => [key, { avg, weight }])),
    });
    const hours: HourPoint[] = [
      hour(at(10, 7), 2, { 'health.up': [0, 2] }),
      ...[8, 9, 10, 11].map((index) => hour(at(10, index), 120, { 'health.up': [0.88, 120], 'api.error_pct': [0.05, 105] })),
      hour(at(11, 3), 50, { 'health.up': [0, 50] }),
      hour(at(11, 4), 46, { 'health.up': [0, 46] }),
      ...Array.from({ length: 10 }, (_, index) => hour(at(14, index + 6), 120, { 'health.up': [0.99, 120], 'api.error_pct': [0.02, 120] })),
      hour(at(14, 20), 1, { 'health.up': [0, 1], 'api.error_pct': [0, 1] }),
    ];
    const limits = resourceLimits('api', { errorPct: 1, health: { target: 'https://orders-api.example.test/health' } }, null);

    const evenHours = new Map<string, DayUnits>();
    for (const item of hours) {
      const day = dayKey(item.at);
      const units = evenHours.get(day) ?? { good: 0, total: 0 };
      evenHours.set(day, { good: units.good + item.values['health.up'].avg, total: units.total + 1 });
    }
    expect(unitsUptime(evenHours, [...evenHours.keys()])).toBeLessThan(0.75);

    const measured = resourceUnits('api', limits, hours, 30);
    expect(measured?.basis).toBe('requests');
    const units = measured?.units ?? new Map<string, DayUnits>();
    expect([...units.keys()]).toEqual(['2026-12-10', '2026-12-14']);
    expect(units.get('2026-12-10')?.total).toBeCloseTo(3.5, 10);
    expect(units.get('2026-12-10')?.good).toBeCloseTo(3.5 * 0.9995, 10);
    expect(units.get('2026-12-14')?.total).toBeCloseTo(10 + 1 / 120, 10);
    const period = unitsUptime(units, [...units.keys()]) ?? 0;
    expect(period).toBeCloseTo((3.5 * 0.9995 + 10 * 0.9998 + 1 / 120) / (3.5 + 10 + 1 / 120), 10);
    expect(period).toBeGreaterThan(0.999);

    const end = Date.UTC(2026, 11, 16, 12, 0, 0);
    const bars = dayBars({ days: 7, end, units, hourly: true, incidents: [], target: 0.999, assumeUp: false });
    expect(bars.map((bar) => [bar.day, bar.level, bar.uptime === null ? null : Number(bar.uptime.toFixed(6))])).toEqual([
      ['2026-12-10', 'operational', 0.9995],
      ['2026-12-11', null, null],
      ['2026-12-12', null, null],
      ['2026-12-13', null, null],
      ['2026-12-14', 'operational', Number(((10 * 0.9998 + 1 / 120) / (10 + 1 / 120)).toFixed(6))],
      ['2026-12-15', null, null],
      ['2026-12-16', null, null],
    ]);
    expect(bars[0].coverage).toBeCloseTo(3.5 / 24, 10);
    expect(bars[0].partial).toBe(true);
    expect(bars[1]).toMatchObject({ coverage: 0, partial: false });

    const healthOnly = hours.map((item) => ({ ...item, values: { 'health.up': item.values['health.up'] } }));
    const fallback = resourceUnits('api', limits, healthOnly, 30);
    expect(fallback?.basis).toBe('up');
    expect([...(fallback?.units.keys() ?? [])]).toEqual(['2026-12-10', '2026-12-14']);
    expect(unitsUptime(fallback?.units ?? new Map(), ['2026-12-10'])).toBeCloseTo((4 * 0.88) / (4 + 2 / 120), 10);
    expect(resourceUnits('api', resourceLimits('api', {}, null), healthOnly, 30)).toBeNull();

    expect(hourlyUnits([{ at: at(12, 7), avg: 0, weight: 96 }], 30).size).toBe(0);
    expect(MIN_MEASURED_HOURS).toBe(1);
    const wake = hourlyUnits([{ at: at(13, 0), avg: 0, weight: 1 }, { at: at(13, 1), avg: 1, weight: 120 }], 30);
    expect(unitsUptime(wake, ['2026-12-13'])).toBeCloseTo(1 / (1 + 1 / 120), 10);
    expect(measuredHours(500, 30)).toBe(1);
    expect(measuredHours(0, 30)).toBe(0);
    expect(measuredHours(12, 300)).toBe(1);
  });

  it('keep SLO days after the samples are gone and store only closed, fully sampled days', () => {
    const stored = new Map<string, DayUnits>([
      ['2026-11-01', { good: 90, total: 100 }],
      ['2026-12-10', { good: 1, total: 1 }],
    ]);
    const live = new Map<string, DayUnits>([
      ['2026-11-01', { good: 10, total: 10 }],
      ['2026-11-25', { good: 5, total: 10 }],
      ['2026-12-10', { good: 99, total: 100 }],
      ['2026-12-16', { good: 50, total: 50 }],
    ]);
    const merged = mergeSloDays({ live, stored, liveFrom: '2026-11-20' });
    expect(merged.get('2026-11-01')).toEqual({ good: 90, total: 100 });
    expect(merged.get('2026-12-10')).toEqual({ good: 99, total: 100 });
    expect(merged.get('2026-12-16')).toEqual({ good: 50, total: 50 });
    expect(closedSloDays({ live, today: '2026-12-16', liveFrom: '2026-11-20', evaluatedDay: '2026-12-16' }).map(([day]) => day)).toEqual(['2026-11-25', '2026-12-10']);
    expect(closedSloDays({ live, today: '2026-12-16', liveFrom: '2026-11-20', evaluatedDay: '2026-12-10' }).map(([day]) => day)).toEqual(['2026-11-25']);
    expect(closedSloDays({ live, today: '2026-12-16', liveFrom: '2026-11-20', evaluatedDay: null })).toEqual([]);
  });
});

describe('status component settings', () => {
  const base = { id: 'c1', name: 'Orders API', source: { type: 'check', id: 'k1' } };

  it('fill sensible defaults so saved pages keep working', () => {
    const parsed = statusComponentSchema.parse(base);
    expect(parsed).toMatchObject({ extra: [], automatic: true, signals: defaultSignals() });
    expect(parsed.signals).toEqual({ graceMin: 10, recoveryMin: 10, show: DEFAULT_SHOW, meaning: 'auto', fastBurn: null, slowBurn: null, downBelow: 50, failAfter: null });
    const issue = (patch: Record<string, unknown>) => statusComponentSchema.safeParse({ ...base, ...patch }).error?.issues[0].message;
    expect(issue({ signals: { graceMin: 61 } })).toBe('statusPage.error.signals');
    expect(issue({ signals: { show: { slow: 'loud' } } })).toBe('statusPage.error.signals');
    expect(issue({ signals: { fastBurn: 0 } })).toBe('statusPage.error.signals');
    expect(issue({ extra: Array.from({ length: 4 }, (_, index) => ({ type: 'slo', id: `s${index}` })) })).toBe('statusPage.error.tooManySources');
    expect(readComponents([{ ...base, signals: { graceMin: 'soon' } }])[0]).toMatchObject({ id: 'c1', signals: defaultSignals() });
    expect(componentSources({ source: { type: 'check', id: 'k1' }, extra: [{ type: 'slo', id: 's1' }, { type: 'check', id: 'k1' }] })).toEqual([
      { type: 'check', id: 'k1' },
      { type: 'slo', id: 's1' },
    ]);
    expect(statusPreviewSchema.safeParse({ components: [{ ...base, name: '' }], uptimeDays: 90, historyDays: 14 }).success).toBe(true);
  });

  it('have words for every reason, signal and cause in both languages', () => {
    const keys = [
      ...PUBLIC_REASONS.map((reason) => `statusPage.reason.${reason}`),
      ...STATUS_LEVELS.map((level) => `statusPage.levelHint.${level}`),
      ...SIGNAL_KINDS.flatMap((kind) => [`statusPage.signals.kind.${kind}`, `statusPage.signals.kindHint.${kind}`]),
      ...SHOW_LEVELS.filter((level) => level !== 'hidden').map((level) => `statusPage.level.${level}`),
      ...SLO_MEANINGS.map((meaning) => `statusPage.signals.meaning.${meaning}`),
      ...READING_KINDS.map((kind) => `statusPage.explain.reading.${kind}`),
      ...RESOURCE_CAUSES.map((cause) => `statusPage.explain.resource.cause.${cause}`),
      ...['noSource', 'healthCheck', 'missing'].map((hint) => `statusPage.explain.availability.${hint}`),
      'statusPage.banner.degradedSlow',
      'statusPage.banner.degradedErrors',
      'statusPage.notMeasured',
    ];
    for (const key of keys) {
      expect(EN, key).toHaveProperty([key]);
      expect(TR, key).toHaveProperty([key]);
    }
  });

  it('round minutes down onto the grid', () => {
    expect(minuteFloor(NOW + 59_999)).toBe(NOW);
    expect(GRID).toHaveLength(181);
    expect(GRID.at(-1)).toBe(NOW);
  });
});
