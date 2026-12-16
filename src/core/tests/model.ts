import { z } from 'zod';
import type { AssertionOutcome } from '@/core/checks/model';
import { CHECK_METHODS, assertionSchema, validPattern } from '@/core/checks/model';
import { SANDBOX_KINDS, SANDBOX_LIMITS, SANDBOX_OPS, ENV_NAME, IMAGE_PATTERN, SERVICE_NAME } from '@/core/agent/sandbox';
import type { Verdict } from '@/core/planning/chaos';
import { VERDICTS } from '@/core/planning/chaos';

export const SCENARIO_TYPES = ['smoke', 'regression', 'contract', 'protocol', 'load', 'spike', 'soak', 'stress'] as const;
export type ScenarioType = (typeof SCENARIO_TYPES)[number];
export const LOAD_TYPES = ['load', 'spike', 'soak', 'stress'] as const;
export type LoadType = (typeof LOAD_TYPES)[number];
export const TEST_TARGETS = ['existing', 'sandbox'] as const;
export type TestTarget = (typeof TEST_TARGETS)[number];
export const TEST_TRIGGERS = ['manual', 'schedule'] as const;
export type TestTrigger = (typeof TEST_TRIGGERS)[number];
export const TEST_RUN_STATUSES = ['queued', 'running', 'completed'] as const;
export type TestRunStatus = (typeof TEST_RUN_STATUSES)[number];
export const TEST_VERDICTS = VERDICTS;
export type TestVerdict = Verdict;
export const TEST_END_REASONS = ['finished', 'stopped', 'error-rate', 'latency', 'failed-step', 'not-ready', 'agent', 'interrupted', 'error'] as const;
export type TestEndReason = (typeof TEST_END_REASONS)[number];
export const PROTOCOL_OPS = SANDBOX_OPS;
export type ProtocolOp = (typeof PROTOCOL_OPS)[number];
export const STEP_STATES = ['pending', 'running', 'passed', 'failed', 'skipped'] as const;
export type StepState = (typeof STEP_STATES)[number];
export const HTTP_AUTHS = ['none', 'resource'] as const;

export function isLoadType(type: string): type is LoadType {
  return (LOAD_TYPES as readonly string[]).includes(type);
}

const nameValueSchema = z.object({ name: z.string().trim().min(1).max(200), value: z.string().max(4000) });

export const compareSchema = z.object({
  headers: z.array(z.string().trim().toLowerCase().min(1).max(100)).max(20).default(['content-type']),
  values: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  ignore: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
});
export type CompareSettings = z.infer<typeof compareSchema>;

export const contractSchema = z.object({
  spec: z.string().trim().min(1, 'tests.error.contract').max(2000),
  method: z.string().trim().toLowerCase().min(1).max(10),
  path: z.string().trim().min(1).max(500),
});
export type ContractRef = z.infer<typeof contractSchema>;

export const httpStepSchema = z.object({
  kind: z.literal('http'),
  name: z.string().trim().max(80).default(''),
  method: z.enum(CHECK_METHODS).default('GET'),
  url: z.string().trim().min(1, 'tests.error.url').max(2000),
  headers: z.array(nameValueSchema).max(30).default([]),
  body: z.string().max(100_000).default(''),
  auth: z.enum(HTTP_AUTHS).default('none'),
  assertions: z.array(assertionSchema).max(30).default([]),
  compare: compareSchema.nullable().default(null),
  contract: contractSchema.nullable().default(null),
});
export type HttpStep = z.infer<typeof httpStepSchema>;

export const protocolStepSchema = z.object({
  kind: z.literal('protocol'),
  name: z.string().trim().max(80).default(''),
  op: z.enum(PROTOCOL_OPS),
  subject: z.string().trim().max(200).default(''),
  query: z.string().max(10_000).default(''),
  key: z.string().trim().max(200).default(''),
  assertions: z.array(assertionSchema).max(10).default([]),
});
export type ProtocolStep = z.infer<typeof protocolStepSchema>;

export const stepSchema = z.discriminatedUnion('kind', [httpStepSchema, protocolStepSchema]);
export type TestStep = z.infer<typeof stepSchema>;

export const thresholdSchema = z.object({
  p95Ms: z.number().int().min(1).max(600_000).nullable().default(null),
  errorPct: z.number().min(0).max(100).nullable().default(1),
});

export const loadSettingsSchema = z.object({
  step: z.number().int().min(0).max(49).default(0),
  rps: z.number().min(0.1, 'tests.error.rate').max(5000, 'tests.error.rate').default(10),
  durationSec: z.number().int().min(5, 'tests.error.duration').max(7200, 'tests.error.duration').default(60),
  rampSec: z.number().int().min(0).max(600).default(10),
  spikeRps: z.number().min(0.1).max(5000).default(50),
  spikeSec: z.number().int().min(1).max(600).default(15),
  stepRps: z.number().min(0.1).max(1000).default(10),
  stepSec: z.number().int().min(5).max(600).default(30),
  concurrency: z.number().int().min(1).max(500).default(20),
  thresholds: thresholdSchema.default({ p95Ms: null, errorPct: 1 }),
});
export type LoadSettings = z.infer<typeof loadSettingsSchema>;
export const LOAD_DEFAULT: LoadSettings = loadSettingsSchema.parse({});

export const guardrailSchema = z.object({
  maxRps: z.number().min(1).max(5000).default(50),
  maxDurationSec: z.number().int().min(10).max(7200).default(600),
  abortErrorPct: z.number().min(0.1).max(100).default(5),
  abortP95Ms: z.number().int().min(10).max(120_000).default(3000),
});
export type Guardrails = z.infer<typeof guardrailSchema>;
export const GUARDRAIL_DEFAULT: Guardrails = guardrailSchema.parse({});

export const sandboxEnvSchema = z.object({
  name: z.string().trim().regex(ENV_NAME, 'tests.error.envName'),
  value: z.string().max(SANDBOX_LIMITS.valueLength).regex(/^[^\r\n\0]*$/, 'tests.error.envValue').default(''),
  placeholder: z.boolean().default(false),
});

export const sandboxServiceSchema = z
  .object({
    name: z.string().trim().regex(SERVICE_NAME, 'tests.error.serviceName'),
    role: z.enum(['primary', 'dependency']).default('dependency'),
    kind: z.enum(SANDBOX_KINDS),
    image: z.string().trim().max(300).regex(IMAGE_PATTERN, 'tests.error.image'),
    ports: z.array(z.number().int().min(1).max(65_535)).max(SANDBOX_LIMITS.ports).default([]),
    env: z.array(sandboxEnvSchema).max(SANDBOX_LIMITS.env).default([]),
    args: z.array(z.string().max(500).regex(/^[^\0]*$/)).max(SANDBOX_LIMITS.args).default([]),
    memoryMb: z.number().int().min(SANDBOX_LIMITS.memoryMb.min).max(SANDBOX_LIMITS.memoryMb.max).default(1024),
    ready: z.object({ port: z.number().int().min(1).max(65_535).nullable().default(null), path: z.string().trim().max(200).default('') }),
  })
  .refine((service) => service.ready.port === null || service.ports.includes(service.ready.port), { message: 'tests.error.readyPort', path: ['ready'] })
  .refine((service) => !service.ready.path || (service.ready.port !== null && service.ready.path.startsWith('/')), { message: 'tests.error.readyPath', path: ['ready'] });

export const sandboxSpecSchema = z
  .object({
    name: z.string().trim().regex(SERVICE_NAME, 'tests.error.serviceName'),
    services: z.array(sandboxServiceSchema).min(1, 'tests.error.services').max(SANDBOX_LIMITS.services, 'tests.error.services'),
  })
  .refine((spec) => spec.services.filter((service) => service.role === 'primary').length === 1, { message: 'tests.error.primary', path: ['services'] })
  .refine((spec) => new Set(spec.services.map((service) => service.name)).size === spec.services.length, { message: 'tests.error.serviceName', path: ['services'] });

export const settingsSchema = z.object({
  baseUrl: z.string().trim().max(2000).default(''),
  timeoutMs: z.number().int().min(500).max(60_000).default(10_000),
  stopOnFailure: z.boolean().default(false),
  load: loadSettingsSchema.default(LOAD_DEFAULT),
  guardrails: guardrailSchema.default(GUARDRAIL_DEFAULT),
  sandbox: sandboxSpecSchema.nullable().default(null),
});
export type ScenarioSettings = z.infer<typeof settingsSchema>;

export const scheduleSchema = z.object({
  cron: z.string().trim().max(100).default(''),
  timeZone: z.string().trim().max(80).default('UTC'),
  enabled: z.boolean().default(false),
});

export const scenarioInputSchema = z.object({
  name: z.string().trim().min(1, 'tests.error.name').max(120, 'tests.error.name'),
  resourceId: z.string().trim().min(1).nullable().default(null),
  type: z.enum(SCENARIO_TYPES),
  target: z.enum(TEST_TARGETS).default('existing'),
  steps: z.array(stepSchema).min(1, 'tests.error.steps').max(50, 'tests.error.steps'),
  settings: settingsSchema.default(settingsSchema.parse({})),
  secrets: z.array(z.object({ name: z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_]{0,40}$/, 'tests.error.secretName'), value: z.string().max(4000) })).max(20).default([]),
  schedule: scheduleSchema.default({ cron: '', timeZone: 'UTC', enabled: false }),
});
export type ScenarioInput = z.infer<typeof scenarioInputSchema>;

export function firstIssue(error: z.ZodError, fallback = 'tests.error.invalid'): string {
  const message = error.issues[0]?.message ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : fallback;
}

export function checkSteps(type: ScenarioType, steps: TestStep[], settings: ScenarioSettings): string | null {
  for (const step of steps) {
    if (step.assertions.some((assertion) => assertion.op === 'matches' && !validPattern(assertion.value))) return 'tests.error.pattern';
    if (step.kind === 'http') {
      const url = step.url.replace(/\{\{[^}]+\}\}/g, 'x');
      if (!/^https?:\/\//i.test(url) && !step.url.startsWith('{{base}}')) return 'tests.error.url';
      if (step.url.startsWith('{{base}}') && !/^https?:\/\/[^\s]+$/i.test(settings.baseUrl) && settings.sandbox === null) return 'tests.error.baseUrl';
    }
  }
  if (type === 'protocol' && steps.some((step) => step.kind !== 'protocol')) return 'tests.error.protocolOnly';
  if (type !== 'protocol' && steps.some((step) => step.kind !== 'http')) return 'tests.error.httpOnly';
  if (type === 'contract' && !steps.some((step) => step.kind === 'http' && step.contract)) return 'tests.error.contract';
  if (isLoadType(type)) {
    const target = steps[settings.load.step];
    if (!target || target.kind !== 'http') return 'tests.error.loadStep';
  }
  return null;
}

export interface Shape {
  type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'mixed';
  keys?: Record<string, Shape>;
  items?: Shape | null;
}

export interface Observation {
  status: number | null;
  headers: Record<string, string>;
  shape: Shape | null;
  values: Record<string, string>;
}

export interface DiffEntry {
  kind: 'status' | 'header' | 'missing' | 'added' | 'type' | 'value';
  path: string;
  expected: string;
  actual: string;
  breaking: boolean;
}

export interface SchemaIssue {
  path: string;
  message: string;
}

export interface StepResult {
  index: number;
  name: string;
  kind: 'http' | 'protocol';
  target: string;
  state: StepState;
  startedAt: number | null;
  ms: number | null;
  status: number | null;
  error: string | null;
  assertions: AssertionOutcome[];
  diff: DiffEntry[];
  issues: SchemaIssue[];
  observation: Observation | null;
}

export interface LoadPoint {
  at: number;
  sent: number;
  ok: number;
  failed: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

export interface RunLog {
  at: number;
  level: 'info' | 'warn' | 'error';
  text: string;
}

export interface RunSummary {
  passed: number;
  failed: number;
  skipped: number;
  totalMs: number | null;
  requests: number | null;
  errorPct: number | null;
  p95: number | null;
  peakRps: number | null;
  breakingRps: number | null;
  baselineRecorded: boolean;
  seq: number;
  services: { name: string; state: 'starting' | 'ready' | 'failed'; port: number | null; ms: number | null }[];
  fingerprint: string | null;
}

export const EMPTY_SUMMARY: RunSummary = {
  passed: 0,
  failed: 0,
  skipped: 0,
  totalMs: null,
  requests: null,
  errorPct: null,
  p95: null,
  peakRps: null,
  breakingRps: null,
  baselineRecorded: false,
  seq: -1,
  services: [],
  fingerprint: null,
};

export const MAX_LOGS = 400;
export const MAX_POINTS = 7_200;

export function pendingSteps(steps: TestStep[], target: (step: TestStep) => string): StepResult[] {
  return steps.map((step, index) => ({
    index,
    name: step.name || `#${index + 1}`,
    kind: step.kind,
    target: target(step),
    state: 'pending',
    startedAt: null,
    ms: null,
    status: null,
    error: null,
    assertions: [],
    diff: [],
    issues: [],
    observation: null,
  }));
}

export function summarise(steps: StepResult[], previous: RunSummary = EMPTY_SUMMARY): RunSummary {
  const timed = steps.filter((step) => step.ms !== null);
  return {
    ...previous,
    passed: steps.filter((step) => step.state === 'passed').length,
    failed: steps.filter((step) => step.state === 'failed').length,
    skipped: steps.filter((step) => step.state === 'skipped').length,
    totalMs: timed.length ? Math.round(timed.reduce((total, step) => total + (step.ms ?? 0), 0)) : null,
  };
}

export function stepVerdict(steps: StepResult[], reason: TestEndReason): TestVerdict {
  if (reason === 'stopped' || reason === 'error-rate' || reason === 'latency') return 'aborted';
  if (reason === 'error' || reason === 'interrupted' || reason === 'agent' || reason === 'not-ready') return steps.some((step) => step.state === 'failed') ? 'failed' : 'inconclusive';
  if (steps.some((step) => step.state === 'failed')) return 'failed';
  if (!steps.some((step) => step.state === 'passed')) return 'inconclusive';
  return 'passed';
}

export function appendLogs(logs: RunLog[], more: RunLog[]): RunLog[] {
  const all = [...logs, ...more];
  return all.length > MAX_LOGS ? all.slice(all.length - MAX_LOGS) : all;
}

export function stepTarget(step: TestStep, base: string): string {
  if (step.kind === 'http') return `${step.method} ${step.url.replace('{{base}}', base)}`;
  return step.op === 'pubsub' ? `${step.op} ${step.subject}` : step.op === 'query' ? `${step.op} ${step.query.slice(0, 80)}` : step.op;
}
