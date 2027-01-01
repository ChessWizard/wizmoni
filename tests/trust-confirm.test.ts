import { describe, expect, it } from 'vitest';
import type { ApiDerived, HttpTraffic } from '@/core/apis/derive';
import { apiHealthFrom, deriveApi } from '@/core/apis/derive';
import { clusterStatus, clustersAwaitingMembers, mergeNats } from '@/core/clusters/derive';
import type { EndpointProbe } from '@/core/endpoints/derive';
import { deriveEndpoint } from '@/core/endpoints/derive';
import type { Candidate, ConfirmSpec } from '@/core/insights/confirm';
import { CONFIRM_GAP, CONFIRM_INTERMITTENT, CONFIRM_NOW, CONFIRM_REPEAT, CONFIRM_STATE, confirmationOf, confirmSpec, familyOf, immediate, isConfirmed, lapse, sight, windowMs } from '@/core/insights/confirm';
import type { ReachContext, ReachOutcome } from '@/core/insights/reach';
import { classifyFailure, localOutage, verdictOf } from '@/core/insights/reach';
import { flattenApi } from '@/core/metrics/flatten';
import type { ResourceConfig, ResourceKind } from '@/core/resources/kinds';
import { apiConfigSchema, clickhouseConfigSchema, clusterConfigSchema, endpointConfigSchema, natsConfigSchema, postgresConfigSchema, redisConfigSchema, workerConfigSchema } from '@/core/resources/kinds';
import type { ResourceDerived } from '@/core/resources/derived';
import { confirmGroupOf, evaluateRules, ruleCategory, ruleConfirm, RULES } from '@/core/rules/catalog';
import type { HistoryFrame } from '@/core/rules/types';
import { EMPTY_PLATFORM } from '@/core/workers/derive';
import { CASE_A_START, CASE_A_TARGET, CASE_A_TIMEOUT_MS, CASE_B_NOW, CASE_B_STALE, caseAProbes, caseATraffic, caseBMembers } from './fixtures/trust-cases';

const T0 = Date.UTC(2026, 11, 16, 9, 0, 0);
const SEC = 1_000;
const MIN = 60_000;

function drive(spec: ConfirmSpec, pattern: boolean[], stepMs: number): number | null {
  let candidate: Candidate | null = null;
  const keep = windowMs(spec);
  for (let index = 0; index < pattern.length; index += 1) {
    const at = T0 + index * stepMs;
    if (pattern[index]) {
      candidate = sight(candidate ?? undefined, at, 'WARN', keep);
      if (isConfirmed(candidate, spec, at)) return index;
    } else if (candidate) {
      candidate = lapse(candidate, at, keep);
    }
  }
  return null;
}

const confirmsAt = (ruleKey: string, pattern: boolean[], stepMs: number) => drive(ruleConfirm(ruleKey), pattern, stepMs);
const repeat = (value: boolean, count: number) => Array.from({ length: count }, () => value);
const alternate = (count: number) => Array.from({ length: count }, (_, index) => index % 2 === 0);

function evaluate(kind: ResourceKind, config: ResourceConfig, input: { derived?: unknown; error?: string | null; history?: HistoryFrame[]; reach?: ReachContext; now?: number }) {
  return evaluateRules(
    {
      now: input.now ?? T0,
      resource: { id: `${kind}-1`, name: `${kind}-main`, kind, config },
      derived: (input.derived ?? null) as ResourceDerived | null,
      error: input.error ?? null,
      history: input.history ?? [],
      reach: input.reach,
    },
    {},
  );
}

const keysOf = (hits: { ruleKey: string; severity: string }[]) => hits.map((hit) => `${hit.ruleKey}:${hit.severity}`);
const OUTAGE: ReachContext = { outage: { failing: 4, total: 6 } };

describe('the confirmation layer', () => {
  it('opens a steady condition only after its readings and its minutes', () => {
    expect(drive(CONFIRM_STATE, [true], 30 * SEC)).toBeNull();
    expect(drive(CONFIRM_STATE, repeat(true, 3), 30 * SEC)).toBe(2);
    expect(drive(CONFIRM_STATE, repeat(true, 3), 10 * SEC)).toBeNull();
    expect(drive(CONFIRM_STATE, repeat(true, 7), 10 * SEC)).toBe(6);
    expect(drive(CONFIRM_GAP, repeat(true, 5), MIN)).toBeNull();
    expect(drive(CONFIRM_GAP, repeat(true, 6), MIN)).toBe(5);
  });

  it('never confirms a steady rule that flaps, and starts over after a clean reading', () => {
    expect(drive(CONFIRM_STATE, alternate(40), 30 * SEC)).toBeNull();
    expect(drive(CONFIRM_STATE, [true, true, false, true, true], 30 * SEC)).toBeNull();
    expect(drive(CONFIRM_STATE, [true, true, false, true, true, true], 30 * SEC)).toBe(5);
  });

  it('counts repeats within their window, with clean readings in between', () => {
    expect(drive(CONFIRM_REPEAT, [true], MIN)).toBeNull();
    expect(drive(CONFIRM_REPEAT, [true, ...repeat(false, 19), true], MIN)).toBe(20);
    expect(drive(CONFIRM_REPEAT, [true, ...repeat(false, 39), true], MIN)).toBeNull();
    expect(drive(CONFIRM_INTERMITTENT, alternate(5), MIN)).toBe(4);
    expect(drive(CONFIRM_INTERMITTENT, [true, ...repeat(false, 5), true, ...repeat(false, 5), true], MIN)).toBeNull();
  });

  it('opens on the first reading only for rules that already judge a window', () => {
    expect(immediate(CONFIRM_NOW)).toBe(true);
    expect(immediate(CONFIRM_STATE)).toBe(false);
    expect(drive(CONFIRM_NOW, [true], 30 * SEC)).toBe(0);
  });

  it('keeps the edited window within bounds and recognises the families', () => {
    expect(confirmSpec(CONFIRM_STATE, { confirmFrames: 0, confirmMin: -5 })).toEqual({ mode: 'sustained', frames: 1, minutes: 0 });
    expect(confirmSpec(CONFIRM_STATE, { confirmFrames: 1_000, confirmMin: 99_999 })).toEqual({ mode: 'sustained', frames: 100, minutes: 1_440 });
    expect(confirmSpec(CONFIRM_REPEAT, { confirmMin: 0 })).toEqual({ mode: 'repeated', frames: 2, minutes: 1 });
    expect(confirmSpec(CONFIRM_STATE, { confirmFrames: 'x' })).toEqual(CONFIRM_STATE);
    expect([CONFIRM_NOW, CONFIRM_STATE, CONFIRM_GAP, CONFIRM_REPEAT, CONFIRM_INTERMITTENT].map(familyOf)).toEqual(['now', 'state', 'gap', 'repeat', 'intermittent']);
  });

  it('describes how a finding was confirmed', () => {
    let candidate = sight(undefined, T0, 'CRIT', 0);
    candidate = sight(candidate, T0 + 30 * SEC, 'CRIT', 0);
    candidate = sight(candidate, T0 + MIN, 'CRIT', 0);
    expect(confirmationOf(candidate, CONFIRM_STATE, T0 + MIN)).toEqual({ mode: 'sustained', frames: 3, minutes: 1, seen: 3, since: new Date(T0).toISOString() });
    expect(confirmationOf(undefined, CONFIRM_NOW, T0)).toMatchObject({ seen: 1, since: new Date(T0).toISOString() });
  });
});

describe('the rule catalogue', () => {
  it('gives every rule a confirmation that the Rules tab can edit', () => {
    for (const rule of RULES) {
      expect(rule.confirm, rule.key).toBeDefined();
      expect(rule.defaults, rule.key).toMatchObject({ confirmFrames: rule.confirm?.frames, confirmMin: rule.confirm?.minutes });
    }
    expect(ruleConfirm('nats.down', { enabled: true, params: { confirmFrames: 5, confirmMin: 2 } })).toEqual({ mode: 'sustained', frames: 5, minutes: 2 });
    expect(ruleConfirm('redis.restarted')).toEqual(CONFIRM_REPEAT);
    expect(ruleConfirm('nats.unreadable')).toEqual(CONFIRM_GAP);
    expect(ruleConfirm('api.health.slow')).toEqual(CONFIRM_INTERMITTENT);
  });

  it('lets a failure that changes shape keep one candidate', () => {
    for (const kind of ['nats', 'redis', 'clickhouse', 'postgres']) expect(confirmGroupOf(`${kind}.down`)).toBe(confirmGroupOf(`${kind}.unreadable`));
    expect(new Set(['api.down', 'api.health.slow', 'api.health.failing'].map(confirmGroupOf)).size).toBe(1);
    expect(new Set(['endpoint.down', 'endpoint.slow', 'endpoint.unreadable'].map(confirmGroupOf)).size).toBe(1);
    expect(confirmGroupOf('cluster.member.down')).toBe(confirmGroupOf('cluster.member.unreadable'));
    expect(confirmGroupOf('nats.down')).not.toBe(confirmGroupOf('api.down'));
  });

  it('files every gap in wizmoni’s view under monitoring', () => {
    const gaps = ['nats.unreadable', 'redis.unreadable', 'clickhouse.unreadable', 'postgres.unreadable', 'api.platform.unreachable', 'worker.platform.unreachable', 'api.health.failing', 'endpoint.unreadable', 'cluster.member.unreadable', 'cluster.unreadable'];
    expect(gaps.map(ruleCategory)).toEqual(gaps.map(() => 'monitoring'));
    expect(['nats.down', 'api.down', 'endpoint.down', 'cluster.member.down', 'cluster.quorum.lost'].map(ruleCategory)).toEqual(['availability', 'availability', 'availability', 'availability', 'availability']);
  });
});

describe('reading a failure', () => {
  it('classifies the errors seen in the field', () => {
    const cases: [string, ReturnType<typeof classifyFailure>][] = [
      ['getaddrinfo ENOTFOUND run.googleapis.com', 'dns'],
      ['connect ETIMEDOUT 10.20.0.5:443', 'timeout'],
      ['fetch failed: UND_ERR_CONNECT_TIMEOUT', 'timeout'],
      ['No answer from orders-api.example.com within 5000 ms.', 'timeout'],
      ['fetch failed: other side closed: UND_ERR_SOCKET', 'network'],
      ['connect ENETUNREACH 10.20.0.9:6379', 'network'],
      ['connect ECONNREFUSED 127.0.0.1:4222', 'refused'],
      ['connect EHOSTUNREACH 10.20.0.7:8123', 'unreachable'],
      ['/healthz answered 500: JetStream failed to be ready', 'server'],
      ['LOADING Redis is loading the dataset in memory', 'server'],
      ['FATAL: the database system is starting up', 'server'],
      ["Permission 'run.services.get' denied on resource", 'auth'],
      ['WRONGPASS invalid username-password pair or user is disabled.', 'auth'],
      ['self-signed certificate in certificate chain', 'tls'],
      ['Internal error encountered.', 'server'],
      ['ServerException: These errors are usually caused by a server issue.', 'server'],
      ['ExpiredTokenException: The security token included in the request is expired', 'auth'],
      ['AccessDenied: User: arn:aws:iam::111122223333:user/shop is not authorized to perform: ecs:DescribeServices', 'auth'],
      ['AuthorizationFailed: The client does not have authorization to perform action', 'auth'],
      ['The agent on the customer’s server is not connected.', 'agent'],
      ['cache is not one of the services that may be reached.', 'policy'],
      ['Port 6380 of cache may not be reached.', 'policy'],
      ['Reading the state of this server is not allowed.', 'policy'],
      ['something odd happened', 'other'],
    ];
    for (const [error, expected] of cases) expect(classifyFailure(error), error).toBe(expected);
    expect(classifyFailure(null, 503)).toBe('server');
    expect(classifyFailure('Answered 404, expected 200-399.', 404)).toBe('http');
    expect(classifyFailure('Answered 401, expected 200-399.', 401)).toBe('auth');
    expect(classifyFailure('The answer does not contain the expected text.', 200)).toBe('http');
    expect(classifyFailure(null)).toBeNull();
  });

  it('calls a resource down only for failures on its side, and never during a local outage', () => {
    expect(verdictOf('refused', undefined)).toBe('down');
    expect(verdictOf('timeout', { outage: null })).toBe('down');
    expect(verdictOf('server', { outage: null })).toBe('down');
    expect(verdictOf('dns', { outage: null })).toBe('unreadable');
    expect(verdictOf('network', { outage: null })).toBe('unreadable');
    expect(verdictOf('auth', { outage: null })).toBe('unreadable');
    expect(verdictOf('tls', { outage: null })).toBe('unreadable');
    expect(verdictOf('refused', OUTAGE)).toBe('unreadable');
    expect(verdictOf('refused', { outage: null, peerSeen: true })).toBe('unreadable');
    expect(verdictOf('refused', { outage: null, peerSeen: false })).toBe('down');
  });

  it('sees a local outage when many resources fail the same way at once', () => {
    const outcome = (resourceId: string, ok: boolean, failure: ReachOutcome['failure'], at = T0): ReachOutcome => ({ resourceId, at, ok, failure });
    expect(localOutage([outcome('a', false, 'dns'), outcome('b', false, 'network'), outcome('c', false, 'timeout'), outcome('d', true, null)], T0)).toEqual({ failing: 3, total: 4 });
    expect(localOutage([outcome('a', false, 'dns'), outcome('b', false, 'dns')], T0)).toBeNull();
    expect(localOutage([outcome('a', false, 'dns'), outcome('b', false, 'dns'), outcome('c', false, 'dns'), ...['d', 'e', 'f', 'g', 'h'].map((id) => outcome(id, true, null))], T0)).toBeNull();
    expect(localOutage([outcome('a', false, 'refused'), outcome('b', false, 'refused'), outcome('c', false, 'refused')], T0)).toBeNull();
    expect(localOutage([outcome('a', false, 'dns', T0 - 10 * SEC), outcome('a', true, null), outcome('b', false, 'dns'), outcome('c', false, 'dns')], T0)).toBeNull();
    expect(localOutage([outcome('a', false, 'dns', T0 - 5 * MIN), outcome('b', false, 'dns', T0 - 5 * MIN), outcome('c', false, 'dns', T0 - 5 * MIN)], T0)).toBeNull();
  });
});

describe('server down or unreadable', () => {
  const kinds: [ResourceKind, ResourceConfig][] = [
    ['nats', natsConfigSchema.parse({ monitorUrl: 'http://nats-1:8222' })],
    ['redis', redisConfigSchema.parse({ platform: 'self_managed', address: 'redis://cache:6379' })],
    ['clickhouse', clickhouseConfigSchema.parse({ url: 'http://clickhouse:8123' })],
    ['postgres', postgresConfigSchema.parse({ address: 'db' })],
  ];

  it('is down when the server refuses, does not answer or reports itself unwell', () => {
    for (const [kind, config] of kinds) {
      expect(keysOf(evaluate(kind, config, { error: 'connect ECONNREFUSED 10.20.0.4:1234' })), kind).toEqual([`${kind}.down:CRIT`]);
      expect(keysOf(evaluate(kind, config, { error: 'connect ETIMEDOUT 10.20.0.4:1234' })), kind).toEqual([`${kind}.down:CRIT`]);
    }
  });

  it('is a monitoring gap when the failure is on wizmoni’s side', () => {
    for (const [kind, config] of kinds) {
      for (const error of ['getaddrinfo ENOTFOUND db.internal', 'WRONGPASS invalid username-password pair', 'connect ENETUNREACH 10.20.0.4:1234', 'unable to verify the first certificate']) {
        const hits = evaluate(kind, config, { error });
        expect(keysOf(hits), `${kind} ${error}`).toEqual([`${kind}.unreadable:WARN`]);
        expect(hits[0].params).toMatchObject({ error, why: 'msg:reach.why.direct' });
      }
    }
  });

  it('turns every failure into an informational gap during a local outage', () => {
    for (const [kind, config] of kinds) {
      const hits = evaluate(kind, config, { error: 'connect ECONNREFUSED 10.20.0.4:1234', reach: OUTAGE });
      expect(keysOf(hits), kind).toEqual([`${kind}.unreadable:INFO`]);
      expect(hits[0].params).toMatchObject({ failing: 4, total: 6, why: 'msg:reach.why.outage', cause: 'msg:reach.cause.refused' });
    }
  });

  it('needs a refusal to last before it opens, so one bad reading leaves nothing', () => {
    for (const [kind] of kinds) {
      expect(confirmsAt(`${kind}.down`, [true], 10 * SEC)).toBeNull();
      expect(confirmsAt(`${kind}.down`, [true, false, true, false, true, false, true], 30 * SEC)).toBeNull();
      expect(confirmsAt(`${kind}.down`, repeat(true, 3), 30 * SEC)).toBe(2);
      expect(confirmsAt(`${kind}.unreadable`, repeat(true, 5), MIN)).toBeNull();
    }
  });

  it('reads the platform read failure as a gap, never as a stopped service', () => {
    const api = apiConfigSchema.parse({ platform: 'cloud_run_service' });
    const worker = workerConfigSchema.parse({});
    const error = 'getaddrinfo ENOTFOUND run.googleapis.com';
    expect(keysOf(evaluate('api', api, { error }))).toEqual(['api.platform.unreachable:WARN']);
    expect(keysOf(evaluate('worker', worker, { error }))).toEqual(['worker.platform.unreachable:WARN']);
    expect(keysOf(evaluate('api', api, { error, reach: OUTAGE }))).toEqual(['api.platform.unreachable:INFO']);
    expect(confirmsAt('api.platform.unreachable', repeat(true, 5), MIN)).toBeNull();
    expect(confirmsAt('api.platform.unreachable', repeat(true, 6), MIN)).toBe(5);
  });
});

const API_CONFIG = apiConfigSchema.parse({ platform: 'cloud_run_service', health: { target: CASE_A_TARGET, timeoutMs: CASE_A_TIMEOUT_MS } });

function apiAt(probe: EndpointProbe, traffic: HttpTraffic | null): ApiDerived {
  return deriveApi({
    at: probe.at,
    config: API_CONFIG,
    platform: { ...EMPTY_PLATFORM, reachable: true, instances: 2, maxInstances: 10, concurrencyLimit: 80 },
    relations: [],
    nats: {},
    targetUtilization: 0.7,
    traffic,
    trafficError: null,
    health: apiHealthFrom(API_CONFIG.health, probe),
  });
}

function runApi(probes: EndpointProbe[], trafficOf: (at: number) => HttpTraffic | null, reach?: ReachContext): string[][] {
  const frames: HistoryFrame[] = [];
  return probes.map((probe) => {
    const derived = apiAt(probe, trafficOf(probe.at));
    frames.push({ at: probe.at, values: flattenApi(derived) });
    return keysOf(evaluate('api', API_CONFIG, { derived, history: [...frames], reach, now: probe.at }));
  });
}

const refused = (at: number): EndpointProbe => ({ at, ok: false, latencyMs: null, statusCode: null, error: 'connect ECONNREFUSED 10.20.0.8:443', certificate: null });
const healthy = (at: number, latencyMs = 40): EndpointProbe => ({ at, ok: true, latencyMs, statusCode: 200, error: null, certificate: null });
const idle = (at: number): HttpTraffic => ({ ...caseATraffic(at), requestRate: 0, byClass: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 } });
const health = (keys: string[]) => keys.filter((key) => key.startsWith('api.down') || key.startsWith('api.health.'));

describe('API health', () => {
  it('case (a): a health check timing out every other minute while the API serves is slow, never down', () => {
    const steps = runApi(caseAProbes(), caseATraffic);
    expect(steps.flat().filter((key) => key.startsWith('api.down') || key.startsWith('api.health.failing'))).toEqual([]);
    expect(steps.map(health)).toEqual(steps.map(() => ['api.health.slow:WARN']));
    expect(confirmsAt('api.health.slow', steps.map((keys) => health(keys).length > 0), MIN)).toBe(2);
    const derived = apiAt(caseAProbes()[1], caseATraffic(CASE_A_START + MIN));
    const slow = evaluate('api', API_CONFIG, { derived, history: [{ at: CASE_A_START, values: { 'health.up': 1 } }, { at: CASE_A_START + MIN, values: flattenApi(derived) }] }).find((hit) => hit.ruleKey === 'api.health.slow');
    expect(slow?.params).toMatchObject({ latency: CASE_A_TIMEOUT_MS, timeoutMs: CASE_A_TIMEOUT_MS, state: 'msg:rule.api.health.slow.state.timeout' });
  });

  it('calls the API down only when its checks fail on its side and it serves nothing meanwhile', () => {
    const at = (index: number) => T0 + index * 30 * SEC;
    expect(runApi([healthy(at(0)), refused(at(1))], idle).map(health)).toEqual([[], []]);
    expect(runApi([refused(at(0)), refused(at(1)), refused(at(2))], idle).map(health)).toEqual([[], ['api.down:CRIT'], ['api.down:CRIT']]);
    expect(runApi([refused(at(0)), refused(at(1))], () => null).map(health)[1]).toEqual(['api.down:CRIT']);
    expect(runApi([refused(at(0)), refused(at(1))], caseATraffic).map(health)[1]).toEqual(['api.health.failing:WARN']);
  });

  it('knows nothing about an API whose customer is not connected, and says nothing', () => {
    const away = (at: number): EndpointProbe => ({ at, ok: false, latencyMs: null, statusCode: null, error: 'The agent on the customer’s server is not connected.', certificate: null });
    expect(runApi([away(T0), away(T0 + 30 * SEC), away(T0 + 60 * SEC)], caseATraffic).map(health)).toEqual([[], [], []]);
    expect(Object.keys(flattenApi(apiAt(away(T0), null))).filter((key) => key.startsWith('health.'))).toEqual([]);
    expect(flattenApi(apiAt(refused(T0), null))['health.up']).toBe(0);
  });

  it('never calls a flapping health check down', () => {
    const probes = Array.from({ length: 12 }, (_, index) => (index % 2 === 0 ? refused(T0 + index * 30 * SEC) : healthy(T0 + index * 30 * SEC)));
    expect(runApi(probes, idle).flat().filter((key) => key.startsWith('api.down'))).toEqual([]);
  });

  it('reads a health check wizmoni cannot make as a gap, and stays quiet about slowness during an outage', () => {
    const dns = (at: number): EndpointProbe => ({ at, ok: false, latencyMs: null, statusCode: null, error: 'getaddrinfo ENOTFOUND orders-api.example.com', certificate: null });
    expect(runApi([dns(T0), dns(T0 + 30 * SEC)], idle).map(health)[1]).toEqual(['api.health.failing:WARN']);
    expect(runApi([refused(T0), refused(T0 + 30 * SEC)], idle, OUTAGE).map(health)[1]).toEqual(['api.health.failing:INFO']);
    expect(runApi(caseAProbes(4), caseATraffic, OUTAGE).flat().filter((key) => key.startsWith('api.health.slow'))).toEqual([]);
  });

  it('is slow when good answers come close to the timeout', () => {
    expect(runApi([healthy(T0, 4_200)], caseATraffic).map(health)).toEqual([['api.health.slow:WARN']]);
    expect(runApi([healthy(T0, 3_900)], caseATraffic).map(health)).toEqual([[]]);
  });
});

describe('endpoint checks', () => {
  const config = endpointConfigSchema.parse({ target: 'https://shop.example.com/health', slowMs: 800, timeoutMs: 3_000 });
  const withToken = endpointConfigSchema.parse({ target: 'https://shop.example.com/health', auth: { mode: 'bearer' } });
  const probe = (at: number, overrides: Partial<EndpointProbe>): EndpointProbe => ({ at, ok: false, latencyMs: null, statusCode: null, error: null, certificate: null, ...overrides });
  const timeout = (at: number) => probe(at, { error: 'No answer from shop.example.com within 3000 ms.' });
  const ok = (at: number, latencyMs = 120) => probe(at, { ok: true, latencyMs, statusCode: 200 });

  function run(probes: EndpointProbe[], options: { reach?: ReachContext; configOf?: typeof config } = {}): string[][] {
    const frames: HistoryFrame[] = [];
    const used = options.configOf ?? config;
    return probes.map((item) => {
      const derived = deriveEndpoint(used, item);
      frames.push({ at: item.at, values: { 'endpoint.up': derived.up ? 1 : 0 } });
      return keysOf(evaluate('endpoint', used, { derived, history: [...frames], reach: options.reach, now: item.at }));
    });
  }
  const at = (index: number) => T0 + index * 30 * SEC;
  const probes = (keys: string[]) => keys.filter((key) => /^endpoint\.(down|slow|unreadable)/.test(key));

  it('reads timeouts between good answers as slowness, and only steady timeouts as down', () => {
    expect(run([ok(at(0)), timeout(at(1)), timeout(at(2))]).map(probes)).toEqual([[], ['endpoint.slow:WARN'], ['endpoint.slow:WARN']]);
    expect(run(Array.from({ length: 6 }, (_, index) => timeout(at(index)))).map(probes).at(-1)).toEqual(['endpoint.down:CRIT']);
    expect(run([ok(at(0), 950)]).map(probes)).toEqual([['endpoint.slow:WARN']]);
  });

  it('needs consecutive wrong answers before it calls the endpoint down', () => {
    const wrong = (index: number) => probe(at(index), { statusCode: 503, error: 'Answered 503, expected 200-399.' });
    expect(run([ok(at(0)), wrong(1)]).map(probes)).toEqual([[], []]);
    expect(run([wrong(0), wrong(1)]).map(probes)).toEqual([[], ['endpoint.down:CRIT']]);
    expect(run([wrong(0), ok(at(1)), wrong(2), ok(at(3)), wrong(4)]).flat().filter((key) => key.startsWith('endpoint.down'))).toEqual([]);
  });

  it('tells an endpoint that refuses wizmoni’s credentials from one that refuses everyone', () => {
    const forbidden = (index: number) => probe(at(index), { statusCode: 403, error: 'Answered 403, expected 200-399.' });
    expect(run([forbidden(0), forbidden(1)]).map(probes)[1]).toEqual(['endpoint.down:CRIT']);
    expect(run([forbidden(0), forbidden(1)], { configOf: withToken }).map(probes)[1]).toEqual(['endpoint.unreadable:WARN']);
  });

  it('reads a check that never reaches the address as a gap', () => {
    const dns = (index: number) => probe(at(index), { error: 'getaddrinfo ENOTFOUND shop.example.com' });
    expect(run([dns(0), dns(1)]).map(probes)).toEqual([['endpoint.unreadable:WARN'], ['endpoint.unreadable:WARN']]);
    expect(run([timeout(at(0)), timeout(at(1))], { reach: OUTAGE }).map(probes)[1]).toEqual(['endpoint.unreadable:INFO']);
  });
});

describe('cluster members', () => {
  const config = clusterConfigSchema.parse({ memberKind: 'nats' });
  const merged = (variant: Parameters<typeof caseBMembers>[0]) => mergeNats({ name: 'orders-nats', members: caseBMembers(variant), now: CASE_B_NOW, quorum: null });
  const run = (variant: Parameters<typeof caseBMembers>[0]) => evaluate('cluster', config, { derived: merged(variant), now: CASE_B_NOW }).filter((hit) => /^cluster\.(member|quorum)/.test(hit.ruleKey));

  it('case (b): two members read late while their peers still see them keep the quorum', () => {
    const cluster = merged('late');
    expect(cluster.health).toMatchObject({ size: 3, up: 3, quorum: 2, hasQuorum: true, down: 0, unread: 2 });
    expect(clusterStatus(cluster)).toBe('UP');
    expect(cluster.members.filter((member) => !member.fresh).map((member) => [member.name, member.reach, member.seenByPeers, member.down])).toEqual(CASE_B_STALE.map((name) => [name, 'late', true, false]));
    const hits = run('late');
    expect(keysOf(hits)).toEqual(['cluster.member.unreadable:INFO', 'cluster.member.unreadable:INFO']);
    expect(hits.map((hit) => hit.params.why)).toEqual(['msg:rule.cluster.member.unreadable.why.peers', 'msg:rule.cluster.member.unreadable.why.peers']);
  });

  it('reads late members without a peer view as unread, not down', () => {
    const cluster = merged('plain');
    expect(cluster.health).toMatchObject({ up: 1, hasQuorum: true, down: 0, unread: 2 });
    expect(clusterStatus(cluster)).toBe('DEGRADED');
    const hits = run('plain');
    expect(keysOf(hits)).toEqual(['cluster.member.unreadable:WARN', 'cluster.member.unreadable:WARN']);
    expect(hits[0].params.why).toBe('msg:rule.cluster.member.unreadable.why.late');
  });

  it('calls members down and the quorum lost when the peers agree they are gone', () => {
    const cluster = merged('gone');
    expect(cluster.health).toMatchObject({ hasQuorum: false, down: 2 });
    const hits = run('gone');
    expect(keysOf(hits).sort()).toEqual(['cluster.member.down:CRIT', 'cluster.member.down:CRIT', 'cluster.quorum.lost:CRIT']);
    expect(hits.find((hit) => hit.ruleKey === 'cluster.member.down')?.params.basis).toBe('msg:rule.cluster.member.down.basis.peers');
    expect(hits.find((hit) => hit.ruleKey === 'cluster.quorum.lost')?.params).toMatchObject({ up: 1, down: 2, quorum: 2, size: 3 });
  });

  it('does not open a lost quorum from one bad read', () => {
    expect(confirmsAt('cluster.quorum.lost', [true], 10 * SEC)).toBeNull();
    expect(confirmsAt('cluster.quorum.lost', [true, false, true, false], 10 * SEC)).toBeNull();
    expect(confirmsAt('cluster.quorum.lost', repeat(true, 7), 10 * SEC)).toBe(6);
    expect(confirmsAt('cluster.member.unreadable', repeat(true, 30), 10 * SEC)).toBeNull();
    expect(confirmsAt('cluster.member.unreadable', repeat(true, 31), 10 * SEC)).toBe(30);
  });
});

describe('cluster collection after a restart', () => {
  it('waits for every member of a cluster to be read once before reading the cluster', () => {
    const resources = [
      { id: 'c1', kind: 'cluster', clusterId: null },
      { id: 'n1', kind: 'nats', clusterId: 'c1' },
      { id: 'n2', kind: 'nats', clusterId: 'c1' },
      { id: 'c2', kind: 'cluster', clusterId: null },
      { id: 'r1', kind: 'redis', clusterId: 'c2' },
      { id: 'solo', kind: 'nats', clusterId: null },
    ];
    expect([...clustersAwaitingMembers(resources, (id) => id === 'n1')].sort()).toEqual(['c1', 'c2']);
    expect([...clustersAwaitingMembers(resources, (id) => id !== 'n2')]).toEqual(['c1']);
    expect(clustersAwaitingMembers(resources, () => true).size).toBe(0);
  });
});
