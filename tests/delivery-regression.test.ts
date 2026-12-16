import { describe, expect, it } from 'vitest';
import { DEFAULT_WATCH, checkStatus, compareWindow, confirmResults, effectiveRules, loadChangePct, loadKeys, maxWatchMs, watchConfig, watchedKeys } from '@/core/delivery/regression';

const flat = (value: number, length = 30) => Array.from({ length }, () => value);
const noisy = (center: number, spread: number, length = 30) => Array.from({ length }, (_, index) => center + (index % 2 ? spread : -spread));

describe('deploy regression judgement', () => {
  const watched = watchedKeys(['api.latency_mean', 'api.latency_p95', 'api.error_pct', 'platform.memory', 'api.request_rate']);

  it('reproduces a warm-up with doubled traffic as inconclusive instead of a regression', () => {
    const before = { 'api.latency_mean': noisy(135, 15), 'api.latency_p95': noisy(886, 80), 'api.error_pct': flat(0), 'platform.memory': flat(11), 'api.request_rate': flat(0.42) };
    const after = { 'api.latency_mean': noisy(239, 20), 'api.latency_p95': noisy(1268, 60), 'api.error_pct': flat(0), 'platform.memory': flat(3), 'api.request_rate': flat(0.89) };
    const load = loadChangePct(before, after, loadKeys(Object.keys(before)));
    expect(load).toBeCloseTo(111.905, 2);
    const results = compareWindow(watched, before, after, { loadChangePct: load, loadTolerancePct: 50 });
    const byKey = Object.fromEntries(results.map((result) => [result.key, result]));
    expect(byKey['api.latency_mean']).toMatchObject({ regressed: false, note: 'load' });
    expect(byKey['api.latency_p95']).toMatchObject({ regressed: false, note: 'load' });
    expect(checkStatus(results)).toBe('inconclusive');
  });

  it('still flags a slower service when traffic stayed the same', () => {
    const before = { 'api.latency_mean': noisy(135, 15), 'api.request_rate': flat(5) };
    const after = { 'api.latency_mean': noisy(260, 15), 'api.request_rate': flat(5.4) };
    const results = compareWindow(watched, before, after, { loadChangePct: loadChangePct(before, after, ['api.request_rate']) });
    expect(results.find((result) => result.key === 'api.latency_mean')).toMatchObject({ regressed: true, note: null });
    expect(checkStatus(results)).toBe('regressed');
  });

  it('keeps error-rate regressions even when traffic changed', () => {
    const results = compareWindow(watched, { 'api.error_pct': noisy(0.2, 0.05) }, { 'api.error_pct': noisy(3, 0.2) }, { loadChangePct: 300 });
    expect(results[0]).toMatchObject({ key: 'api.error_pct', regressed: true });
  });

  it('ignores a change that stays inside the normal spread before the deploy', () => {
    const results = compareWindow(watched, { 'api.latency_p95': noisy(200, 120) }, { 'api.latency_p95': flat(300) });
    expect(results[0]).toMatchObject({ regressed: false, note: 'noise' });
  });

  it('calls a spike that settles back within the window a warm-up', () => {
    const after = [...flat(900, 15), ...flat(205, 15)];
    const results = compareWindow(watched, { 'api.latency_p95': noisy(200, 5) }, { 'api.latency_p95': after });
    expect(results[0]).toMatchObject({ regressed: false, note: 'warmup' });
  });

  it('confirms only what is still worse in the later window', () => {
    const first = compareWindow(watched, { 'api.latency_p95': noisy(200, 5), 'api.error_pct': noisy(0.2, 0.05) }, { 'api.latency_p95': flat(400), 'api.error_pct': noisy(3, 0.2) });
    expect(checkStatus(first)).toBe('regressed');
    const second = compareWindow(watched, { 'api.latency_p95': noisy(200, 5), 'api.error_pct': noisy(0.2, 0.05) }, { 'api.latency_p95': flat(205), 'api.error_pct': noisy(3, 0.2) });
    const confirmed = confirmResults(first, second);
    expect(confirmed.find((result) => result.key === 'api.error_pct')).toMatchObject({ regressed: true, confirm: 3 });
    expect(confirmed.find((result) => result.key === 'api.latency_p95')).toMatchObject({ regressed: false, note: 'recovered', confirm: 205 });
    expect(checkStatus(confirmed)).toBe('regressed');
    expect(checkStatus(confirmResults(first, []))).toBe('recovered');
  });
});

describe('watch settings', () => {
  it('fills defaults, keeps valid fields and drops unknown metrics', () => {
    expect(watchConfig(null)).toEqual(DEFAULT_WATCH);
    expect(watchConfig({ settleMin: 5, windowMin: 3, rules: { 'api.latency_p95': { enabled: false, relativePct: 25, absolute: 20 }, 'made.up': { enabled: true, relativePct: 5, absolute: 1 } } })).toEqual({
      ...DEFAULT_WATCH,
      settleMin: 5,
      rules: { 'api.latency_p95': { enabled: false, relativePct: 25, absolute: 20 } },
    });
    expect(maxWatchMs(DEFAULT_WATCH)).toBe(70 * 60_000);
  });

  it('applies per-metric overrides and switches metrics off', () => {
    const rules = effectiveRules({ ...DEFAULT_WATCH, rules: { 'api.latency_p95': { enabled: false, relativePct: 25, absolute: 20 }, 'api.error_pct': { enabled: true, relativePct: 100, absolute: 1 } } });
    expect(rules.some((rule) => rule.id === 'api.latency_p95')).toBe(false);
    expect(rules.find((rule) => rule.id === 'api.error_pct')).toMatchObject({ relative: 1, absolute: 1 });
  });
});
