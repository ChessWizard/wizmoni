import { describe, expect, it } from 'vitest';
import type { SandboxService, SandboxSpec } from '@/core/agent/sandbox';
import { envFileText, parseEnvFile, parseSandboxEvent, refuseSandboxJob, sandboxRunArgs, specFingerprint } from '@/core/agent/sandbox';
import { DEFAULT_STATUS, evaluateHttp, evaluateProtocol, failureOf } from '@/core/tests/assertions';
import { baselineOf, diffObservation, extendBaseline, jsonShape, observe, pathIgnored, shapeSample } from '@/core/tests/baseline';
import type { HttpFacts, TestFacts } from '@/core/tests/generate';
import { blankScenario, keySteps, loadDefaults, proposeScenarios, protocolSteps } from '@/core/tests/generate';
import type { LoadDeps } from '@/core/tests/load';
import { breach, breakingRate, capStages, loadStages, loadSummaryOf, loadTotals, loadVerdict, peakRate, plannedRequests, rateAt, runLoad, stagesDuration } from '@/core/tests/load';
import type { CompareSettings, HttpStep, LoadPoint, Observation, ProtocolStep, ScenarioSettings, StepResult } from '@/core/tests/model';
import { GUARDRAIL_DEFAULT, LOAD_DEFAULT, MAX_LOGS, SCENARIO_TYPES, appendLogs, checkSteps, pendingSteps, scenarioInputSchema, settingsSchema, stepVerdict, summarise } from '@/core/tests/model';
import { contractSteps, operationsOf, responseSchema, validateSchema } from '@/core/tests/openapi';
import { EXISTING_CAPS, SANDBOX_CAPS, defaultTarget, effectiveCaps, gateRun, scenarioRisk, scheduleAllowed } from '@/core/tests/risk';
import type { AgentFacts } from '@/core/tests/sandbox';
import { checkSpec, draftSandbox, memoryMbOf, officialImage, placeholdersOf, refuseJob, sandboxJob, sandboxReadiness, sandboxTimeout, secretsUsed, serviceName, versionTag } from '@/core/tests/sandbox';

const ORDERS_DOC = {
  openapi: '3.0.3',
  servers: [{ url: 'https://orders.example.com/v1' }],
  paths: {
    '/orders': {
      get: {
        operationId: 'listOrders',
        parameters: [{ name: 'limit', in: 'query', required: true, example: 5 }],
        responses: { '200': { content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderList' } } } } },
      },
      post: { operationId: 'createOrder', responses: { '201': { description: 'created' } } },
    },
    '/orders/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', example: 'ord-1' } }],
      get: { operationId: 'getOrder', responses: { '2XX': { content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } }, default: { description: 'error' } } },
    },
    '/reports/{day}': { get: { operationId: 'report', parameters: [{ name: 'day', in: 'path', required: true }], responses: { '200': { description: 'ok' } } } },
  },
  components: {
    schemas: {
      Order: {
        type: 'object',
        required: ['id', 'state', 'total'],
        additionalProperties: false,
        properties: { id: { type: 'string' }, state: { type: 'string', enum: ['open', 'paid'] }, total: { type: 'number', minimum: 0 }, note: { type: 'string', nullable: true } },
      },
      OrderList: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { $ref: '#/components/schemas/Order' } } } },
    },
  },
};

function apiFacts(overrides: Partial<HttpFacts> = {}): TestFacts {
  return {
    resource: { id: 'res1', name: 'orders-api', kind: 'api' },
    http: {
      base: 'https://orders.example.com',
      health: { path: '/healthz', method: 'GET', expect: '200', contains: 'ok' },
      auth: true,
      endpoints: [
        { name: 'list orders', path: '/v1/orders?limit=1', method: 'GET', expect: '200' },
        { name: 'list orders again', path: '/v1/orders?limit=1', method: 'GET', expect: '200' },
        { name: 'head', path: '/v1/ping', method: 'HEAD', expect: '204' },
      ],
      openapi: { url: 'https://orders.example.com/openapi.json', doc: ORDERS_DOC },
      latencyMs: 450,
      errorPct: 0.5,
      ...overrides,
    },
  };
}

function httpStep(overrides: Partial<HttpStep> = {}): HttpStep {
  return { kind: 'http', name: 'orders', method: 'GET', url: '{{base}}/orders', headers: [], body: '', auth: 'none', assertions: [], compare: null, contract: null, ...overrides };
}

function protocolStep(overrides: Partial<ProtocolStep> = {}): ProtocolStep {
  return { kind: 'protocol', name: 'ping', op: 'ping', subject: '', query: '', key: '', assertions: [], ...overrides };
}

function settings(overrides: Partial<ScenarioSettings> = {}): ScenarioSettings {
  return { ...settingsSchema.parse({ baseUrl: 'https://orders.example.com' }), ...overrides };
}

function service(overrides: Partial<SandboxService> = {}): SandboxService {
  return { name: 'orders-api', role: 'primary', kind: 'api', image: 'registry.example.com/orders-api:1.4.2', ports: [8080], env: [], args: [], memoryMb: 512, ready: { port: 8080, path: '/healthz' }, ...overrides };
}

function spec(services: SandboxService[] = [service()]): SandboxSpec {
  return { name: 'orders-api', services };
}

function point(at: number, sent: number, failed: number, p95: number | null): LoadPoint {
  return { at, sent, ok: sent - failed, failed, p50: p95, p95, p99: p95 };
}

const COMPARE: CompareSettings = { headers: ['content-type'], values: ['$.state'], ignore: [] };

describe('proposals from a scan', () => {
  it('proposes smoke, regression, contract and the four load profiles for an API', () => {
    const proposals = proposeScenarios(apiFacts());
    expect(proposals.map((item) => item.type)).toEqual(['smoke', 'regression', 'contract', 'load', 'spike', 'soak', 'stress']);
    const smoke = proposals[0];
    expect(smoke.reasonKey).toBe('tests.reason.smoke');
    expect(smoke.level).toBe('read-only');
    expect(smoke.input.target).toBe('existing');
    expect(smoke.input.settings.baseUrl).toBe('https://orders.example.com');
    expect(smoke.input.steps.map((step) => (step.kind === 'http' ? `${step.method} ${step.url}` : step.op))).toEqual(['GET {{base}}/healthz', 'GET {{base}}/v1/orders?limit=1', 'HEAD {{base}}/v1/ping']);
    const health = smoke.input.steps[0] as HttpStep;
    expect(health.auth).toBe('resource');
    expect(health.assertions).toEqual([
      { target: 'status', path: '', op: 'equals', value: '200' },
      { target: 'latency', path: '', op: 'below', value: '450' },
      { target: 'body', path: '', op: 'contains', value: 'ok' },
    ]);
    const regression = proposals[1];
    expect(regression.input.steps.every((step) => step.kind === 'http' && step.method === 'GET' && step.compare !== null)).toBe(true);
    expect(regression.input.steps).toHaveLength(2);
  });

  it('turns the OpenAPI document into contract steps it can fill in', () => {
    const contract = proposeScenarios(apiFacts()).find((item) => item.type === 'contract');
    const steps = contract?.input.steps as HttpStep[];
    expect(steps.map((step) => step.url)).toEqual(['{{base}}/v1/orders?limit=5', '{{base}}/v1/orders/ord-1']);
    expect(steps[1].contract).toEqual({ spec: 'https://orders.example.com/openapi.json', method: 'get', path: '/orders/{id}' });
    expect(steps[1].assertions[0].value).toBe('2xx');
    expect(steps.every((step) => step.auth === 'resource')).toBe(true);
  });

  it('sizes the load profiles from what was measured and sends them to the sandbox by default', () => {
    const proposals = proposeScenarios(apiFacts());
    for (const type of ['load', 'spike', 'soak', 'stress'] as const) {
      const proposal = proposals.find((item) => item.type === type);
      expect(proposal?.level).toBe('load');
      expect(proposal?.input.target).toBe('sandbox');
      expect(proposal?.input.settings.load.thresholds).toEqual({ p95Ms: 450, errorPct: 0.5 });
      expect(proposal?.input.settings.guardrails).toEqual(GUARDRAIL_DEFAULT);
      expect(proposal?.input.steps).toHaveLength(1);
    }
    expect(loadDefaults('stress', null)).toMatchObject({ rps: 200, stepRps: 20, stepSec: 30 });
    expect(loadDefaults('soak', null)).toMatchObject({ rps: 10, durationSec: 1800, rampSec: 30, thresholds: { p95Ms: null, errorPct: 1 } });
    expect(loadDefaults('spike', null)).toMatchObject({ spikeRps: 100, spikeSec: 20, durationSec: 120 });
  });

  it('proposes only what it has facts for', () => {
    expect(proposeScenarios(apiFacts({ openapi: null })).map((item) => item.type)).not.toContain('contract');
    expect(proposeScenarios(apiFacts({ health: null, endpoints: [], openapi: null }))).toEqual([]);
    const posts = keySteps({ ...apiFacts().http!, health: null, endpoints: [] });
    expect(posts).toEqual([]);
  });

  it.each(['nats', 'redis', 'postgres', 'clickhouse'] as const)('proposes read-only protocol checks for %s', (kind) => {
    const proposals = proposeScenarios({ resource: { id: 'r', name: `orders-${kind}`, kind }, http: null });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ type: 'protocol', reasonKey: `tests.reason.protocol.${kind}`, level: 'read-only' });
    expect(proposals[0].input.steps.every((step) => step.kind === 'protocol' && step.op !== 'write')).toBe(true);
    expect(checkSteps('protocol', proposals[0].input.steps, proposals[0].input.settings)).toBeNull();
  });

  it('keeps NATS test traffic on a per-run test subject', () => {
    expect(protocolSteps('nats').find((step) => step.op === 'pubsub')?.subject).toBe('_wizmoni.test.{{run}}');
  });

  it.each(SCENARIO_TYPES.map((type) => [type]))('starts a valid blank %s scenario', (type) => {
    const input = blankScenario(type, { id: 'res1', name: 'orders-api' }, 'https://orders.example.com');
    const parsed = scenarioInputSchema.safeParse(input);
    expect(parsed.success).toBe(true);
    expect(checkSteps(type, input.steps, input.settings)).toBeNull();
    expect(input.target).toBe(['load', 'spike', 'soak', 'stress'].includes(type) ? 'sandbox' : 'existing');
  });
});

describe('checks on an answer', () => {
  const answer = { status: 201, headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"state":"open","items":[{"id":1}],"total":12.5}', ms: 123.6 };

  it('reads status ranges, lists and classes', () => {
    const outcomes = evaluateHttp(
      [
        { target: 'status', path: '', op: 'equals', value: '200-299' },
        { target: 'status', path: '', op: 'equals', value: '200, 204' },
        { target: 'status', path: '', op: 'equals', value: '2xx' },
        { target: 'status', path: '', op: 'notEquals', value: '5xx' },
      ],
      answer,
    );
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, false, true, true]);
    expect(outcomes[1].actual).toBe('201');
  });

  it('checks latency, body, JSON paths and headers', () => {
    const outcomes = evaluateHttp(
      [
        { target: 'latency', path: '', op: 'below', value: '200' },
        { target: 'body', path: '', op: 'contains', value: '"state":"open"' },
        { target: 'json', path: '$.items[0].id', op: 'equals', value: '1' },
        { target: 'json', path: '$.missing', op: 'exists', value: '' },
        { target: 'header', path: 'Content-Type', op: 'contains', value: 'json' },
        { target: 'body', path: '', op: 'matches', value: '^\\{"state"' },
      ],
      answer,
    );
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true, true, false, true, true]);
    expect(outcomes[0].actual).toBe('124');
    expect(outcomes[3].actual).toBe('(missing)');
    expect(failureOf(outcomes)).toMatch(/^Expected .*missing.*, got \(missing\)$/);
  });

  it('expects a successful status when a step has no checks', () => {
    expect(evaluateHttp([], { ...answer, status: 503 })).toEqual([expect.objectContaining({ ok: false, actual: '503' })]);
    expect(evaluateHttp([], answer)[0].ok).toBe(true);
    expect(DEFAULT_STATUS.value).toBe('200-399');
  });

  it('checks protocol answers by latency, count and text', () => {
    const outcomes = evaluateProtocol(
      [
        { target: 'latency', path: '', op: 'below', value: '50' },
        { target: 'count', path: '', op: 'above', value: '0' },
        { target: 'body', path: '', op: 'contains', value: '7.2' },
      ],
      { ms: 12.2, value: '7.2.4', count: 3 },
    );
    expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, true, true]);
    expect(evaluateProtocol([{ target: 'count', path: '', op: 'above', value: '0' }], { ms: 1, value: '', count: null })[0]).toMatchObject({ ok: false, actual: '(missing)' });
    expect(evaluateProtocol([], { ms: 1, value: 'x', count: null })).toEqual([]);
  });
});

describe('the baseline', () => {
  const first = observe({ status: 200, headers: { 'content-type': 'application/json', date: 'Tue, 15 Dec 2026 10:00:00 GMT' }, body: '{"id":"ord-1","state":"open","total":10,"updatedAt":"2026-12-15T10:00:00Z","lines":[{"sku":"A","qty":1}]}' }, { headers: ['content-type', 'date'], values: ['$.state'] });

  it('keeps types, chosen headers and chosen values, never the answer', () => {
    expect(first.status).toBe(200);
    expect(first.headers).toEqual({ 'content-type': 'application/json', date: 'Tue, 15 Dec 2026 10:00:00 GMT' });
    expect(first.values).toEqual({ '$.state': 'open' });
    expect(first.shape).toEqual(jsonShape({ id: '', state: '', total: 0, updatedAt: '', lines: [{ sku: '', qty: 0 }] }));
    expect(JSON.stringify(first)).not.toContain('ord-1');
    expect(shapeSample(first.shape)).toEqual({ id: '', state: '', total: 0, updatedAt: '', lines: [{ sku: '', qty: 0 }] });
  });

  it('ignores volatile values and headers and reports real changes', () => {
    const same = observe({ status: 200, headers: { 'content-type': 'application/json; charset=utf-8', date: 'Wed, 16 Dec 2026 11:00:00 GMT' }, body: '{"id":"ord-9","state":"open","total":99,"updatedAt":null,"lines":[]}' }, { headers: ['content-type', 'date'], values: ['$.state'] });
    expect(diffObservation(first, same, { ...COMPARE, headers: ['content-type', 'date'] })).toEqual([]);
    const changed = observe({ status: 200, headers: { 'content-type': 'text/html' }, body: '{"id":5,"state":"paid","amount":10,"lines":[{"sku":"A","qty":"1"}]}' }, { headers: ['content-type'], values: ['$.state'] });
    const diff = diffObservation(first, changed, COMPARE);
    expect(diff.map((entry) => [entry.kind, entry.path, entry.breaking])).toEqual([
      ['header', 'content-type', true],
      ['type', '$.id', true],
      ['missing', '$.total', true],
      ['missing', '$.updatedAt', true],
      ['type', '$.lines[].qty', true],
      ['added', '$.amount', false],
      ['value', '$.state', true],
    ]);
    expect(diffObservation(first, { ...first, status: 500 }, COMPARE)[0]).toMatchObject({ kind: 'status', expected: '200', actual: '500', breaking: true });
    expect(diffObservation(first, { ...first, shape: null }, COMPARE)).toEqual([expect.objectContaining({ kind: 'type', path: '$', actual: 'not JSON' })]);
  });

  it('leaves out the paths you ignore', () => {
    const changed = observe({ status: 200, headers: {}, body: '{"id":"x","state":"open","total":"10","updatedAt":"x","lines":[{"sku":1,"qty":1}]}' }, { headers: [], values: [] });
    expect(diffObservation(first, changed, { headers: [], values: [], ignore: ['$.total', '$.lines[].sku'] })).toEqual([]);
    expect(pathIgnored('$.lines[].sku', ['$.lines[*].sku'])).toBe(true);
    expect(pathIgnored('$.a.b.traceId', ['$.**.traceId'])).toBe(true);
    expect(pathIgnored('$.a.etag', ['$.*.etag'])).toBe(true);
    expect(pathIgnored('$.a.b.etag', ['$.*.etag'])).toBe(false);
    expect(pathIgnored('$.state', ['$.total'])).toBe(false);
  });

  it('fills in a value path added later, once', () => {
    const current: Observation = { ...first, values: { '$.state': 'open', '$.currency': 'EUR' } };
    const extended = extendBaseline(first, current, { ...COMPARE, values: ['$.state', '$.currency'] });
    expect(extended.values).toEqual({ '$.state': 'open', '$.currency': 'EUR' });
    expect(extendBaseline(extended, current, { ...COMPARE, values: ['$.state', '$.currency'] })).toBe(extended);
  });

  it('reads a stored baseline and refuses anything else', () => {
    expect(baselineOf({ at: 1, steps: { 'GET {{base}}/orders': first } })?.steps['GET {{base}}/orders'].status).toBe(200);
    expect(baselineOf(null)).toBeNull();
    expect(baselineOf({ steps: {} })).toBeNull();
  });
});

describe('the OpenAPI contract', () => {
  it('lists operations with shared parameters', () => {
    const operations = operationsOf(ORDERS_DOC);
    expect(operations.map((operation) => `${operation.method} ${operation.path}`)).toEqual(['get /orders', 'post /orders', 'get /orders/{id}', 'get /reports/{day}']);
    expect(operations[2].params).toEqual([{ name: 'id', in: 'path', required: true, example: 'ord-1' }]);
  });

  it('finds the declared answer by exact status, range or default', () => {
    expect(responseSchema(ORDERS_DOC, 'GET', '/orders', 200).declared).toBe(true);
    expect(responseSchema(ORDERS_DOC, 'get', '/orders', 404)).toEqual({ declared: false, schema: null });
    expect(responseSchema(ORDERS_DOC, 'get', '/orders/{id}', 204).declared).toBe(true);
    expect(responseSchema(ORDERS_DOC, 'get', '/orders/{id}', 500)).toEqual({ declared: true, schema: null });
  });

  it('validates an answer against the schema', () => {
    const schema = responseSchema(ORDERS_DOC, 'get', '/orders', 200).schema;
    expect(validateSchema(schema, { items: [{ id: 'a', state: 'open', total: 3, note: null }] }, ORDERS_DOC)).toEqual([]);
    const issues = validateSchema(schema, { items: [{ id: 1, state: 'lost', total: -1, extra: true }] }, ORDERS_DOC);
    expect(issues.map((issue) => `${issue.path} ${issue.message}`)).toEqual([
      '$.items[0].id is integer but should be string',
      '$.items[0].state is not one of the allowed values',
      '$.items[0].total is below 0',
      '$.items[0].extra is not allowed',
    ]);
    expect(validateSchema(schema, { items: [{ id: 'a', state: 'open' }] }, ORDERS_DOC)).toEqual([{ path: '$.items[0].total', message: 'is required but missing' }]);
  });

  it('checks only structure when it sees a shape instead of the answer', () => {
    const schema = responseSchema(ORDERS_DOC, 'get', '/orders/{id}', 200).schema;
    expect(validateSchema(schema, { id: '', state: '', total: 0 }, ORDERS_DOC, { structural: true })).toEqual([]);
    expect(validateSchema(schema, { id: '', state: '' }, ORDERS_DOC, { structural: true })).toEqual([{ path: '$.total', message: 'is required but missing' }]);
  });

  it('builds GET steps only where every required parameter has an example', () => {
    const steps = contractSteps(ORDERS_DOC, 'https://orders.example.com/openapi.json');
    expect(steps.map((step) => step.name)).toEqual(['listOrders', 'getOrder']);
    expect(contractSteps(ORDERS_DOC, 'x', 1)).toHaveLength(1);
    expect(contractSteps({ swagger: '2.0', basePath: '/api', paths: { '/health': { get: { responses: { '200': {} } } } } }, 'x')[0].url).toBe('{{base}}/api/health');
  });
});

describe('risk and the gate before a run', () => {
  const rails = GUARDRAIL_DEFAULT;
  const base = { level: 'load' as const, target: 'existing' as const, confirm: 'orders-api', expected: 'orders-api', guardrails: rails, hasSandbox: false, canConfigure: true, scheduled: false };

  it('rates scenarios by type and by what their steps do', () => {
    expect(scenarioRisk('smoke', [httpStep()])).toEqual({ level: 'read-only', reasons: [] });
    expect(scenarioRisk('smoke', [httpStep({ method: 'POST' })])).toEqual({ level: 'writes', reasons: ['writes'] });
    expect(scenarioRisk('protocol', [protocolStep({ op: 'write' })]).level).toBe('writes');
    expect(scenarioRisk('stress', [httpStep({ method: 'DELETE' })])).toEqual({ level: 'load', reasons: ['load', 'writes'] });
    expect(defaultTarget('read-only')).toBe('existing');
    expect(defaultTarget('writes')).toBe('sandbox');
  });

  it('lets read-only runs through and asks risky ones for the role, the name and sane limits', () => {
    expect(gateRun({ ...base, level: 'read-only', confirm: '', canConfigure: false })).toBeNull();
    expect(gateRun(base)).toBeNull();
    expect(gateRun({ ...base, scheduled: true })).toBe('tests.error.scheduleRisky');
    expect(gateRun({ ...base, canConfigure: false })).toBe('tests.error.riskyRole');
    expect(gateRun({ ...base, confirm: 'orders' })).toBe('tests.error.confirm');
    expect(gateRun({ ...base, confirm: '  orders-api ' })).toBeNull();
    expect(gateRun({ ...base, guardrails: { ...rails, maxRps: 201 } })).toBe('tests.error.capRate');
    expect(gateRun({ ...base, guardrails: { ...rails, maxDurationSec: 901 } })).toBe('tests.error.capDuration');
    expect(gateRun({ ...base, guardrails: { ...rails, abortErrorPct: 25 } })).toBe('tests.error.capErrors');
    expect(gateRun({ ...base, guardrails: { ...rails, abortP95Ms: 31_000 } })).toBe('tests.error.capLatency');
  });

  it('runs anything in a sandbox once there is one', () => {
    expect(gateRun({ ...base, target: 'sandbox', confirm: '', canConfigure: false, scheduled: true })).toBe('tests.error.noSandbox');
    expect(gateRun({ ...base, target: 'sandbox', confirm: '', canConfigure: false, scheduled: true, hasSandbox: true })).toBeNull();
  });

  it('schedules only what cannot hurt the existing system', () => {
    expect(scheduleAllowed('read-only', 'existing')).toBe(true);
    expect(scheduleAllowed('writes', 'existing')).toBe(false);
    expect(scheduleAllowed('load', 'sandbox')).toBe(true);
  });

  it('caps the profile harder on the existing system', () => {
    expect(effectiveCaps('existing', { ...rails, maxRps: 5000, maxDurationSec: 7200 })).toEqual({ maxRps: EXISTING_CAPS.maxRps, maxDurationSec: EXISTING_CAPS.maxDurationSec });
    expect(effectiveCaps('sandbox', { ...rails, maxRps: 5000, maxDurationSec: 7200 })).toEqual(SANDBOX_CAPS);
    expect(effectiveCaps('existing', rails)).toEqual({ maxRps: 50, maxDurationSec: 600 });
  });
});

describe('load profiles', () => {
  it('shapes each type', () => {
    expect(loadStages('load', { ...LOAD_DEFAULT, rps: 20, rampSec: 10, durationSec: 60 })).toEqual([
      { fromSec: 0, toSec: 10, fromRps: 0, toRps: 20 },
      { fromSec: 10, toSec: 70, fromRps: 20, toRps: 20 },
    ]);
    expect(loadStages('spike', { ...LOAD_DEFAULT, rps: 10, spikeRps: 100, spikeSec: 20, durationSec: 120 })).toEqual([
      { fromSec: 0, toSec: 50, fromRps: 10, toRps: 10 },
      { fromSec: 50, toSec: 70, fromRps: 100, toRps: 100 },
      { fromSec: 70, toSec: 120, fromRps: 10, toRps: 10 },
    ]);
    const stress = loadStages('stress', { ...LOAD_DEFAULT, rps: 50, stepRps: 20, stepSec: 30 });
    expect(stress.map((stage) => stage.toRps)).toEqual([20, 40, 50]);
    expect(stagesDuration(stress)).toBe(90);
    expect(peakRate(stress)).toBe(50);
  });

  it('cuts a profile to the caps, mid-ramp included', () => {
    const stages = capStages([{ fromSec: 0, toSec: 100, fromRps: 0, toRps: 400 }, { fromSec: 100, toSec: 200, fromRps: 400, toRps: 400 }], { maxRps: 200, maxDurationSec: 50 });
    expect(stages).toEqual([{ fromSec: 0, toSec: 50, fromRps: 0, toRps: 200 }]);
    expect(rateAt(stages, 25)).toBe(100);
    expect(rateAt(stages, 50)).toBe(0);
    expect(plannedRequests(stages)).toBe(5000);
  });

  it('reports a breach only with enough requests in the window', () => {
    const rails = { abortErrorPct: 5, abortP95Ms: 1000 };
    expect(breach([point(0, 10, 9, 10)], rails)).toBeNull();
    expect(breach([point(0, 20, 0, 10), point(1, 20, 4, 10)], rails)).toBe('error-rate');
    expect(breach([point(0, 20, 0, 1500), point(1, 20, 0, 1500)], rails)).toBe('latency');
    expect(breach([point(0, 40, 0, 100)], rails)).toBeNull();
  });

  it('finds where a stress run starts failing', () => {
    const points = [...Array.from({ length: 10 }, (_, at) => point(at, 10, 0, 100)), ...Array.from({ length: 10 }, (_, at) => point(10 + at, 20, 2, 100))];
    expect(breakingRate(points, { p95Ms: null, errorPct: 1 })).toBe(20);
    expect(breakingRate(points.slice(0, 10), { p95Ms: null, errorPct: 1 })).toBeNull();
    expect(breakingRate(points, { p95Ms: 50, errorPct: null })).toBe(10);
  });

  it('judges the totals against the thresholds', () => {
    const points = [point(0, 100, 0, 200), point(1, 100, 2, 400), point(2, 100, 0, 300)];
    const totals = loadTotals(points);
    expect(totals).toMatchObject({ requests: 300, failed: 2, errorPct: 0.67, p95: 300, peakRps: 100, durationSec: 3 });
    expect(loadVerdict(points, { p95Ms: 500, errorPct: 1 }, 'finished')).toEqual({ verdict: 'passed', broken: [] });
    expect(loadVerdict(points, { p95Ms: 250, errorPct: 0.5 }, 'finished')).toEqual({ verdict: 'failed', broken: ['p95', 'errors'] });
    expect(loadVerdict(points, { p95Ms: 250, errorPct: 0.5 }, 'error-rate').verdict).toBe('aborted');
    expect(loadVerdict([], { p95Ms: null, errorPct: 1 }, 'finished').verdict).toBe('inconclusive');
    const summary = loadSummaryOf(points, { p95Ms: 500, errorPct: 1 }, 20, 1_000);
    expect(summary).toMatchObject({ format: 'wizmoni', requests: 300, vusMax: 20, endedAt: 1_000, latencyMs: { p95: 300 } });
    expect(summary.thresholds).toEqual([
      { metric: 'http_req_duration', expression: 'p(95)<500', ok: true },
      { metric: 'http_req_failed', expression: 'rate<0.01', ok: true },
    ]);
  });
});

function clockDeps(send: LoadDeps['send'], signal = new AbortController().signal) {
  let now = 0;
  const deps: LoadDeps = {
    now: () => now,
    sleep: async (ms) => {
      now += ms;
      await Promise.resolve();
    },
    send,
    signal,
  };
  return deps;
}

describe('the load engine', () => {
  it('sends the planned rate and reports a point a second', async () => {
    const points: LoadPoint[] = [];
    const outcome = await runLoad(
      { stages: [{ fromSec: 0, toSec: 5, fromRps: 4, toRps: 4 }], concurrency: 10, expected: '200-299', rails: { abortErrorPct: 50, abortP95Ms: 10_000 }, drainMs: 10 },
      clockDeps(async () => ({ status: 200, ms: 25 })),
      (item) => points.push(item),
    );
    expect(outcome.reason).toBe('finished');
    expect(outcome.dropped).toBe(0);
    expect(outcome.points.reduce((total, item) => total + item.sent, 0)).toBe(20);
    expect(points.length).toBe(outcome.points.length);
    expect(outcome.points.every((item) => item.failed === 0 && item.p95 === 25)).toBe(true);
  });

  it('stops by itself when errors cross the guardrail', async () => {
    const outcome = await runLoad(
      { stages: [{ fromSec: 0, toSec: 60, fromRps: 30, toRps: 30 }], concurrency: 50, expected: '200', rails: { abortErrorPct: 5, abortP95Ms: 10_000 }, drainMs: 10 },
      clockDeps(async () => ({ status: 503, ms: 5 })),
      () => undefined,
    );
    expect(outcome.reason).toBe('error-rate');
    expect(outcome.points.length).toBeLessThan(5);
  });

  it('stops when asked and never queues past the concurrency', async () => {
    const controller = new AbortController();
    let now = 0;
    let sent = 0;
    const outcome = await runLoad(
      { stages: [{ fromSec: 0, toSec: 30, fromRps: 10, toRps: 10 }], concurrency: 2, expected: '200', rails: { abortErrorPct: 100, abortP95Ms: 100_000 }, drainMs: 5 },
      {
        now: () => now,
        sleep: async (ms) => {
          now += ms;
          if (now >= 3_000) controller.abort();
          await Promise.resolve();
        },
        send: () => {
          sent += 1;
          return new Promise(() => undefined);
        },
        signal: controller.signal,
      },
      () => undefined,
    );
    expect(outcome.reason).toBe('stopped');
    expect(sent).toBe(2);
    expect(outcome.dropped).toBeGreaterThanOrEqual(25);
    expect(now).toBeLessThan(5_000);
  });
});

describe('the sandbox spec', () => {
  it('names services the way Docker accepts them', () => {
    const taken = new Set<string>();
    expect(serviceName('Orders API', taken)).toBe('orders-api');
    expect(serviceName('orders api', taken)).toBe('orders-api-2');
    expect(serviceName('42', taken)).toBe('service');
  });

  it('pins official images to the measured version', () => {
    expect(versionTag('redis', '7.2.4')).toBe('7.2.4');
    expect(versionTag('postgres', 'PostgreSQL 16.3 on x86_64')).toBeNull();
    expect(versionTag('postgres', '16.3 (Debian)')).toBe('16.3');
    expect(versionTag('nats', 'v2.10.11')).toBe('2.10.11');
    expect(officialImage('clickhouse', '24.3.2.23')).toEqual({ image: 'clickhouse/clickhouse-server:24.3.2.23', pinned: true });
    expect(officialImage('redis', null)).toEqual({ image: 'redis:latest', pinned: false });
    expect(memoryMbOf('512Mi')).toBe(512);
    expect(memoryMbOf('2Gi')).toBe(2048);
    expect(memoryMbOf('64Mi')).toBe(128);
    expect(memoryMbOf('lots')).toBeNull();
  });

  it('drafts a copy without secrets and says what it assumed', () => {
    const draft = draftSandbox(
      { name: 'Orders API', kind: 'api', image: 'registry.example.com/orders-api:1.4.2', imageSource: 'deploy', args: ['--port', '8080'], env: [{ name: 'DATABASE_URL', secret: true }, { name: 'LOG_LEVEL', secret: false }], ports: [], memoryMb: null, healthPath: '/healthz', cloudRun: true, version: null, jetstream: false },
      [
        { name: 'orders-cache', kind: 'redis', version: '7.2.4', jetstream: false },
        { name: 'events', kind: 'nats', version: null, jetstream: true },
      ],
    );
    const [primary, cache, events] = draft.spec.services;
    expect(primary).toMatchObject({ name: 'orders-api', role: 'primary', ports: [8080], ready: { port: 8080, path: '/healthz' }, memoryMb: 1024 });
    expect(primary.env).toEqual([
      { name: 'PORT', value: '8080', placeholder: false },
      { name: 'DATABASE_URL', value: '', placeholder: true },
      { name: 'LOG_LEVEL', value: '', placeholder: true },
    ]);
    expect(cache).toMatchObject({ name: 'orders-cache', role: 'dependency', image: 'redis:7.2.4', ports: [6379], ready: { port: 6379, path: '' } });
    expect(events).toMatchObject({ image: 'nats:latest', args: ['--jetstream', '--http_port', '8222'] });
    expect(draft.notes.map((note) => note.key)).toEqual(['tests.sandbox.note.deployImage', 'tests.sandbox.note.secrets', 'tests.sandbox.note.port', 'tests.sandbox.note.latest']);
    expect(checkSpec(draft.spec).ok).toBe(true);
    expect(placeholdersOf(draft.spec)).toEqual(['DATABASE_URL', 'LOG_LEVEL']);
  });

  it('copies a datastore resource as itself', () => {
    const draft = draftSandbox({ name: 'orders-db', kind: 'postgres', image: null, imageSource: 'official', args: [], env: [], ports: [], memoryMb: null, healthPath: '', cloudRun: false, version: '16.3', jetstream: false }, []);
    expect(draft.spec.services).toEqual([expect.objectContaining({ role: 'primary', kind: 'postgres', image: 'postgres:16.3', env: [{ name: 'POSTGRES_HOST_AUTH_METHOD', value: 'trust', placeholder: false }] })]);
    expect(draft.notes).toEqual([]);
  });

  it('refuses specs Docker or the agent would not take', () => {
    expect(checkSpec(spec([service(), service({ name: 'second' })]))).toEqual({ ok: false, error: 'tests.error.primary' });
    expect(checkSpec(spec([service({ image: 'Orders API' })]))).toEqual({ ok: false, error: 'tests.error.image' });
    expect(checkSpec(spec([service({ ready: { port: 9090, path: '' } })]))).toEqual({ ok: false, error: 'tests.error.readyPort' });
    expect(checkSpec(spec([service({ env: [{ name: 'A', value: 'two\nlines', placeholder: false }] })]))).toEqual({ ok: false, error: 'tests.error.envValue' });
    expect(checkSpec(spec([service(), service({ name: 'orders-api', role: 'dependency' })]))).toEqual({ ok: false, error: 'tests.error.serviceName' });
  });

  it('says what keeps a machine from running a sandbox, first thing first', () => {
    const ready: AgentFacts = { online: true, version: '1.2.0', sandbox: { enabled: true, docker: { available: true, version: '27.3.1' } } };
    expect(sandboxReadiness(ready, spec())).toEqual([]);
    expect(sandboxReadiness(null, null).map((note) => note.key)).toEqual(['tests.sandbox.reason.noAgent', 'tests.sandbox.reason.noSpec']);
    expect(sandboxReadiness({ ...ready, online: false }, spec()).map((note) => note.key)).toEqual(['tests.sandbox.reason.offline']);
    expect(sandboxReadiness({ ...ready, version: '1.1.4' }, spec())).toEqual([{ key: 'tests.sandbox.reason.update', params: { version: '1.1.4' } }]);
    expect(sandboxReadiness({ ...ready, sandbox: { ...ready.sandbox, enabled: false } }, spec()).map((note) => note.key)).toEqual(['tests.sandbox.reason.optIn']);
    expect(sandboxReadiness({ ...ready, sandbox: { enabled: true, docker: { available: false, error: 'Cannot connect to the Docker daemon' } } }, spec())).toEqual([{ key: 'tests.sandbox.reason.docker', params: { error: 'Cannot connect to the Docker daemon' } }]);
    expect(sandboxReadiness(ready, { name: 'x', services: [] })).toEqual([{ key: 'tests.sandbox.reason.spec', params: { error: 'tests.error.services' } }]);
  });

  it('lists the secrets a scenario uses', () => {
    expect(secretsUsed([httpStep({ url: '{{base}}/orders?key={{ secret.API_KEY }}', headers: [{ name: 'authorization', value: 'Bearer {{secret.TOKEN}}' }], body: '{{secret.API_KEY}}' })])).toEqual(['API_KEY', 'TOKEN']);
  });
});

describe('the job sent to the agent', () => {
  const steps = [httpStep({ compare: COMPARE }), protocolStep({ op: 'pubsub', subject: '_wizmoni.test.{{run}}', key: 'k:{{run}}' })];

  it('carries the spec, the plan and a fingerprint the agent can check', () => {
    const job = sandboxJob({ runId: 'run123abc', label: 'orders-api · smoke', type: 'smoke', steps, settings: settings(), spec: spec() });
    expect(job.kind).toBe('sandbox');
    expect(job.fingerprint).toBe(specFingerprint(spec()));
    expect(job.plan.steps[0]).toMatchObject({ kind: 'http', url: '{{base}}/orders', observe: { headers: ['content-type'], values: ['$.state'] } });
    expect(job.plan.steps[1]).toMatchObject({ kind: 'protocol', service: 'orders-api', subject: '_wizmoni.test.run123abc', key: 'k:run123abc' });
    expect(job.plan.load).toBeNull();
    expect(job.timeoutMs).toBe(20 * 60_000 + 2 * 10_000);
    expect(refuseJob(job)).toBeNull();
    expect(refuseSandboxJob({ ...job, id: 'job1', fingerprint: '0000000000000000' })).toBe('fingerprint');
  });

  it('caps a load profile at the sandbox limits and keeps the run under two hours', () => {
    const load = settings({ load: { ...LOAD_DEFAULT, rps: 5000, rampSec: 0, durationSec: 7200 }, guardrails: { ...GUARDRAIL_DEFAULT, maxRps: 5000, maxDurationSec: 7200 } });
    const job = sandboxJob({ runId: 'run123abc', label: 'load', type: 'load', steps: [httpStep()], settings: load, spec: spec() });
    expect(job.plan.load?.stages).toEqual([{ fromSec: 0, toSec: 3600, fromRps: 2000, toRps: 2000 }]);
    expect(job.timeoutMs).toBe(20 * 60_000 + 3_600_000 + 10_000);
    expect(refuseJob(job)).toBeNull();
    const long = sandboxJob({ runId: 'run123abc', label: 'load', type: 'load', steps: Array.from({ length: 50 }, () => httpStep()), settings: { ...load, timeoutMs: 60_000 }, spec: spec() });
    expect(long.timeoutMs).toBe(105 * 60_000);
    expect(sandboxTimeout(long.plan)).toBe(long.timeoutMs);
    expect(refuseJob(long)).toBeNull();
  });

  it('gives a different fingerprint to a different spec', () => {
    expect(specFingerprint(spec())).toMatch(/^[0-9a-f]{16}$/);
    expect(specFingerprint(spec())).toBe(specFingerprint(spec()));
    expect(specFingerprint(spec([service({ image: 'registry.example.com/orders-api:1.4.3' })]))).not.toBe(specFingerprint(spec()));
  });

  it('isolates every container', () => {
    const args = sandboxRunArgs('run123abc', service({ env: [{ name: 'TOKEN', value: '', placeholder: true }] }), '/home/me/.wizmoni-agent/work/sandbox/run123abc/orders-api.env');
    expect(args.slice(0, 4)).toEqual(['run', '--detach', '--pull', 'missing']);
    expect(args).toEqual(expect.arrayContaining(['--network', 'wizmoni-sbx-run123abc', '--label', 'wizmoni.sandbox=run123abc', '--memory', '512m', '--pids-limit', '1024', '--security-opt', 'no-new-privileges', '--publish', '127.0.0.1::8080']));
    expect(args.at(-1)).toBe('registry.example.com/orders-api:1.4.2');
    expect(args.join(' ')).not.toContain('--privileged');
  });

  it('writes only values it has and reads them back', () => {
    const env = envFileText(
      [
        { name: 'LOG_LEVEL', value: 'debug', placeholder: false },
        { name: 'TOKEN', value: '', placeholder: true },
        { name: 'MISSING', value: '', placeholder: true },
      ],
      { TOKEN: 's3cret' },
    );
    expect(env.missing).toEqual(['MISSING']);
    expect(parseEnvFile(env.text)).toEqual({ LOG_LEVEL: 'debug', TOKEN: 's3cret' });
    expect(parseEnvFile('# comment\nexport A=1\nB = "two words"\nbad line\n1X=no\n')).toEqual({ A: '1', B: 'two words' });
  });

  it('accepts only well-formed events from the agent', () => {
    expect(parseSandboxEvent('{"t":"step","index":0,"state":"passed","ms":12,"status":200,"error":null,"assertions":[{"label":"status","ok":true,"actual":"200"}],"observation":null}')).toMatchObject({ t: 'step', index: 0, state: 'passed' });
    expect(parseSandboxEvent('{"t":"step","index":99,"state":"passed"}')).toBeNull();
    expect(parseSandboxEvent('{"t":"service","name":"orders-api","state":"exploded"}')).toBeNull();
    expect(parseSandboxEvent('{"t":"done","reason":"finished","error":null}')).toEqual({ t: 'done', reason: 'finished', error: null });
    expect(parseSandboxEvent('not json')).toBeNull();
  });
});

describe('steps, results and logs', () => {
  it('checks steps against the type and the target', () => {
    const plain = settings();
    expect(checkSteps('smoke', [httpStep()], plain)).toBeNull();
    expect(checkSteps('smoke', [httpStep()], settings({ baseUrl: '' }))).toBe('tests.error.baseUrl');
    expect(checkSteps('smoke', [httpStep({ url: 'ftp://orders' })], plain)).toBe('tests.error.url');
    expect(checkSteps('smoke', [httpStep({ assertions: [{ target: 'body', path: '', op: 'matches', value: '(' }] })], plain)).toBe('tests.error.pattern');
    expect(checkSteps('protocol', [httpStep()], plain)).toBe('tests.error.protocolOnly');
    expect(checkSteps('smoke', [protocolStep()], plain)).toBe('tests.error.httpOnly');
    expect(checkSteps('contract', [httpStep()], plain)).toBe('tests.error.contract');
    expect(checkSteps('load', [httpStep()], settings({ load: { ...LOAD_DEFAULT, step: 3 } }))).toBe('tests.error.loadStep');
  });

  it('turns step states into a verdict', () => {
    const steps = pendingSteps([httpStep(), httpStep()], () => 'GET x') as StepResult[];
    const passed = steps.map((step) => ({ ...step, state: 'passed' as const, ms: 10 }));
    expect(stepVerdict(passed, 'finished')).toBe('passed');
    expect(stepVerdict([passed[0], { ...passed[1], state: 'failed' }], 'finished')).toBe('failed');
    expect(stepVerdict(passed, 'stopped')).toBe('aborted');
    expect(stepVerdict(steps, 'not-ready')).toBe('inconclusive');
    expect(stepVerdict(steps, 'finished')).toBe('inconclusive');
    expect(summarise(passed)).toMatchObject({ passed: 2, failed: 0, skipped: 0, totalMs: 20 });
  });

  it('keeps the newest log lines', () => {
    const logs = appendLogs(Array.from({ length: MAX_LOGS }, (_, at) => ({ at, level: 'info' as const, text: `line ${at}` })), [{ at: 999, level: 'error', text: 'last' }]);
    expect(logs).toHaveLength(MAX_LOGS);
    expect(logs.at(-1)?.text).toBe('last');
    expect(logs[0].text).toBe('line 1');
  });
});
