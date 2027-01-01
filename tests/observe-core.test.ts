import { describe, expect, it } from 'vitest';
import { evaluateAssertion, fillTemplate, nextFailures, checkDue, parseCheckConfig, rangeOf, readPath, secretNamesUsed, stepError, summarise, checkTarget } from '@/core/checks/model';
import type { Assertion, HttpCheck } from '@/core/checks/model';
import { deployLabel, graceUntil, isRuntime, shortImage, suspects, versionChanged } from '@/core/deploys/model';
import { tokenFromHeaders, tokenUsable } from '@/core/ingest/tokens';
import { breached, logWindow, nextBreaches, perMinute, readLogAlert } from '@/core/logmetrics/model';
import { OBSERVE_RULES, checkSeries, logMetricSeries, observeRule, traceSeries } from '@/core/observe/rules';
import { allRuleKeys, ruleMeta } from '@/core/rules/catalog';
import {
  ALERTING_DEFAULT,
  allowedBadMinutes,
  budgetRemaining,
  burnRate,
  checkSamples,
  evaluationRange,
  hoursToExhaustion,
  minuteFloor,
  ratioSamples,
  sliOf,
  sloAlerts,
  sloInputSchema,
  thresholdSamples,
  traceSamples,
} from '@/core/slo/model';
import type { SloWindows } from '@/core/slo/model';
import { FUTURE_SKEW_MS, addToStats, isEntry, keepSpan, keptSpans, parseAttributeFilter, percentile, statsFrame, timelySpans, traceBucket, waterfall } from '@/core/traces/model';
import { decodeJson, decodeProtobuf, serviceOf } from '@/core/traces/otlp';

const MIN = 60_000;
const sums = (good: number, total: number) => ({ good, total });

function windows(partial: Partial<SloWindows>): SloWindows {
  const none = sums(0, 0);
  return { window: none, h1: none, h6: none, m5: none, m30: none, ...partial };
}

describe('SLO math', () => {
  it('turns good and total into an SLI, a burn rate and the budget left', () => {
    expect(sliOf(sums(0, 0))).toBeNull();
    expect(sliOf(sums(990, 1000))).toBeCloseTo(0.99);
    expect(burnRate(sums(999, 1000), 99.9)).toBeCloseTo(1);
    expect(burnRate(sums(980, 1000), 99.9)).toBeCloseTo(20);
    expect(budgetRemaining(sums(9995, 10000), 99.9)).toBeCloseTo(0.5);
    expect(budgetRemaining(sums(0, 0), 99.9)).toBeNull();
    expect(allowedBadMinutes(99.9, 28)).toBeCloseTo(40.32);
    expect(hoursToExhaustion(0.5, 2, 28)).toBeCloseTo(168);
    expect(hoursToExhaustion(0.5, 0, 28)).toBeNull();
    expect(hoursToExhaustion(0, 4, 28)).toBeNull();
  });

  it('opens a critical fast-burn alert only when the long and the short window agree', () => {
    const hits = sloAlerts(windows({ window: sums(99_990, 100_000), h1: sums(980, 1000), m5: sums(80, 100), h6: sums(9_000, 10_000), m30: sums(900, 1000) }), 99.9, ALERTING_DEFAULT);
    expect(hits.map((hit) => [hit.ruleKey, hit.severity])).toEqual([['slo.fastBurn', 'CRIT']]);
    expect(hits[0].params).toMatchObject({ burnLong: 20, burnShort: 200, threshold: 14.4, objective: 99.9, remainingPct: 90 });
    const recovered = sloAlerts(windows({ window: sums(99_990, 100_000), h1: sums(980, 1000), m5: sums(100, 100), h6: sums(9_990, 10_000), m30: sums(1000, 1000) }), 99.9, ALERTING_DEFAULT);
    expect(recovered).toEqual([]);
  });

  it('warns about a slow burn, and about an exhausted budget', () => {
    const slow = sloAlerts(windows({ window: sums(99_990, 100_000), h1: sums(995, 1000), m5: sums(100, 100), h6: sums(9_930, 10_000), m30: sums(990, 1000) }), 99.9, ALERTING_DEFAULT);
    expect(slow.map((hit) => [hit.ruleKey, hit.severity])).toEqual([['slo.slowBurn', 'WARN']]);
    const spent = sloAlerts(windows({ window: sums(9_980, 10_000) }), 99.9, ALERTING_DEFAULT);
    expect(spent.map((hit) => hit.ruleKey)).toEqual(['slo.exhausted']);
    expect(spent[0].params).toMatchObject({ remainingPct: -100, sli: 99.8 });
    const muted = sloAlerts(windows({ window: sums(9_980, 10_000), h1: sums(500, 1000), m5: sums(50, 100) }), 99.9, { fastBurn: null, slowBurn: null, exhausted: false });
    expect(muted).toEqual([]);
  });

  it('evaluates whole minutes up to the previous one and catches up at most six hours', () => {
    const now = Date.UTC(2026, 11, 13, 10, 30, 42);
    const to = Date.UTC(2026, 11, 13, 10, 29);
    expect(minuteFloor(now)).toBe(Date.UTC(2026, 11, 13, 10, 30));
    expect(evaluationRange(null, now)).toEqual({ from: to - 6 * 3_600_000, to });
    expect(evaluationRange(to - 10 * MIN, now)).toEqual({ from: to - 10 * MIN, to });
    expect(evaluationRange(to - 2 * 86_400_000, now)).toEqual({ from: to - 6 * 3_600_000, to });
    expect(evaluationRange(to, now)).toBeNull();
  });

  it('builds one sample per minute for each kind of indicator', () => {
    expect(thresholdSamples([{ at: 0, value: 400 }, { at: MIN, value: 600 }, { at: 2 * MIN, value: Number.NaN }], 'below', 500)).toEqual([
      { at: 0, good: 1, total: 1 },
      { at: MIN, good: 0, total: 1 },
    ]);
    expect(thresholdSamples([{ at: 0, value: 1 }], 'above', 0.5)).toEqual([{ at: 0, good: 1, total: 1 }]);
    expect(ratioSamples([{ at: 0, value: 100 }, { at: MIN, value: 40 }, { at: 2 * MIN, value: 0 }], [{ at: 0, value: 5 }], true)).toEqual([
      { at: 0, good: 95, total: 100 },
      { at: MIN, good: 40, total: 40 },
    ]);
    expect(ratioSamples([{ at: 0, value: 10 }], [{ at: 0, value: 2 }, { at: MIN, value: 3 }, { at: 2 * MIN, value: 0 }], false)).toEqual([
      { at: 0, good: 8, total: 10 },
      { at: MIN, good: 0, total: 3 },
    ]);
    expect(ratioSamples([{ at: 0, value: 2 }], [{ at: 0, value: 5 }], false)).toEqual([{ at: 0, good: 0, total: 5 }]);
    expect(checkSamples([{ at: 0, value: 0.5 }, { at: MIN, value: 1 }])).toEqual([
      { at: 0, good: 0.5, total: 1 },
      { at: MIN, good: 1, total: 1 },
    ]);
    expect(traceSamples([{ at: 0, value: 50 }, { at: MIN, value: 0 }], [{ at: 0, value: 80 }])).toEqual([{ at: 0, good: 0, total: 50 }]);
  });

  it('validates SLO input with keys the screens can translate', () => {
    const base = { name: 'API', resourceId: null, objective: 99.9, windowDays: 28, indicator: { kind: 'check', checkId: 'c1' } };
    expect(sloInputSchema.safeParse(base).success).toBe(true);
    const objective = sloInputSchema.safeParse({ ...base, objective: 100 });
    expect(objective.success ? null : objective.error.issues[0].message).toBe('slo.error.objective');
    const window = sloInputSchema.safeParse({ ...base, windowDays: 10 });
    expect(window.success).toBe(false);
    const name = sloInputSchema.safeParse({ ...base, name: ' ' });
    expect(name.success ? null : name.error.issues[0].message).toBe('slo.error.name');
  });
});

describe('synthetic checks', () => {
  it('fills variables, secrets and the built-in values into templates', () => {
    const now = Date.UTC(2026, 0, 2, 3, 4, 5);
    expect(fillTemplate('Bearer {{token}} {{ secret.KEY }} {{missing}}', { token: 'abc' }, { KEY: 's3cr3t' }, now)).toBe('Bearer abc s3cr3t {{missing}}');
    expect(fillTemplate('{{now}}|{{timestamp}}', {}, {}, now)).toBe(`2026-01-02T03:04:05.000Z|${now}`);
    expect(fillTemplate('{{uuid}}', {}, {}, now)).toMatch(/^[0-9a-f-]{36}$/);
    expect(fillTemplate('{{secret.NONE}}', {}, {}, now)).toBe('');
  });

  it('reads JSON paths with dots and indexes', () => {
    const body = { data: { items: [{ id: 7, tags: ['a', 'b'] }] }, ok: false };
    expect(readPath(body, 'data.items[0].id')).toEqual({ found: true, value: 7 });
    expect(readPath(body, '$.data.items.0.tags[1]')).toEqual({ found: true, value: 'b' });
    expect(readPath(body, 'ok')).toEqual({ found: true, value: false });
    expect(readPath(body, 'data.items[3].id').found).toBe(false);
    expect(readPath(body, 'data.missing').found).toBe(false);
    expect(readPath(body, '').value).toBe(body);
  });

  it('compares values, numbers, ranges and patterns', () => {
    const check = (op: Assertion['op'], value: string, actual: unknown, found = true) => evaluateAssertion({ target: 'json', path: 'x', op, value }, found, actual).ok;
    expect(rangeOf('200-299')).toEqual([200, 299]);
    expect(rangeOf('4xx')).toEqual([400, 499]);
    expect(rangeOf('200')).toBeNull();
    expect(evaluateAssertion({ target: 'status', path: '', op: 'equals', value: '200-299' }, true, 204).ok).toBe(true);
    expect(evaluateAssertion({ target: 'status', path: '', op: 'equals', value: '2xx' }, true, 302).ok).toBe(false);
    expect(evaluateAssertion({ target: 'status', path: '', op: 'notEquals', value: '5xx' }, true, 503).ok).toBe(false);
    expect(check('equals', '7', 7)).toBe(true);
    expect(check('equals', '7.0', 7)).toBe(true);
    expect(check('equals', '2024-2025', '2024-2025')).toBe(true);
    expect(check('equals', '', '')).toBe(true);
    expect(check('equals', 'x', 'x', false)).toBe(false);
    expect(check('contains', 'ell', 'hello')).toBe(true);
    expect(check('notContains', 'ell', 'hello')).toBe(false);
    expect(check('matches', '^h.*o$', 'hello')).toBe(true);
    expect(check('matches', '(', 'hello')).toBe(false);
    expect(check('exists', '', null)).toBe(true);
    expect(check('notExists', '', undefined, false)).toBe(true);
    expect(check('below', '500', 120)).toBe(true);
    expect(check('above', '14', '9')).toBe(false);
    expect(check('equals', '{"a":1}', { a: 1 })).toBe(true);
  });

  it('accepts a valid flow and refuses assertions or URLs that do not fit', () => {
    const http: HttpCheck = {
      insecure: false,
      steps: [
        { name: 'login', method: 'POST', url: 'https://api.example.com/login', headers: [{ name: 'x-key', value: '{{secret.KEY}}' }], body: '{"user":"{{secret.USER}}"}', followRedirects: true, assertions: [], extract: [{ name: 'token', from: 'json', path: 'token' }] },
        { name: 'read', method: 'GET', url: 'https://api.example.com/items?t={{token}}', headers: [], body: '', followRedirects: true, assertions: [{ target: 'json', path: 'items[0]', op: 'exists', value: '' }], extract: [] },
      ],
    };
    const parsed = parseCheckConfig('http', http);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(secretNamesUsed(parsed.value).sort()).toEqual(['KEY', 'USER']);
    expect(parseCheckConfig('http', { ...http, steps: [{ ...http.steps[0], url: 'ftp://x' }] })).toEqual({ ok: false, error: 'check.error.url' });
    expect(parseCheckConfig('http', { ...http, steps: [{ ...http.steps[1], assertions: [{ target: 'answers', path: '', op: 'contains', value: '1' }] }] })).toEqual({ ok: false, error: 'check.error.target' });
    expect(parseCheckConfig('http', { ...http, steps: [{ ...http.steps[1], assertions: [{ target: 'body', path: '', op: 'matches', value: '(' }] }] })).toEqual({ ok: false, error: 'check.error.pattern' });
    expect(parseCheckConfig('http', { steps: [], insecure: false })).toEqual({ ok: false, error: 'check.error.steps' });
    expect(parseCheckConfig('tcp', { host: 'db.internal', port: 70000, tls: false, serverName: '', insecure: false, assertions: [] })).toEqual({ ok: false, error: 'check.error.port' });
    expect(parseCheckConfig('dns', { name: 'api.example.com', type: 'A', server: '', assertions: [{ target: 'count', path: '', op: 'above', value: '0' }] }).ok).toBe(true);
    expect(checkTarget('http', http)).toBe('POST https://api.example.com/login +1');
    expect(checkTarget('tcp', { host: 'db', port: 5432, tls: true, serverName: '', insecure: false, assertions: [] })).toBe('tls://db:5432');
    expect(checkTarget('dns', { name: 'api.example.com', type: 'MX', server: '1.1.1.1', assertions: [] })).toBe('MX api.example.com @1.1.1.1');
  });

  it('summarises steps, counts consecutive failures and schedules runs', () => {
    const outcome = evaluateAssertion({ target: 'status', path: '', op: 'equals', value: '200' }, true, 503);
    expect(stepError([outcome])).toBe('Expected status equals 200, got 503');
    const result = summarise(1, [
      { name: 'login', target: 'POST /login', ok: true, status: 200, latencyMs: 40, error: null, assertions: [], extracted: ['token'] },
      { name: 'read', target: 'GET /items', ok: false, status: 503, latencyMs: 12.4, error: 'Expected status equals 200, got 503', assertions: [outcome], extracted: [] },
    ]);
    expect(result).toMatchObject({ ok: false, latencyMs: 52, error: 'read: Expected status equals 200, got 503' });
    expect(nextFailures(2, false)).toBe(3);
    expect(nextFailures(5, true)).toBe(0);
    expect(checkDue(null, 60, 0)).toBe(true);
    expect(checkDue(0, 60, 59_600)).toBe(true);
    expect(checkDue(0, 60, 30_000)).toBe(false);
  });
});

describe('log counters', () => {
  it('reads alerts and counts consecutive breaches', () => {
    const alert = readLogAlert({ op: 'above', threshold: 10, forRuns: 2, severity: 'WARN' });
    expect(alert).not.toBeNull();
    if (!alert) return;
    expect(readLogAlert({ op: 'sideways' })).toBeNull();
    expect(breached(alert, 11)).toBe(true);
    expect(breached(alert, 10)).toBe(false);
    expect(breached({ ...alert, op: 'below' }, 3)).toBe(true);
    expect(nextBreaches(alert, 12, 1)).toBe(2);
    expect(nextBreaches(alert, 2, 4)).toBe(0);
    expect(nextBreaches(alert, null, 4)).toBe(4);
    expect(nextBreaches(null, 50, 0)).toBe(0);
  });

  it('counts the interval since the last run, never more than an hour', () => {
    const now = 10 * 3_600_000;
    expect(logWindow(null, 300, now)).toEqual({ from: now - 300_000, to: now });
    expect(logWindow(now - 420_000, 300, now)).toEqual({ from: now - 420_000, to: now });
    expect(logWindow(now - 5 * 3_600_000, 300, now)).toEqual({ from: now - 3_600_000, to: now });
    expect(perMinute(30, { from: 0, to: 300_000 })).toBe(6);
    expect(perMinute(5, { from: 0, to: 10_000 })).toBe(5);
  });
});

describe('deploys', () => {
  it('notices a new revision or image and labels markers', () => {
    expect(versionChanged({ revision: 'edge-00041', image: 'a' }, { revision: 'edge-00042', image: 'a' })).toBe(true);
    expect(versionChanged({ revision: null, image: 'repo/app@sha256:1' }, { revision: null, image: 'repo/app@sha256:2' })).toBe(true);
    expect(versionChanged({ revision: null, image: null }, { revision: 'edge-00001', image: null })).toBe(false);
    expect(versionChanged({ revision: 'r1', image: 'i' }, { revision: 'r1', image: 'i' })).toBe(false);
    expect(shortImage('europe-docker.pkg.dev/p/repo/orders-api@sha256:0123456789abcdef0123')).toBe('orders-api@0123456789ab');
    expect(shortImage('nginx:1.27')).toBe('nginx:1.27');
    expect(shortImage(null)).toBe('');
    expect(['nodejs24.x', 'python3.13', 'provided.al2023', 'NODE|24-lts'].map(isRuntime)).toEqual([true, true, true, true]);
    expect(['nginx:1.27', 'DOCKER|registry.example.com/shop/web:3', 'registry.example.com/go/api:1', '', null].map(isRuntime)).toEqual([false, false, false, false, false]);
    expect(deployLabel({ version: '', revision: null, image: 'repo/api:2', description: null })).toBe('api:2');
    expect(deployLabel({ version: 'v1.4.0', revision: 'r9', image: null, description: null })).toBe('v1.4.0');
    expect(deployLabel({ version: null, revision: null, image: null, description: null })).toBe('deploy');
    expect(graceUntil(0, 10)).toBe(600_000);
  });

  it('marks deploys shortly before an incident as suspects, nearest first', () => {
    const start = 100 * MIN;
    const found = suspects([{ at: start - 45 * MIN }, { at: start - 20 * MIN }, { at: start - 3 * MIN }, { at: start + MIN }, { at: start + 10 * MIN }], start);
    expect(found.map((item) => item.minutesBefore)).toEqual([-1, 3, 20]);
  });
});

describe('ingest tokens', () => {
  it('reads a bearer token or the wizmoni header and checks scope, expiry and revocation', () => {
    const headers = (values: Record<string, string>) => (name: string) => values[name] ?? null;
    expect(tokenFromHeaders(headers({ authorization: 'Bearer wzi_abc' }))).toBe('wzi_abc');
    expect(tokenFromHeaders(headers({ authorization: 'bearer   wzi_abc' }))).toBeNull();
    expect(tokenFromHeaders(headers({ authorization: 'Basic x', 'x-wizmoni-token': ' wzi_def ' }))).toBe('wzi_def');
    expect(tokenFromHeaders(headers({}))).toBeNull();
    const now = Date.UTC(2026, 11, 1);
    const token = { revokedAt: null, expiresAt: new Date(now + 1000), scopes: ['traces'] };
    expect(tokenUsable(token, 'traces', now)).toBe(true);
    expect(tokenUsable(token, 'deploys', now)).toBe(false);
    expect(tokenUsable({ ...token, expiresAt: new Date(now) }, 'traces', now)).toBe(false);
    expect(tokenUsable({ ...token, revokedAt: new Date(now - 1) }, 'traces', now)).toBe(false);
    expect(tokenUsable({ ...token, expiresAt: null }, 'traces', now)).toBe(true);
  });
});

function varint(value: number | bigint): number[] {
  let rest = BigInt.asUintN(64, BigInt(value));
  const out: number[] = [];
  while (rest >= 0x80n) {
    out.push(Number((rest & 0x7fn) | 0x80n));
    rest >>= 7n;
  }
  out.push(Number(rest));
  return out;
}

const tag = (no: number, wire: number) => varint((no << 3) | wire);
const bytes = (no: number, value: number[] | Uint8Array) => [...tag(no, 2), ...varint(value.length), ...value];
const text = (no: number, value: string) => bytes(no, new TextEncoder().encode(value));
const integer = (no: number, value: number | bigint) => [...tag(no, 0), ...varint(value)];
const fixed = (no: number, value: bigint) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, value, true);
  return [...tag(no, 1), ...new Uint8Array(view.buffer)];
};
const double = (no: number, value: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, true);
  return [...tag(no, 1), ...new Uint8Array(view.buffer)];
};
const hexBytes = (hex: string) => (hex.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
const attribute = (key: string, value: number[]) => [...text(1, key), ...bytes(2, value)];

describe('OTLP decoding', () => {
  const traceId = '0af7651916cd43dd8448eb211c80319c';
  const rootId = 'b7ad6b7169203331';
  const childId = '00f067aa0ba902b7';

  it('decodes the protobuf export of an OpenTelemetry SDK', () => {
    const resource = bytes(1, attribute('service.name', text(1, 'orders-api')));
    const root = [
      ...bytes(1, hexBytes(traceId)),
      ...bytes(2, hexBytes(rootId)),
      ...text(5, 'POST /v1/messages'),
      ...integer(6, 2),
      ...fixed(7, 1_765_620_000_000_000_000n),
      ...fixed(8, 1_765_620_000_250_000_000n),
      ...bytes(9, attribute('http.status_code', integer(3, 500))),
      ...bytes(9, attribute('retry', integer(3, -5))),
      ...bytes(9, attribute('cached', integer(2, 1))),
      ...bytes(9, attribute('ratio', double(4, 1.5))),
      ...bytes(9, attribute('tags', bytes(5, [...bytes(1, text(1, 'a')), ...bytes(1, text(1, 'b'))]))),
      ...bytes(11, [...fixed(1, 1_765_620_000_200_000_000n), ...text(2, 'exception'), ...bytes(3, attribute('exception.type', text(1, 'Timeout')))]),
      ...bytes(15, [...text(2, 'upstream timed out'), ...integer(3, 2)]),
    ];
    const child = [...bytes(1, hexBytes(traceId)), ...bytes(2, hexBytes(childId)), ...bytes(4, hexBytes(rootId)), ...text(5, 'redis GET'), ...integer(6, 3), ...fixed(7, 1_765_620_000_010_000_000n), ...fixed(8, 1_765_620_000_011_500_000n)];
    const broken = [...bytes(1, [1, 2, 3]), ...bytes(2, hexBytes(childId))];
    const scope = [...bytes(1, text(1, 'io.opentelemetry.http')), ...bytes(2, root), ...bytes(2, child), ...bytes(2, broken)];
    const request = new Uint8Array(bytes(1, [...bytes(1, resource), ...bytes(2, scope)]));
    const spans = decodeProtobuf(request);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({
      traceId,
      spanId: rootId,
      parentId: null,
      service: 'orders-api',
      name: 'POST /v1/messages',
      kind: 2,
      startUs: 1_765_620_000_000_000,
      durationUs: 250_000,
      status: 2,
      statusMessage: 'upstream timed out',
      attributes: { 'http.status_code': 500, retry: -5, cached: true, ratio: 1.5, tags: ['a', 'b'] },
      resource: { 'service.name': 'orders-api' },
      scope: 'io.opentelemetry.http',
    });
    expect(spans[0].events).toEqual([{ atUs: 1_765_620_000_200_000, name: 'exception', attributes: { 'exception.type': 'Timeout' } }]);
    expect(spans[1]).toMatchObject({ parentId: rootId, kind: 3, durationUs: 1500, status: 0 });
    expect(() => decodeProtobuf(new Uint8Array([0x0a, 0x05, 0x01]))).toThrow();
  });

  it('decodes OTLP/JSON with hex or base64 ids and enum names', () => {
    const base64 = (hex: string) => btoa(String.fromCharCode(...hexBytes(hex)));
    const spans = decodeJson({
      resourceSpans: [
        {
          resource: { attributes: [{ key: 'service.name', value: { stringValue: 'worker' } }] },
          scopeSpans: [
            {
              scope: { name: 'nats' },
              spans: [
                { traceId: base64(traceId), spanId: base64(rootId), name: 'consume', kind: 'SPAN_KIND_CONSUMER', startTimeUnixNano: '1765620000000000000', endTimeUnixNano: '1765620000004000000', status: { code: 'STATUS_CODE_ERROR', message: 'nak' }, attributes: [{ key: 'attempt', value: { intValue: '3' } }] },
                { traceId: traceId.toUpperCase(), spanId: childId, parentSpanId: rootId, name: 'db', kind: 3, startTimeUnixNano: 1765620000001000000, endTimeUnixNano: 1765620000002000000 },
                { traceId: '00000000000000000000000000000000', spanId: childId, name: 'zero' },
              ],
            },
          ],
        },
      ],
    });
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({ traceId, spanId: rootId, service: 'worker', kind: 5, status: 2, statusMessage: 'nak', durationUs: 4000, scope: 'nats', attributes: { attempt: 3 } });
    expect(spans[1]).toMatchObject({ traceId, parentId: rootId, kind: 3 });
    expect(decodeJson({ resourceSpans: 'nope' })).toEqual([]);
    expect(serviceOf({})).toBe('unknown_service');
  });
});

describe('trace sampling and views', () => {
  const settings = { sampleRate: 0.25, slowMs: 1000 };
  const kept = 'aaaaaaaaaaaaaaaaaaaaaaaa00000001';
  const dropped = 'aaaaaaaaaaaaaaaaaaaaaaaaffffffff';

  it('keeps errors and slow spans, samples the rest by trace id and keeps whole forced traces', () => {
    expect(traceBucket(kept)).toBeLessThan(0.25);
    expect(traceBucket(dropped)).toBeCloseTo(1);
    expect(keepSpan({ traceId: dropped, status: 2, durationUs: 10 }, settings)).toBe(true);
    expect(keepSpan({ traceId: dropped, status: 0, durationUs: 1_000_000 }, settings)).toBe(true);
    expect(keepSpan({ traceId: dropped, status: 0, durationUs: 10 }, settings)).toBe(false);
    expect(keepSpan({ traceId: kept, status: 0, durationUs: 10 }, settings)).toBe(true);
    const batch = [
      { traceId: dropped, status: 2, durationUs: 10, spanId: 'a' },
      { traceId: dropped, status: 0, durationUs: 10, spanId: 'b' },
      { traceId: `${dropped.slice(0, 31)}e`, status: 0, durationUs: 10, spanId: 'c' },
    ];
    expect(keptSpans(batch, settings).map((span) => span.spanId)).toEqual(['a', 'b']);
  });

  it('refuses spans older than the retention or too far in the future', () => {
    const now = Date.UTC(2026, 11, 13, 12);
    const at = (ms: number) => ({ startUs: ms * 1000 });
    const spans = [at(now), at(now - 3 * 86_400_000 + 1), at(now - 3 * 86_400_000 - 1), at(now + FUTURE_SKEW_MS), at(now + FUTURE_SKEW_MS + 1), at(1), { startUs: Number.NaN }];
    expect(timelySpans(spans, 3, now)).toEqual([spans[0], spans[1], spans[3]]);
  });

  it('counts entry spans into requests, errors, slow and percentiles', () => {
    expect(isEntry({ kind: 2, parentId: 'x' })).toBe(true);
    expect(isEntry({ kind: 3, parentId: 'x' })).toBe(false);
    expect(isEntry({ kind: 3, parentId: null })).toBe(true);
    expect(percentile([], 95)).toBeNull();
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    const stats = { requests: 0, errors: 0, slow: 0, durations: [] as number[] };
    for (const [status, ms] of [[0, 120], [2, 40], [0, 1500], [0, 80]] as const) addToStats(stats, { status, durationUs: ms * 1000 }, 1000, () => 0);
    expect(statsFrame(stats)).toEqual({ requests: 4, errors: 1, slow: 1, p50: 80, p95: 1500, p99: 1500 });
  });

  it('lays spans out as a waterfall and treats orphans as roots', () => {
    const layout = waterfall([
      { spanId: 'c', parentId: 'a', startUs: 150, durationUs: 50 },
      { spanId: 'a', parentId: null, startUs: 100, durationUs: 200 },
      { spanId: 'b', parentId: 'a', startUs: 110, durationUs: 20 },
      { spanId: 'o', parentId: 'gone', startUs: 120, durationUs: 10 },
    ]);
    expect(layout.startUs).toBe(100);
    expect(layout.durationUs).toBe(200);
    expect(layout.rows.map((row) => [row.span.spanId, row.depth])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 1],
      ['o', 0],
    ]);
    expect(layout.rows[2].offset).toBeCloseTo(0.25);
    expect(layout.rows[2].width).toBeCloseTo(0.25);
    expect(waterfall([])).toEqual({ rows: [], startUs: 0, durationUs: 0 });
    expect(parseAttributeFilter('http.status_code = 500')).toEqual({ key: 'http.status_code', value: '500' });
    expect(parseAttributeFilter('=x')).toBeNull();
  });
});

describe('observability rules', () => {
  it('are known to the rule catalogue with their own series', () => {
    for (const rule of OBSERVE_RULES) {
      expect(allRuleKeys()).toContain(rule.key);
      expect(ruleMeta(rule.key)).toEqual({ category: rule.category, fixes: rule.fixes });
      expect(observeRule(rule.key)).toBe(rule);
    }
    expect(ruleMeta('no.such.rule')).toBeUndefined();
    expect(checkSeries('c1')).toBe('check:c1');
    expect(logMetricSeries('m1')).toBe('logm:m1');
    expect(traceSeries('p1', 'edge')).toBe('trace:p1:edge');
  });
});
