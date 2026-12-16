import type { Assertion } from '@/core/checks/model';
import type { MemberKind } from '@/core/resources/kinds';
import { contractSteps } from './openapi';
import type { HttpStep, LoadSettings, ProtocolStep, ScenarioInput, ScenarioType, TestStep } from './model';
import { GUARDRAIL_DEFAULT, LOAD_DEFAULT, isLoadType, settingsSchema } from './model';
import type { RiskLevel } from './risk';
import { defaultTarget, scenarioRisk } from './risk';

export const PROTOCOL_KINDS = ['nats', 'redis', 'postgres', 'clickhouse'] as const;
export type ProtocolKind = (typeof PROTOCOL_KINDS)[number];
export const MAX_KEY_ENDPOINTS = 5;
export const TEST_SUBJECT_PREFIX = '_wizmoni.test';

export function isProtocolKind(kind: string): kind is ProtocolKind {
  return (PROTOCOL_KINDS as readonly string[]).includes(kind);
}

export interface KeyEndpoint {
  name: string;
  path: string;
  method: 'GET' | 'HEAD';
  expect: string;
}

export interface HttpFacts {
  base: string;
  health: { path: string; method: 'GET' | 'HEAD'; expect: string; contains: string } | null;
  auth: boolean;
  endpoints: KeyEndpoint[];
  openapi: { url: string; doc: unknown } | null;
  latencyMs: number | null;
  errorPct: number | null;
}

export interface TestFacts {
  resource: { id: string; name: string; kind: MemberKind };
  http: HttpFacts | null;
}

export interface Proposal {
  type: ScenarioType;
  reasonKey: string;
  level: RiskLevel;
  input: ScenarioInput;
}

export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function pathOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || '/';
  } catch {
    return '/';
  }
}

function statusAssertion(expect: string): Assertion {
  return { target: 'status', path: '', op: 'equals', value: expect.trim() || '200-399' };
}

function latencyAssertion(latencyMs: number | null): Assertion[] {
  return latencyMs ? [{ target: 'latency', path: '', op: 'below', value: String(latencyMs) }] : [];
}

function httpStep(name: string, path: string, method: 'GET' | 'HEAD', assertions: Assertion[], auth: boolean): HttpStep {
  return {
    kind: 'http',
    name: name.slice(0, 80),
    method,
    url: `{{base}}${path.startsWith('/') ? path : `/${path}`}`,
    headers: [],
    body: '',
    auth: auth ? 'resource' : 'none',
    assertions,
    compare: null,
    contract: null,
  };
}

export function keySteps(http: HttpFacts): HttpStep[] {
  const steps: HttpStep[] = [];
  const seen = new Set<string>();
  if (http.health) {
    const assertions = [statusAssertion(http.health.expect), ...latencyAssertion(http.latencyMs)];
    if (http.health.contains) assertions.push({ target: 'body', path: '', op: 'contains', value: http.health.contains });
    steps.push(httpStep('health', http.health.path, http.health.method, assertions, http.auth));
    seen.add(`${http.health.method} ${http.health.path}`);
  }
  for (const endpoint of http.endpoints) {
    if (steps.length > MAX_KEY_ENDPOINTS) break;
    const key = `${endpoint.method} ${endpoint.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push(httpStep(endpoint.name || endpoint.path, endpoint.path, endpoint.method, [statusAssertion(endpoint.expect), ...latencyAssertion(http.latencyMs)], http.auth));
  }
  return steps;
}

export function protocolSteps(kind: ProtocolKind): ProtocolStep[] {
  const step = (name: string, op: ProtocolStep['op'], extra: Partial<ProtocolStep> = {}): ProtocolStep => ({ kind: 'protocol', name, op, subject: '', query: '', key: '', assertions: [], ...extra });
  switch (kind) {
    case 'nats':
      return [step('connect', 'connect'), step('round trip', 'ping'), step('publish and receive', 'pubsub', { subject: `${TEST_SUBJECT_PREFIX}.{{run}}` })];
    case 'redis':
      return [step('round trip', 'ping'), step('server info', 'info'), step('key count', 'query', { query: 'DBSIZE' })];
    case 'postgres':
      return [step('connect', 'connect'), step('select', 'query', { query: 'SELECT 1' }), step('server version', 'info')];
    case 'clickhouse':
      return [step('round trip', 'ping'), step('select', 'query', { query: 'SELECT 1' }), step('server version', 'info')];
  }
}

export function loadDefaults(type: ScenarioType, http: HttpFacts | null): LoadSettings {
  const thresholds = { p95Ms: http?.latencyMs ?? null, errorPct: http?.errorPct ?? LOAD_DEFAULT.thresholds.errorPct };
  switch (type) {
    case 'spike':
      return { ...LOAD_DEFAULT, rps: 10, spikeRps: 100, spikeSec: 20, durationSec: 120, rampSec: 0, thresholds };
    case 'soak':
      return { ...LOAD_DEFAULT, rps: 10, durationSec: 1800, rampSec: 30, thresholds };
    case 'stress':
      return { ...LOAD_DEFAULT, rps: 200, stepRps: 20, stepSec: 30, rampSec: 0, durationSec: 300, thresholds };
    default:
      return { ...LOAD_DEFAULT, thresholds };
  }
}

function scenario(facts: TestFacts, type: ScenarioType, steps: TestStep[], base: string, load?: LoadSettings): ScenarioInput {
  const risk = scenarioRisk(type, steps);
  const settings = settingsSchema.parse({ baseUrl: base });
  return {
    name: `${facts.resource.name} ${type}`.slice(0, 120),
    resourceId: facts.resource.id,
    type,
    target: defaultTarget(risk.level),
    steps,
    settings: { ...settings, load: load ?? settings.load, guardrails: { ...GUARDRAIL_DEFAULT } },
    secrets: [],
    schedule: { cron: '', timeZone: 'UTC', enabled: false },
  };
}

function proposal(input: ScenarioInput, reasonKey: string): Proposal {
  return { type: input.type, reasonKey, level: scenarioRisk(input.type, input.steps).level, input };
}

export function proposeScenarios(facts: TestFacts): Proposal[] {
  const out: Proposal[] = [];
  const http = facts.http;
  if (http) {
    const steps = keySteps(http);
    if (steps.length) {
      out.push(proposal(scenario(facts, 'smoke', steps, http.base), 'tests.reason.smoke'));
      const regression = steps.filter((step) => step.method === 'GET').map((step) => ({ ...step, compare: { headers: ['content-type'], values: [], ignore: [] } }));
      if (regression.length) out.push(proposal(scenario(facts, 'regression', regression, http.base), 'tests.reason.regression'));
    }
    if (http.openapi) {
      const contract = contractSteps(http.openapi.doc, http.openapi.url).map((step) => ({ ...step, auth: http.auth ? ('resource' as const) : ('none' as const) }));
      if (contract.length) out.push(proposal(scenario(facts, 'contract', contract, http.base), 'tests.reason.contract'));
    }
    const target = steps[0];
    if (target) {
      for (const type of ['load', 'spike', 'soak', 'stress'] as const) {
        out.push(proposal(scenario(facts, type, [{ ...target, assertions: [statusAssertion(http.health?.expect ?? '200-399')] }], http.base, loadDefaults(type, http)), `tests.reason.${type}`));
      }
    }
  }
  if (isProtocolKind(facts.resource.kind)) out.push(proposal(scenario(facts, 'protocol', protocolSteps(facts.resource.kind), ''), `tests.reason.protocol.${facts.resource.kind}`));
  return out;
}

export function proposalTypes(facts: TestFacts): ScenarioType[] {
  return proposeScenarios(facts).map((item) => item.type);
}

export function blankScenario(type: ScenarioType, resource: { id: string; name: string } | null, base: string): ScenarioInput {
  const settings = settingsSchema.parse({ baseUrl: base });
  const request = httpStep('request', '/', 'GET', [statusAssertion('200-399')], false);
  const origin = originOf(base);
  const contract = type === 'contract' && origin ? { spec: `${base.replace(/\/+$/, '')}/openapi.json`, method: 'get', path: '/' } : null;
  const steps: TestStep[] = type === 'protocol' ? [{ kind: 'protocol', name: 'round trip', op: 'ping', subject: '', query: '', key: '', assertions: [] }] : [{ ...request, contract }];
  return {
    name: resource ? `${resource.name} ${type}`.slice(0, 120) : type,
    resourceId: resource?.id ?? null,
    type,
    target: defaultTarget(scenarioRisk(type, steps).level),
    steps,
    settings: isLoadType(type) ? { ...settings, load: loadDefaults(type, null) } : settings,
    secrets: [],
    schedule: { cron: '', timeZone: 'UTC', enabled: false },
  };
}
