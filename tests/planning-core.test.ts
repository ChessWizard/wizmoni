import { describe, expect, it } from 'vitest';
import type { Condition, Phases, Rollback } from '@/core/planning/chaos';
import { breachedGuardrail, chaosInputSchema, holdUntil, judgeExpectation, observe, recoveryOf, retryDue, seriesKey, verdictOf, watchList } from '@/core/planning/chaos';
import { coverageOf, dependencyRows, readResilience } from '@/core/planning/dependencies';
import type { Sample } from '@/core/planning/forecast';
import { DAY_MS, HOUR_MS, backtest, boundedStatus, confidenceOf, crossing, fitSeries, forecastStatus, predict, readPlanningSettings } from '@/core/planning/forecast';
import type { LoadSummary, ServerWindow } from '@/core/planning/loadtest';
import { LoadTestError, analyseLoad, loadWindow, parseK6, roundRate, sustainedPeak } from '@/core/planning/loadtest';
import { entryProfile, factorForVolume, parseVolume, volumeAtFactor, weeksToVolume } from '@/core/planning/volume';
import type { SystemEdge, SystemModel, SystemNode } from '@/core/system/model';

const START = Date.UTC(2026, 10, 2);
const MIN = 60_000;

function noise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648 - 0.5;
  };
}

function truth(at: number): number {
  const hour = Math.floor(at / HOUR_MS);
  const hours = (at - START) / HOUR_MS;
  return 40 + 0.1 * hours + 6 * Math.sin((2 * Math.PI * (hour % 168)) / 168) + 2 * Math.sin((2 * Math.PI * (hour % 24)) / 24);
}

function history(days: number, jitter = 0.4): Sample[] {
  const random = noise(7);
  return Array.from({ length: days * 24 }, (_, index) => {
    const at = START + index * HOUR_MS;
    return { at, value: truth(at) + random() * jitter };
  });
}

describe('forecast', () => {
  const samples = history(21);
  const now = samples[samples.length - 1].at;
  const fit = fitSeries(samples);

  it('recovers the trend and the weekly pattern', () => {
    expect(fit).not.toBeNull();
    if (!fit) return;
    expect(fit.seasonality).toBe('weekly');
    expect(fit.slopePerHour).toBeGreaterThan(0.095);
    expect(fit.slopePerHour).toBeLessThan(0.105);
    for (const ahead of [6, 30, 77]) expect(Math.abs(predict(fit, now + ahead * HOUR_MS) - truth(now + ahead * HOUR_MS))).toBeLessThan(1.5);
  });

  it('finds the crossing close to the true one, with the band crossing first', () => {
    if (!fit) throw new Error('no fit');
    let real = 0;
    for (let at = now; at < now + 30 * DAY_MS; at += HOUR_MS) {
      if (truth(at) >= 100) {
        real = at;
        break;
      }
    }
    const result = crossing(fit, 100, now, samples[samples.length - 1].value);
    expect(result.already).toBe(false);
    expect(result.extrapolated).toBe(false);
    expect(Math.abs((result.expectedAt ?? 0) - real)).toBeLessThanOrEqual(12 * HOUR_MS);
    expect(result.earliestAt ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(result.expectedAt ?? 0);
  });

  it('extrapolates past the horizon, gives up past a year and flags a limit already reached', () => {
    if (!fit) throw new Error('no fit');
    const far = crossing(fit, 400, now, 90);
    expect(far.extrapolated).toBe(true);
    expect(((far.expectedAt ?? 0) - now) / DAY_MS).toBeGreaterThan(100);
    expect(((far.expectedAt ?? 0) - now) / DAY_MS).toBeLessThan(140);
    expect(crossing(fit, 5_000, now, 90).expectedAt).toBeNull();
    expect(crossing(fit, 50, now, 90)).toMatchObject({ already: true, expectedAt: now });
  });

  it('measures its own error and turns it into confidence', () => {
    if (!fit) throw new Error('no fit');
    const check = backtest(samples);
    expect(check).not.toBeNull();
    expect(check?.error ?? 1).toBeLessThan(0.05);
    expect(confidenceOf(fit, check)).toBe('high');
    expect(confidenceOf(fit, null)).toBe('low');
    const short = fitSeries(history(4));
    expect(short?.seasonality).toBe('daily');
    expect(short && confidenceOf(short, backtest(history(4)))).toBe('medium');
  });

  it('needs at least twelve hourly points', () => {
    expect(fitSeries(history(1).slice(0, 10))).toBeNull();
    expect(fitSeries(history(1).slice(0, 12))?.seasonality).toBe('none');
  });

  it('turns a crossing into a status and never alerts on low confidence', () => {
    const at = (days: number) => ({ expectedAt: START + days * DAY_MS, earliestAt: null, extrapolated: false, already: false });
    expect(forecastStatus(null, START, 14, 3, 'high')).toBe('none');
    expect(forecastStatus({ ...at(0), already: true }, START, 14, 3, 'high')).toBe('crit');
    expect(forecastStatus({ ...at(0), already: true }, START, 14, 3, 'low')).toBe('warn');
    expect(boundedStatus('crit', true)).toBe('warn');
    expect(boundedStatus('crit', false)).toBe('crit');
    expect(boundedStatus('warn', true)).toBe('warn');
    expect(forecastStatus(at(2), START, 14, 3, 'medium')).toBe('crit');
    expect(forecastStatus(at(10), START, 14, 3, 'high')).toBe('warn');
    expect(forecastStatus(at(20), START, 14, 3, 'high')).toBe('ok');
    expect(forecastStatus(at(2), START, 14, 3, 'low')).toBe('ok');
    expect(forecastStatus({ ...at(0), expectedAt: null }, START, 14, 3, 'high')).toBe('ok');
  });

  it('keeps the settings in range', () => {
    expect(readPlanningSettings(null)).toMatchObject({ forecastAlerts: true, warnDays: 14, critDays: 3, chaosEnabled: false });
    expect(readPlanningSettings({ warnDays: 5, critDays: 9 })).toMatchObject({ warnDays: 5, critDays: 5 });
    expect(readPlanningSettings({ warnDays: 500, critDays: 0, forecastAlerts: false, chaosEnabled: 'yes' })).toMatchObject({ warnDays: 90, critDays: 1, forecastAlerts: false, chaosEnabled: false });
  });
});

describe('daily volume', () => {
  it('reads volumes the way people write them', () => {
    expect(parseVolume('50M')).toBe(50_000_000);
    expect(parseVolume('50 milyon')).toBe(50_000_000);
    expect(parseVolume('2,5 milyon')).toBe(2_500_000);
    expect(parseVolume('2.5m')).toBe(2_500_000);
    expect(parseVolume('50.000.000')).toBe(50_000_000);
    expect(parseVolume('1,234,567')).toBe(1_234_567);
    expect(parseVolume('750 bin')).toBe(750_000);
    expect(parseVolume('1.5k')).toBe(1_500);
    expect(parseVolume('2 milyar')).toBe(2_000_000_000);
    expect(parseVolume('1200')).toBe(1_200);
    for (const bad of ['', 'abc', '0', '-5M', '5 lots', '1.2.3']) expect(parseVolume(bad)).toBeNull();
  });

  it('profiles an entry point: daily volume, peak factor and weekly growth', () => {
    const now = START + 21 * DAY_MS;
    const hourly: Sample[] = [];
    for (let at = START; at < now; at += HOUR_MS) {
      const day = Math.floor((at - START) / DAY_MS);
      const hour = Math.floor((at % DAY_MS) / HOUR_MS);
      hourly.push({ at, value: (100 + 2 * day) * (hour === 14 ? 3 : 1) });
    }
    const profile = entryProfile('api', hourly, now);
    const lastWeek = hourly.filter((sample) => sample.at >= now - 7 * DAY_MS);
    const mean = lastWeek.reduce((total, sample) => total + sample.value, 0) / lastWeek.length;
    expect(profile.meanRate).toBeCloseTo(mean, 6);
    expect(profile.dailyVolume).toBeCloseTo(mean * 86_400, 0);
    expect(profile.peakFactor ?? 0).toBeGreaterThan(2.5);
    expect(profile.growthPerWeek ?? 0).toBeCloseTo(2 * (26 / 24) * 86_400 * 7, -2);
    expect(profile.growthPct ?? 0).toBeGreaterThan(0);
    expect(entryProfile('api', hourly.slice(0, 3), now).dailyVolume).toBeNull();
  });

  it('turns a volume target into a load factor and back', () => {
    const factor = factorForVolume(50_000_000, 1.5, 300);
    expect(factor).toBeCloseTo((50_000_000 / 86_400) * 1.5 / 300, 6);
    expect(volumeAtFactor(300, factor ?? 0, 1.5)).toBeCloseTo(50_000_000, 0);
    expect(factorForVolume(50_000_000, 1.5, null)).toBeNull();
    expect(weeksToVolume({ dailyVolume: 10_000_000, growthPerWeek: 1_000_000 }, 50_000_000)).toBe(40);
    expect(weeksToVolume({ dailyVolume: 10_000_000, growthPerWeek: 1_000_000 }, 5_000_000)).toBe(0);
    expect(weeksToVolume({ dailyVolume: 10_000_000, growthPerWeek: -10 }, 50_000_000)).toBeNull();
  });
});

const exported = {
  root_group: { name: '', path: '', id: 'd41d8cd98f00b204e9800998ecf8427e', groups: {}, checks: {} },
  metrics: {
    http_reqs: { count: 60_000, rate: 200 },
    iterations: { count: 60_000, rate: 200 },
    http_req_duration: { avg: 120, min: 20, med: 100, max: 900, 'p(90)': 250, 'p(95)': 400, thresholds: { 'p(95)<500': false, 'p(99)<300': true } },
    http_req_failed: { passes: 1_200, fails: 58_800, value: 0.02 },
    vus_max: { value: 100, min: 100, max: 100 },
    checks: { passes: 59_000, fails: 1_000, value: 0.983 },
    data_received: { count: 9_000_000, rate: 30_000 },
  },
};

const handled = {
  state: { isStdOutTTY: false, isStdErrTTY: false, testRunDurationMs: 300_000 },
  metrics: {
    http_reqs: { type: 'counter', contains: 'default', values: { count: 60_000, rate: 200 } },
    http_req_duration: { type: 'trend', contains: 'time', values: { avg: 120, min: 20, med: 100, max: 900, 'p(90)': 250, 'p(95)': 400 }, thresholds: { 'p(95)<300': { ok: false } } },
    http_req_failed: { type: 'rate', contains: 'default', values: { rate: 0.002, passes: 120, fails: 59_880 }, thresholds: { 'rate<0.01': { ok: true } } },
    vus_max: { type: 'gauge', contains: 'default', values: { value: 100, min: 100, max: 100 } },
    checks: { type: 'rate', contains: 'default', values: { rate: 0.99, passes: 59_400, fails: 600 } },
  },
  root_group: { name: '', path: '', id: 'd41d8cd98f00b204e9800998ecf8427e', groups: [], checks: [] },
};

const machine = {
  version: '1.0.0',
  metadata: { generatedAt: '2026-12-13T10:05:00Z', k6Version: '1.4.0' },
  config: { execution: 'local', script: 'load.js', duration: 300 },
  results: {
    metrics: [
      { name: 'http_reqs', type: 'counter', contains: 'default', values: { count: 60_000, rate: 200 } },
      { name: 'http_req_duration', type: 'trend', contains: 'time', values: { avg: 120, min: 20, med: 100, max: 900, 'p(90)': 250, 'p(95)': 400 } },
      { name: 'http_req_failed', type: 'rate', contains: 'default', values: { matches: 120, total: 60_000, rate: 0.002 } },
      { name: 'vus_max', type: 'gauge', contains: 'default', values: { value: 100, min: 100, max: 100 } },
    ],
    checks: { metrics: [], results: [{ name: 'status is 200', passes: 59_400, fails: 600 }] },
  },
};

function errorOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    return error instanceof LoadTestError ? error.message : 'other';
  }
  return 'none';
}

describe('k6 summaries', () => {
  it('reads the classic --summary-export file and derives its duration', () => {
    const summary = parseK6(exported);
    expect(summary).toMatchObject({ format: 'k6-export', requests: 60_000, requestRate: 200, durationSec: 300, failedShare: 0.02, vusMax: 100, checks: { passes: 59_000, fails: 1_000 }, received: 9_000_000 });
    expect(summary.latencyMs).toMatchObject({ med: 100, p90: 250, p95: 400, max: 900 });
    expect(summary.thresholds).toEqual([
      { metric: 'http_req_duration', expression: 'p(95)<500', ok: true },
      { metric: 'http_req_duration', expression: 'p(99)<300', ok: false },
    ]);
  });

  it('reads the data object of handleSummary()', () => {
    const summary = parseK6(handled);
    expect(summary).toMatchObject({ format: 'k6-data', durationSec: 300, requestRate: 200, failedShare: 0.002, vusMax: 100, checks: { passes: 59_400, fails: 600 } });
    expect(summary.thresholds).toEqual([
      { metric: 'http_req_duration', expression: 'p(95)<300', ok: false },
      { metric: 'http_req_failed', expression: 'rate<0.01', ok: true },
    ]);
  });

  it('reads the machine-readable summary', () => {
    const summary = parseK6(machine);
    expect(summary).toMatchObject({ format: 'k6-summary', k6Version: '1.4.0', script: 'load.js', durationSec: 300, endedAt: Date.parse('2026-12-13T10:05:00Z'), requests: 60_000, requestRate: 200, failedShare: 0.002, vusMax: 100, checks: { passes: 59_400, fails: 600 }, thresholds: [] });
  });

  it('refuses what is not a summary', () => {
    expect(errorOf(() => parseK6('nope'))).toBe('loadtest.error.json');
    expect(errorOf(() => parseK6([1, 2]))).toBe('loadtest.error.json');
    expect(errorOf(() => parseK6({ hello: 'world' }))).toBe('loadtest.error.format');
    expect(errorOf(() => parseK6({ metrics: { vus: { value: 3, min: 1, max: 3 } } }))).toBe('loadtest.error.empty');
  });

  it('places the test window from what is known', () => {
    const received = Date.parse('2026-12-13T12:00:00Z');
    expect(loadWindow({ durationSec: 300, endedAt: null }, {}, received)).toEqual({ startedAt: received - 300_000, endedAt: received });
    expect(loadWindow({ durationSec: 300, endedAt: received - MIN }, {}, received)).toEqual({ startedAt: received - MIN - 300_000, endedAt: received - MIN });
    expect(loadWindow({ durationSec: 300, endedAt: null }, { startedAt: received - 3_600_000 }, received)).toEqual({ startedAt: received - 3_600_000, endedAt: received - 3_300_000 });
    expect(loadWindow({ durationSec: null, endedAt: null }, { startedAt: 1_000, endedAt: 5_000 }, received)).toEqual({ startedAt: 1_000, endedAt: 5_000 });
    expect(errorOf(() => loadWindow({ durationSec: null, endedAt: null }, {}, received))).toBe('loadtest.error.window');
  });
});

function ramp(kind: 'api' | 'worker', options: { top: number; instances: number; errors?: number; latencyRise?: boolean; backlog?: number }): ServerWindow {
  const at = (index: number) => START + index * 30_000;
  const steps = Array.from({ length: 20 }, (_, index) => index);
  const rate = steps.map((index) => ({ at: at(index), value: Math.min(options.top, (options.top / 12) * (index + 1)) }));
  return {
    kind,
    rate,
    instances: steps.map((index) => ({ at: at(index), value: options.instances })),
    latency: steps.map((index) => ({ at: at(index), value: options.latencyRise && index > 13 ? 400 : 80 })),
    errors: steps.map((index) => ({ at: at(index), value: index > 15 ? (options.errors ?? 0) : 0 })),
    backlog: kind === 'worker' ? steps.map((index) => ({ at: at(index), value: index * (options.backlog ?? 0) })) : [],
  };
}

describe('load analysis', () => {
  const summary: LoadSummary = parseK6(handled);
  const clean: LoadSummary = { ...summary, thresholds: [], failedShare: 0 };

  it('measures capacity per instance when the service saturated', () => {
    const analysis = analyseLoad(clean, ramp('api', { top: 600, instances: 3, errors: 5 }), { latencyMs: 2_000, errorPct: 1 }, null);
    expect(analysis.signals).toEqual(['server-errors']);
    expect(analysis).toMatchObject({ saturated: true, rateSource: 'server', instances: 3, instancesSource: 'measured', capacityKind: 'measured', serverErrorPeak: 5 });
    expect(analysis.perInstanceRate).toBeCloseTo(200, 6);
  });

  it('calls it a lower bound when the service kept up', () => {
    const analysis = analyseLoad(clean, ramp('api', { top: 600, instances: 3 }), { latencyMs: 2_000, errorPct: 1 }, null);
    expect(analysis).toMatchObject({ saturated: false, signals: [], capacityKind: 'lower-bound' });
  });

  it('sees climbing latency, a growing backlog and crossed thresholds', () => {
    expect(analyseLoad(clean, ramp('api', { top: 600, instances: 2, latencyRise: true }), { latencyMs: null, errorPct: 1 }, null).signals).toEqual(['latency']);
    expect(analyseLoad(clean, ramp('worker', { top: 300, instances: 2, backlog: 500 }), { latencyMs: null, errorPct: 1 }, null).signals).toEqual(['backlog']);
    expect(analyseLoad(summary, null, { latencyMs: 300, errorPct: 1 }, 4).signals).toEqual(['thresholds', 'latency']);
  });

  it('falls back to the client rate and a given instance count without server data', () => {
    const analysis = analyseLoad(clean, null, { latencyMs: null, errorPct: 1 }, 4);
    expect(analysis).toMatchObject({ rateSource: 'client', peakRate: 200, instances: 4, instancesSource: 'given', perInstanceRate: 50, capacityKind: 'lower-bound' });
    expect(analyseLoad(clean, null, { latencyMs: null, errorPct: 1 }, null)).toMatchObject({ perInstanceRate: null, capacityKind: null });
  });

  it('smooths the peak and rounds rates for people', () => {
    expect(sustainedPeak([{ at: 1, value: 10 }, { at: 2, value: 1_000 }, { at: 3, value: 10 }, { at: 4, value: 400 }, { at: 5, value: 400 }, { at: 6, value: 400 }])?.value).toBe(470);
    expect(sustainedPeak([{ at: 1, value: 50 }])).toEqual({ value: 50, at: 1 });
    expect(sustainedPeak([])).toBeNull();
    expect(roundRate(1234.56)).toBe(1235);
    expect(roundRate(12.345)).toBe(12.3);
    expect(roundRate(1.2345)).toBe(1.23);
  });
});

const condition = (input: Partial<Condition>): Condition => ({ resourceId: 'w', key: 'worker.backlog', op: 'lte', value: 1_000, ...input });

describe('chaos experiments', () => {
  const valid = { name: 'Lose a worker', targetId: 'w', hypothesis: '', fault: { type: 'scale', instances: 1 }, durationMin: 5, expectations: [], guardrails: [] };

  it('validates the experiment and keys its errors', () => {
    const ok = chaosInputSchema.safeParse(valid);
    expect(ok.success && ok.data).toMatchObject({ recoveryMin: 15, quietAlerts: true });
    const issue = (input: unknown) => {
      const parsed = chaosInputSchema.safeParse(input);
      return parsed.success ? null : parsed.error.issues[0]?.message;
    };
    expect(issue({ ...valid, fault: { type: 'manual', steps: '  ' } })).toBe('chaos.error.steps');
    expect(issue({ ...valid, durationMin: 61 })).toBe('chaos.error.duration');
    expect(issue({ ...valid, name: '' })).toBe('chaos.error.name');
    expect(issue({ ...valid, expectations: [condition({ key: 'bad key' })] })).toBe('chaos.error.condition');
    expect(issue({ ...valid, fault: { type: 'scale', instances: -1 } })).not.toBeNull();
  });

  it('trips a guardrail only on a reading that breaks it', () => {
    const guards = [condition({ value: 50_000 }), condition({ key: 'worker.ack_rate', op: 'gte', value: 10 })];
    expect(breachedGuardrail(guards, new Map([[seriesKey('w', 'worker.backlog'), 10]]))).toBeNull();
    expect(breachedGuardrail(guards, new Map([[seriesKey('w', 'worker.ack_rate'), 4]]))).toMatchObject({ value: 4, condition: { key: 'worker.ack_rate' } });
    expect(breachedGuardrail(guards, new Map())).toBeNull();
  });

  const phases: Phases = { baselineFrom: START, faultAt: START + 15 * MIN, endedAt: START + 20 * MIN, until: START + 35 * MIN };
  const points = (shape: (at: number) => number) => Array.from({ length: 70 }, (_, index) => START + index * 30_000).map((at) => ({ at, value: shape(at) }));

  it('sees what moved during the fault and when it came back', () => {
    const backlog = points((at) => (at < phases.faultAt ? 100 + ((at / 30_000) % 3) : at < phases.endedAt ? 400 : at < phases.endedAt + 2 * MIN ? 300 : 101));
    const seen = observe({ resourceId: 'w', name: 'worker', key: 'worker.backlog' }, backlog, phases);
    expect(seen.affected).toBe(true);
    expect(seen.baseline ?? 0).toBeCloseTo(101, 0);
    expect(seen.change ?? 0).toBeCloseTo(2.96, 1);
    expect(seen.recoveredAt).toBe(phases.endedAt + 2 * MIN);
    expect(seen.recoverySec).toBe(120);
    const steady = observe({ resourceId: 'w', name: 'worker', key: 'worker.ack_rate' }, points(() => 50), phases);
    expect(steady).toMatchObject({ affected: false, recoveredAt: phases.endedAt });
  });

  it('needs two readings back inside the band, or one at the very end', () => {
    const lastOnly = points((at) => (at < phases.faultAt ? 100 : at < phases.until - 30_000 ? 500 : 100));
    expect(observe({ resourceId: 'w', name: 'worker', key: 'worker.backlog' }, lastOnly, phases).recoveredAt).toBeNull();
    expect(observe({ resourceId: 'w', name: 'worker', key: 'worker.backlog' }, lastOnly, phases, true).recoveredAt).toBe(phases.until - 30_000);
    const empty = observe({ resourceId: 'w', name: 'worker', key: 'worker.backlog' }, [], phases);
    expect(empty).toMatchObject({ baseline: null, affected: false, recoveredAt: null });
    expect(recoveryOf([empty], phases.endedAt)).toEqual({ recoveredAt: null, complete: false });
  });

  it('judges expectations by their worst reading', () => {
    const during = [{ at: 1, value: 200 }, { at: 2, value: 900 }];
    expect(judgeExpectation(condition({}), during)).toMatchObject({ held: true, worst: 900 });
    expect(judgeExpectation(condition({ value: 500 }), during)).toMatchObject({ held: false, worst: 900 });
    expect(judgeExpectation(condition({ op: 'gte', value: 100 }), during)).toMatchObject({ held: true, worst: 200 });
    expect(judgeExpectation(condition({}), [])).toMatchObject({ held: null, worst: null });
  });

  it('reaches a verdict', () => {
    const held = { condition: condition({}), held: true, worst: 1 };
    expect(verdictOf({ endReason: 'elapsed', expectations: [held], recovered: true, recoveryTracked: true })).toEqual({ verdict: 'passed', reasons: [] });
    expect(verdictOf({ endReason: 'guardrail', expectations: [held], recovered: true, recoveryTracked: true })).toEqual({ verdict: 'aborted', reasons: ['chaos.reason.guardrail'] });
    expect(verdictOf({ endReason: 'inject-failed', expectations: [], recovered: false, recoveryTracked: false })).toEqual({ verdict: 'aborted', reasons: ['chaos.reason.inject-failed'] });
    expect(verdictOf({ endReason: 'elapsed', expectations: [{ ...held, held: false }], recovered: false, recoveryTracked: true })).toEqual({ verdict: 'failed', reasons: ['chaos.reason.expectation', 'chaos.reason.recovery'] });
    expect(verdictOf({ endReason: 'elapsed', expectations: [{ ...held, held: null }], recovered: true, recoveryTracked: true })).toEqual({ verdict: 'inconclusive', reasons: ['chaos.reason.noData'] });
    expect(verdictOf({ endReason: 'elapsed', expectations: [], recovered: false, recoveryTracked: false }).verdict).toBe('inconclusive');
  });

  it('backs off between rollback attempts and stops once restored', () => {
    const base: Rollback = { needed: true, previous: 3, field: null, attempts: 0, doneAt: null, error: null, lastAttemptAt: null };
    expect(retryDue(base, START)).toBe(true);
    expect(retryDue({ ...base, attempts: 1, lastAttemptAt: START }, START + 14_000)).toBe(false);
    expect(retryDue({ ...base, attempts: 1, lastAttemptAt: START }, START + 15_000)).toBe(true);
    expect(retryDue({ ...base, attempts: 3, lastAttemptAt: START }, START + 59_000)).toBe(false);
    expect(retryDue({ ...base, attempts: 3, lastAttemptAt: START }, START + 60_000)).toBe(true);
    expect(retryDue({ ...base, attempts: 30, lastAttemptAt: START }, START + 600_000)).toBe(true);
    expect(retryDue({ ...base, doneAt: START }, START + DAY_MS)).toBe(false);
    expect(retryDue({ ...base, needed: false }, START)).toBe(false);
  });

  it('watches the target first and holds alerts through the recovery window', () => {
    const watch = watchList('w', [{ id: 'a', name: 'api', kind: 'api' }, { id: 'w', name: 'worker', kind: 'worker' }], [condition({ resourceId: 'a', key: 'api.error_pct' })], new Map([['a', 'api']]));
    expect(watch[0].resourceId).toBe('w');
    expect(watch.filter((item) => item.key === 'api.error_pct')).toHaveLength(1);
    const many = Array.from({ length: 40 }, (_, index) => ({ id: `r${index}`, name: `r${index}`, kind: 'api' as const }));
    expect(watchList('r0', many, [], new Map())).toHaveLength(60);
    expect(holdUntil({ status: 'running', endsAt: START, endedAt: null }, 15)).toBe(START + 15 * MIN);
    expect(holdUntil({ status: 'recovering', endsAt: START, endedAt: START - MIN }, 15)).toBe(START + 14 * MIN);
  });
});

function node(input: Partial<SystemNode> & Pick<SystemNode, 'id' | 'kind'>): SystemNode {
  return {
    name: input.id,
    role: input.kind === 'nats' ? 'hub' : input.kind === 'redis' ? 'store' : 'service',
    status: 'UP',
    enabled: true,
    platform: null,
    throughput: { rate: null, capacityNow: null, capacityMax: null, sourceKey: 'test' },
    latencyMs: null,
    errorShare: null,
    dimensions: [],
    channels: [],
    redundancy: { level: 'unknown', noteKey: 'test' },
    ...input,
  };
}

function edge(input: Pick<SystemEdge, 'id' | 'from' | 'to' | 'kind'> & Partial<SystemEdge>): SystemEdge {
  return { channel: null, label: input.id, rate: null, backlog: null, backlogGrowth: null, drainEtaSec: null, processed: null, capacityNow: null, capacityMax: null, rateSource: null, isDlq: false, ...input };
}

describe('dependencies', () => {
  const model: SystemModel = {
    at: 0,
    targetUtilization: 0.7,
    nodes: [
      node({ id: 'api', kind: 'api', redundancy: { level: 'full', noteKey: 'x' } }),
      node({ id: 'bus', kind: 'nats', channels: [{ name: 'ORDERS', inRate: 10, bytesRate: 100, bytes: 10, limitBytes: null, maxAgeSec: 60, isDlq: false }], redundancy: { level: 'none', noteKey: 'system.redundancy.singleServer' } }),
      node({ id: 'worker', kind: 'worker', redundancy: { level: 'full', noteKey: 'x' } }),
      node({ id: 'cache', kind: 'redis', redundancy: { level: 'none', noteKey: 'system.redundancy.noReplica' } }),
    ],
    edges: [
      edge({ id: 'p1', from: 'api', to: 'bus', kind: 'produces', channel: 'ORDERS', rate: 10 }),
      edge({ id: 'c1', from: 'worker', to: 'bus', kind: 'consumes', channel: 'ORDERS', rate: 10 }),
      edge({ id: 'u1', from: 'api', to: 'cache', kind: 'uses' }),
    ],
  };

  it('lists what breaks, with declared behaviour and chaos proof, riskiest first', () => {
    const rows = dependencyRows(model, new Map([['u1', readResilience({ behaviour: 'degrades', note: 'serves stale data' })]]), new Map([['cache', { id: 'run1', at: 1, verdict: 'passed' as const }]]));
    const cache = rows.find((row) => row.nodeId === 'cache');
    const bus = rows.find((row) => row.nodeId === 'bus');
    expect(cache?.impacted.find((item) => item.nodeId === 'api')).toMatchObject({ relationId: 'u1', behaviour: 'degrades', note: 'serves stale data' });
    expect(cache).toMatchObject({ direct: 1, declared: 1, hard: 0, lastRun: { verdict: 'passed' } });
    expect(bus?.hard ?? 0).toBeGreaterThan(0);
    expect(bus?.impacted.every((item) => item.depth > 1 || item.behaviour === 'unknown')).toBe(true);
    expect(rows[0].risk).toBeGreaterThanOrEqual(rows[rows.length - 1].risk);
    expect(rows.indexOf(bus as (typeof rows)[number])).toBeLessThan(rows.indexOf(cache as (typeof rows)[number]));
    const coverage = coverageOf(rows);
    expect(coverage).toMatchObject({ declared: 1, verified: 1 });
    expect(coverage.relations).toBeGreaterThanOrEqual(2);
  });

  it('reads stored behaviour defensively', () => {
    expect(readResilience(null)).toEqual({ behaviour: 'unknown', note: '' });
    expect(readResilience({ behaviour: 'explodes' })).toEqual({ behaviour: 'unknown', note: '' });
    expect(readResilience({ behaviour: 'queues', note: '  catches up  ' })).toEqual({ behaviour: 'queues', note: 'catches up' });
  });
});
