import { describe, expect, it } from 'vitest';
import type { MonitoringSeriesList } from '@/core/apis/cloud-run';
import { classRates, trafficFromCloudRun } from '@/core/apis/cloud-run';
import type { ApiDerived, HttpTraffic } from '@/core/apis/derive';
import { apiHealthFrom, deriveApi } from '@/core/apis/derive';
import type { Distribution } from '@/core/metrics/distribution';
import { bucketBounds, parseDistribution, percentile } from '@/core/metrics/distribution';
import { flattenApi } from '@/core/metrics/flatten';
import { apiConfigSchema, canSwitchKind, KIND_ROLE, relationKindsBetween } from '@/core/resources/kinds';
import { evaluateRules } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import { EMPTY_PLATFORM } from '@/core/workers/derive';

const T0 = Date.UTC(2026, 11, 2, 16, 0, 0);

function exponential(counts: number[], mean: number | null = null): Distribution {
  return { count: counts.reduce((sum, value) => sum + value, 0), mean, bucketOptions: { exponentialBuckets: { numFiniteBuckets: 10, growthFactor: 2, scale: 1 } }, bucketCounts: counts };
}

describe('distributions', () => {
  it('lay out exponential, linear and explicit buckets with an open last bucket', () => {
    const exp = { exponentialBuckets: { numFiniteBuckets: 3, growthFactor: 2, scale: 10 } };
    expect(bucketBounds(exp, 0)).toEqual([0, 10]);
    expect(bucketBounds(exp, 1)).toEqual([10, 20]);
    expect(bucketBounds(exp, 3)).toEqual([40, 80]);
    expect(bucketBounds(exp, 4)).toEqual([80, null]);
    expect(bucketBounds({ linearBuckets: { numFiniteBuckets: 2, width: 5, offset: 0 } }, 2)).toEqual([5, 10]);
    expect(bucketBounds({ explicitBuckets: { bounds: [1, 5, 25] } }, 2)).toEqual([5, 25]);
    expect(bucketBounds({ explicitBuckets: { bounds: [1, 5, 25] } }, 3)).toEqual([25, null]);
  });

  it('interpolate percentiles inside the bucket they fall in', () => {
    const dist = exponential([0, 50, 0, 50]);
    expect(percentile(dist, 0.5)).toBeCloseTo(2, 5);
    expect(percentile(dist, 0.75)).toBeCloseTo(6, 5);
    expect(percentile(dist, 1)).toBeCloseTo(8, 5);
    expect(percentile(exponential([]), 0.5)).toBeNull();
    expect(percentile(null, 0.5)).toBeNull();
  });

  it('read the Monitoring API shape, where int64 fields are strings', () => {
    const parsed = parseDistribution({
      count: '4',
      mean: 12.5,
      bucketOptions: { exponentialBuckets: { numFiniteBuckets: 66, growthFactor: 1.4, scale: 1 } },
      bucketCounts: ['0', '1', '3'],
    });
    expect(parsed).toMatchObject({ count: 4, mean: 12.5, bucketCounts: [0, 1, 3] });
    expect(parseDistribution({ count: '3' })).toBeNull();
    expect(parseDistribution({ count: '0', mean: 0, bucketOptions: { linearBuckets: { numFiniteBuckets: 1, width: 1, offset: 0 } } })?.mean).toBeNull();
  });
});

function series(points: { at: number; value: Record<string, unknown> }[], labels: Record<string, string> = {}) {
  return { metric: { labels }, points: points.map((point) => ({ interval: { endTime: new Date(point.at).toISOString() }, value: point.value })) };
}

describe('Cloud Run traffic', () => {
  const counts: MonitoringSeriesList = {
    timeSeries: [
      series([{ at: T0, value: { doubleValue: 0.8 } }, { at: T0 - 60_000, value: { doubleValue: 0.5 } }], { response_code_class: '2xx' }),
      series([{ at: T0, value: { doubleValue: 0.1 } }], { response_code_class: '4xx' }),
      series([{ at: T0, value: { doubleValue: 0.1 } }], { response_code_class: '5xx' }),
    ],
  };
  const distribution = (counts: string[], mean: number) => ({ distributionValue: { count: String(counts.reduce((sum, value) => sum + Number(value), 0)), mean, bucketOptions: { exponentialBuckets: { numFiniteBuckets: 10, growthFactor: 2, scale: 1 } }, bucketCounts: counts } });

  it('sum each status class from its newest point', () => {
    const { rates, at } = classRates(counts);
    expect(rates).toEqual({ '2xx': 0.8, '3xx': 0, '4xx': 0.1, '5xx': 0.1 });
    expect(at).toBe(T0);
  });

  it('read a minute of traffic: rate per class, latency percentiles, concurrency per instance', () => {
    const traffic = trafficFromCloudRun({
      at: T0 + 5_000,
      counts,
      latencies: { timeSeries: [series([{ at: T0, value: distribution(['0', '0', '0', '0', '90', '10'], 14) }, { at: T0 - 60_000, value: distribution(['5'], 1) }])] },
      concurrency: { timeSeries: [series([{ at: T0, value: distribution(['0', '0', '4'], 3) }])] },
    });
    expect(traffic.requestRate).toBeCloseTo(1, 5);
    expect(traffic.at).toBe(T0);
    expect(traffic.latency.mean).toBe(14);
    expect(traffic.latency.p50).toBeCloseTo(8 + 8 * (50 / 90), 5);
    expect(traffic.latency.p99).toBeGreaterThan(16);
    expect(traffic.concurrency.peak).toBeCloseTo(4, 5);
  });

  it('read a quiet minute as no requests and unknown latency', () => {
    const traffic = trafficFromCloudRun({ at: T0, counts: {}, latencies: {}, concurrency: {} });
    expect(traffic.requestRate).toBe(0);
    expect(traffic.latency.p95).toBeNull();
    expect(traffic.at).toBe(T0);
  });
});

function traffic(overrides: Partial<HttpTraffic> = {}): HttpTraffic {
  return {
    source: 'cloud_run',
    at: T0,
    requestRate: 1,
    byClass: { '2xx': 0.915, '3xx': 0, '4xx': 0.08, '5xx': 0.005 },
    latency: { p50: 12, p95: 900, p99: 1400, mean: 200 },
    concurrency: { p95: 4, peak: 5 },
    ...overrides,
  };
}

function api(overrides: Partial<ApiDerived> = {}, platform: Partial<ApiDerived['platformInfo']> = {}): ApiDerived {
  const config = apiConfigSchema.parse({ platform: 'cloud_run_service', latencyMs: 1000, errorPct: 1 });
  return {
    ...deriveApi({
      at: T0,
      config,
      platform: { ...EMPTY_PLATFORM, reachable: true, instances: 1, maxInstances: 3, concurrencyLimit: 80, ...platform },
      relations: [],
      nats: {},
      targetUtilization: 0.7,
      traffic: traffic(),
      trafficError: null,
      health: null,
    }),
    ...overrides,
  };
}

describe('API derive', () => {
  it('works out error shares, concurrency use and requests in flight', () => {
    const derived = api();
    expect(derived.errorShare).toBeCloseTo(0.005, 5);
    expect(derived.clientErrorShare).toBeCloseTo(0.08, 5);
    expect(derived.capacity).toMatchObject({ limit: 80, used: 4, peak: 5 });
    expect(derived.capacity.utilization).toBeCloseTo(0.05, 5);
    expect(derived.capacity.inFlight).toBeCloseTo(0.2, 5);
    expect(derived.instances).toBe(1);
    expect(derived.instancesSource).toBe('platform');
  });

  it('leaves traffic figures unknown when the platform counts no requests', () => {
    const derived = api({ traffic: null, errorShare: null, clientErrorShare: null });
    const frame = flattenApi(derived);
    expect(frame['api.request_rate']).toBeUndefined();
    expect(frame['api.error_pct']).toBeUndefined();
    expect(frame['api.instances']).toBe(1);
  });

  it('flattens traffic, latency, capacity and the health check', () => {
    const health = apiHealthFrom(apiConfigSchema.parse({ health: { target: 'https://api.example.com/health' } }).health, {
      at: T0,
      ok: true,
      latencyMs: 42,
      statusCode: 200,
      error: null,
      certificate: { subject: 'api.example.com', issuer: 'CA', validTo: T0 + 30 * 86_400_000 },
    });
    const frame = flattenApi(api({ health }));
    expect(frame).toMatchObject({ 'api.request_rate': 1, 'api.rate.5xx': 0.005, 'api.error_pct': 0.5, 'api.latency_p95': 900, 'api.concurrency_pct': 5, 'health.up': 1, 'health.latency_ms': 42, 'health.cert_days_left': 30 });
  });

  it('is a service: it reads and writes NATS, calls endpoints and may switch with a worker', () => {
    expect(KIND_ROLE.api).toBe('service');
    expect(relationKindsBetween('api', 'nats')).toEqual(['consumes', 'produces', 'depends']);
    expect(relationKindsBetween('worker', 'api')).toEqual(['calls', 'depends']);
    expect(canSwitchKind('worker', 'api')).toBe(true);
    expect(canSwitchKind('api', 'endpoint')).toBe(false);
  });

  it('accepts only an HTTP address for its health check, or none', () => {
    expect(apiConfigSchema.parse({}).health.target).toBe('');
    expect(apiConfigSchema.safeParse({ health: { target: 'tcp://db:5432' } }).success).toBe(false);
    expect(apiConfigSchema.safeParse({ health: { target: 'https://api.example.com/health' } }).success).toBe(true);
    expect(apiConfigSchema.safeParse({ platform: 'cloud_run_worker_pool' }).success).toBe(false);
  });
});

function history(values: Record<string, number>[], stepMs = 30_000): HistoryFrame[] {
  return values.map((frame, index) => ({ at: T0 - (values.length - 1 - index) * stepMs, values: frame }));
}

function run(derived: ApiDerived, frames: HistoryFrame[], active: string[] = []) {
  return evaluateRules(
    {
      now: T0,
      resource: { id: 'api-1', name: 'orders-api', kind: 'api', config: apiConfigSchema.parse({ platform: 'cloud_run_service' }) },
      derived,
      error: null,
      history: frames,
      active: new Set(active),
    },
    {},
  );
}

const hitOf = (hits: ReturnType<typeof run>, key: string) => hits.find((hit) => hit.ruleKey === key);

describe('API rules', () => {
  it('stay quiet on a healthy API', () => {
    const frames = history(Array.from({ length: 12 }, () => flattenApi(api())));
    expect(run(api(), frames).map((hit) => hit.ruleKey)).toEqual([]);
  });

  it('raise the 5xx rate over enough requests, critical far above the target', () => {
    const failing = (share: number) => flattenApi({ ...api(), traffic: traffic({ byClass: { '2xx': 1 - share, '3xx': 0, '4xx': 0, '5xx': share } }), errorShare: share });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => failing(0.03)))), 'api.errors.high')).toMatchObject({ severity: 'WARN', params: { pct: 3, threshold: 1 } });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => failing(0.2)))), 'api.errors.high')?.severity).toBe('CRIT');
    const few = history(Array.from({ length: 10 }, () => ({ ...failing(0.5), 'api.request_rate': 0.01, 'api.rate.5xx': 0.005 })));
    expect(hitOf(run(api(), few), 'api.errors.high')).toBeUndefined();
    const thin = history(Array.from({ length: 10 }, () => ({ ...failing(0.5), 'api.request_rate': 0.2, 'api.rate.5xx': 0.1 })));
    expect(hitOf(run(api(), thin), 'api.errors.high')?.severity).toBe('WARN');
    const twoFailures = history(Array.from({ length: 10 }, () => ({ ...failing(0.05), 'api.request_rate': 0.1, 'api.rate.5xx': 0.005 })));
    expect(hitOf(run(api(), twoFailures), 'api.errors.high')).toBeUndefined();
  });

  it('raise a large 4xx share as a warning', () => {
    const rejected = { ...flattenApi(api()), 'api.rate.4xx': 0.4 };
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => rejected))), 'api.client_errors.high')).toMatchObject({ severity: 'WARN', params: { pct: 40 } });
    const night = { ...rejected, 'api.request_rate': 0.1, 'api.rate.4xx': 0.04 };
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => night))), 'api.client_errors.high')).toBeUndefined();
  });

  it('raise p95 above the target held for the window', () => {
    const slow = (p95: number) => ({ ...flattenApi(api()), 'api.latency_p95': p95 });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => slow(1500)))), 'api.latency.high')).toMatchObject({ severity: 'WARN', params: { threshold: 1000 } });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => slow(2500)))), 'api.latency.high')?.severity).toBe('CRIT');
    const quiet = (p95: number) => ({ ...slow(p95), 'api.request_rate': 0.1 });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => quiet(3300)))), 'api.latency.high')).toBeUndefined();
    const modest = (p95: number) => ({ ...slow(p95), 'api.request_rate': 0.5 });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => modest(2500)))), 'api.latency.high')?.severity).toBe('WARN');
    const once = history([...Array.from({ length: 9 }, () => slow(1500)), slow(800)]);
    expect(hitOf(run(api(), once), 'api.latency.high')).toBeUndefined();
  });

  it('keep an open finding until the share or latency falls clearly below the threshold, and say what the window counted', () => {
    const rejected = (share: number) => ({ ...flattenApi(api()), 'api.rate.4xx': share });
    const near = history(Array.from({ length: 10 }, () => rejected(0.22)));
    expect(hitOf(run(api(), near), 'api.client_errors.high')).toBeUndefined();
    expect(hitOf(run(api(), near, ['api.client_errors.high|traffic']), 'api.client_errors.high')).toMatchObject({ params: { pct: 22, threshold: 25 } });
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => rejected(0.15))), ['api.client_errors.high|traffic']), 'api.client_errors.high')).toBeUndefined();
    const evidence = hitOf(run(api(), history(Array.from({ length: 10 }, () => rejected(0.4)))), 'api.client_errors.high')?.evidence as { window: { minutes: number; requests: number; matching: number } };
    expect(evidence.window.minutes).toBe(5);
    expect(evidence.window.matching / evidence.window.requests).toBeCloseTo(0.4, 2);

    const slow = (p95: number) => ({ ...flattenApi(api()), 'api.latency_p95': p95 });
    const easing = history(Array.from({ length: 10 }, () => slow(900)));
    expect(hitOf(run(api(), easing), 'api.latency.high')).toBeUndefined();
    expect(hitOf(run(api(), easing, ['api.latency.high|latency']), 'api.latency.high')?.severity).toBe('WARN');
    expect(hitOf(run(api(), history(Array.from({ length: 10 }, () => slow(700))), ['api.latency.high|latency']), 'api.latency.high')).toBeUndefined();

    const failing = (share: number) => flattenApi({ ...api(), traffic: traffic({ byClass: { '2xx': 1 - share, '3xx': 0, '4xx': 0, '5xx': share } }), errorShare: share });
    const settling = history(Array.from({ length: 10 }, () => failing(0.009)));
    expect(hitOf(run(api(), settling), 'api.errors.high')).toBeUndefined();
    expect(hitOf(run(api(), settling, ['api.errors.high|traffic']), 'api.errors.high')?.severity).toBe('WARN');
  });

  it('notice when requests stop after a period with traffic', () => {
    const busy = Array.from({ length: 40 }, () => ({ 'api.request_rate': 0.5 }));
    const quiet = Array.from({ length: 20 }, () => ({ 'api.request_rate': 0 }));
    const silent = api({ traffic: traffic({ requestRate: 0, byClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 } }) });
    expect(hitOf(run(silent, history([...busy, ...quiet])), 'api.traffic.stopped')).toMatchObject({ severity: 'WARN', params: { before: 30 } });
    const neverBusy = Array.from({ length: 60 }, () => ({ 'api.request_rate': 0 }));
    expect(hitOf(run(silent, history(neverBusy)), 'api.traffic.stopped')).toBeUndefined();
  });

  it('raise concurrency near the limit, critical at the instance maximum', () => {
    const full = history(Array.from({ length: 6 }, () => ({ 'api.concurrency_pct': 90 })));
    expect(hitOf(run(api(), full), 'api.concurrency.high')?.severity).toBe('WARN');
    const atMax = api({}, { instances: 3, maxInstances: 3 });
    expect(hitOf(run(atMax, full), 'api.concurrency.high')?.severity).toBe('CRIT');
  });

  it('call CPU throttling a problem only for an API that also works with NATS', () => {
    const throttled = api({}, { cpuThrottled: true });
    expect(hitOf(run(throttled, []), 'api.cpu_throttled')).toBeUndefined();
    const publishing = { ...throttled, produces: [{ relationId: 'r1', natsResourceId: 'n', stream: 'ORDERS', subjects: [], found: true, isDlq: false, pubRate: 1, bytesRate: 10 }] };
    expect(hitOf(run(publishing, []), 'api.cpu_throttled')).toMatchObject({ severity: 'WARN', params: { streams: 1 } });
  });

  it('call the API down after consecutive failed health checks', () => {
    const health = apiHealthFrom(apiConfigSchema.parse({ health: { target: 'https://api.example.com/health' } }).health, { at: T0, ok: false, latencyMs: null, statusCode: 503, error: 'Answered 503', certificate: null });
    const down = api({ health, traffic: traffic({ requestRate: 0.2, byClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0.2 } }) });
    expect(hitOf(run(down, history([{ 'health.up': 0 }, { 'health.up': 0 }])), 'api.down')).toMatchObject({ severity: 'CRIT', params: { failures: 2 } });
    expect(hitOf(run(down, history([{ 'health.up': 1 }, { 'health.up': 0 }])), 'api.down')).toBeUndefined();
    const serving = api({ health });
    expect(hitOf(run(serving, history([{ 'health.up': 0 }, { 'health.up': 0 }])), 'api.down')).toBeUndefined();
    expect(hitOf(run(serving, history([{ 'health.up': 0 }, { 'health.up': 0 }])), 'api.health.failing')).toMatchObject({ severity: 'WARN' });
  });
});
