import type { Prisma, TestRun } from '@prisma/client';
import type { LoadStage, SandboxEvent, SandboxSpec } from '@/core/agent/sandbox';
import { parseSandboxEvent } from '@/core/agent/sandbox';
import type { AssertionOutcome } from '@/core/checks/model';
import { fillTemplate } from '@/core/checks/model';
import { cronDue, parseCron } from '@/core/flows/cron';
import { describeError } from '@/core/format/errors';
import { NOT_STORED, evaluateHttp, evaluateProtocol, failureOf, parseJson } from '@/core/tests/assertions';
import type { Baseline } from '@/core/tests/baseline';
import { baselineOf, diffObservation, extendBaseline, observe, shapeSample } from '@/core/tests/baseline';
import { breakingRate, capStages, loadStages, loadSummaryOf, loadTotals, loadVerdict, peakRate, runLoad } from '@/core/tests/load';
import type { DiffEntry, HttpStep, LoadPoint, Observation, RunLog, RunSummary, SchemaIssue, ScenarioSettings, ScenarioType, StepResult, TestEndReason, TestStep, TestTarget, TestVerdict } from '@/core/tests/model';
import { EMPTY_SUMMARY, MAX_POINTS, appendLogs, isLoadType, pendingSteps, settingsSchema, stepSchema, stepTarget, stepVerdict, summarise } from '@/core/tests/model';
import { responseSchema, validateSchema } from '@/core/tests/openapi';
import type { RiskLevel } from '@/core/tests/risk';
import { effectiveCaps, gateRun, scenarioRisk, scheduleAllowed } from '@/core/tests/risk';
import { checkSpec, sandboxJob } from '@/core/tests/sandbox';
import { AgentJobError, cancelJob, enqueueSandbox, followJob } from '@/services/agent/jobs';
import { decryptJson } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { notify } from '@/services/notifications/notify';
import { recordLoadTest } from '@/services/planning/loadtests';
import { inProject } from '@/services/remote/context';
import type { HttpAnswer, ResourceHttp } from './http';
import { NO_RESOURCE_HTTP, credentialsFor, resourceHttp, sendHttp } from './http';
import { protocolDriver } from './protocol';
import { sandboxAgentFor } from './sandbox';

export class TestRunError extends Error {}

export interface RunPlan {
  type: ScenarioType;
  target: TestTarget;
  level: RiskLevel;
  resourceId: string | null;
  resourceName: string | null;
  steps: TestStep[];
  settings: ScenarioSettings;
  stages: LoadStage[] | null;
  caps: { maxRps: number; maxDurationSec: number };
}

const FLUSH_MS = 1_500;
const HEARTBEAT_MS = 2_000;
const STALE_MS = 30_000;
const MAX_RUN_MS = 3 * 3_600_000;

interface LiveState {
  runs: Map<string, AbortController>;
}

const store = globalThis as typeof globalThis & { __wizmoniTestRuns?: LiveState };

function live(): LiveState {
  store.__wizmoniTestRuns ??= { runs: new Map() };
  return store.__wizmoniTestRuns;
}

export function runIsLive(runId: string): boolean {
  return live().runs.has(runId);
}

function json(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function log(message: string, error?: unknown): void {
  console.error(`[wizmoni] ${message}${error ? `: ${describeError(error)}` : ''}`);
}

export function planOf(run: Pick<TestRun, 'plan'>): RunPlan {
  return run.plan as unknown as RunPlan;
}

export function parseSteps(value: unknown): TestStep[] | null {
  if (!Array.isArray(value)) return null;
  const steps: TestStep[] = [];
  for (const raw of value) {
    const parsed = stepSchema.safeParse(raw);
    if (!parsed.success) return null;
    steps.push(parsed.data);
  }
  return steps;
}

export function parseSettings(value: unknown): ScenarioSettings | null {
  const parsed = settingsSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : null;
}

export function baseOf(settings: ScenarioSettings): string {
  return settings.baseUrl.trim().replace(/\/+$/, '');
}

export function stepKey(step: HttpStep): string {
  return `${step.method} ${step.url}`;
}

class Recorder {
  steps: StepResult[];
  logs: RunLog[];
  points: LoadPoint[];
  summary: RunSummary;
  private lastWrite = 0;
  private chain: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly runId: string,
    run: Pick<TestRun, 'steps' | 'logs' | 'points' | 'summary'>,
    private readonly controller: AbortController,
  ) {
    this.steps = (run.steps as unknown as StepResult[]) ?? [];
    this.logs = (run.logs as unknown as RunLog[]) ?? [];
    this.points = (run.points as unknown as LoadPoint[]) ?? [];
    this.summary = { ...EMPTY_SUMMARY, ...((run.summary as unknown as Partial<RunSummary>) ?? {}) };
  }

  start(): void {
    this.timer = setInterval(() => void this.flush(true), HEARTBEAT_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  log(level: RunLog['level'], text: string): void {
    this.logs = appendLogs(this.logs, [{ at: Date.now(), level, text: text.slice(0, 2000) }]);
    void this.flush();
  }

  step(index: number, patch: Partial<StepResult>): void {
    if (!this.steps[index]) return;
    this.steps[index] = { ...this.steps[index], ...patch };
    this.summary = summarise(this.steps, this.summary);
    void this.flush();
  }

  point(point: LoadPoint): void {
    this.points = [...this.points, point].slice(-MAX_POINTS);
    void this.flush();
  }

  flush(force = false): Promise<void> {
    const now = Date.now();
    if (!force && now - this.lastWrite < FLUSH_MS) return this.chain;
    this.lastWrite = now;
    const data = { steps: json(this.steps), logs: json(this.logs), points: json(this.points), summary: json(this.summary), heartbeatAt: new Date(now) };
    this.chain = this.chain
      .then(async () => {
        const saved = await prisma.testRun.updateMany({ where: { id: this.runId, status: 'running' }, data });
        if (!saved.count) {
          this.controller.abort();
          return;
        }
        const row = await prisma.testRun.findUnique({ where: { id: this.runId }, select: { abortAt: true } });
        if (row?.abortAt && !this.controller.signal.aborted) this.controller.abort();
      })
      .catch((error) => log(`test run ${this.runId} could not be saved`, error));
    return this.chain;
  }

  async finish(reason: TestEndReason, verdict: TestVerdict, extra: { loadTestId?: string | null } = {}): Promise<void> {
    this.stop();
    await this.chain;
    const saved = await prisma.testRun.updateMany({
      where: { id: this.runId, status: 'running' },
      data: {
        status: 'completed',
        verdict,
        endReason: reason,
        steps: json(this.steps),
        logs: json(this.logs),
        points: json(this.points),
        summary: json(this.summary),
        endedAt: new Date(),
        heartbeatAt: new Date(),
        ...(extra.loadTestId ? { loadTestId: extra.loadTestId } : {}),
      },
    });
    if (saved.count) await announceRun(this.runId).catch((error) => log(`test run ${this.runId} was not announced`, error));
  }
}

export function redact(step: TestStep, outcomes: AssertionOutcome[]): AssertionOutcome[] {
  const hidden = step.kind === 'http' ? /^body\b/ : step.op === 'query' || step.op === 'write' ? /^(body|answers)\b/ : null;
  if (!hidden) return outcomes;
  return outcomes.map((outcome) => (hidden.test(outcome.label) && outcome.actual !== '(missing)' ? { ...outcome, actual: NOT_STORED } : outcome));
}

function fillText(text: string, context: { base: string; runId: string; secrets: Record<string, string> }): string {
  const replaced = text.replace(/\{\{\s*base\s*\}\}/g, context.base).replace(/\{\{\s*run\s*\}\}/g, context.runId);
  return fillTemplate(replaced, {}, context.secrets, Date.now());
}

interface HttpContext {
  base: string;
  runId: string;
  secrets: Record<string, string>;
  auth: ResourceHttp;
  timeoutMs: number;
  signal: AbortSignal;
}

function httpRequest(step: HttpStep, context: HttpContext) {
  const url = fillText(step.url, context);
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new TestRunError('tests.error.url');
  const credentials = step.auth === 'resource' ? credentialsFor(context.auth, url) : { headers: {}, tls: null };
  const headers: Record<string, string> = { ...credentials.headers };
  for (const header of step.headers) headers[header.name.toLowerCase()] = fillText(header.value, context);
  const body = step.body ? fillText(step.body, context) : undefined;
  if (body && !headers['content-type']) headers['content-type'] = /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain';
  return { url, method: step.method, headers, body, timeoutMs: context.timeoutMs, tls: credentials.tls, signal: context.signal };
}

export function contractIssues(doc: unknown, step: HttpStep, status: number, value: { parsed: boolean; data: unknown }, structural: boolean): SchemaIssue[] {
  if (!step.contract) return [];
  const declared = responseSchema(doc, step.contract.method, step.contract.path, status);
  if (!declared.declared) return [{ path: 'status', message: `${status} is not a declared answer of ${step.contract.method.toUpperCase()} ${step.contract.path}` }];
  if (!declared.schema) return [];
  if (!value.parsed) return [{ path: '$', message: 'is not JSON' }];
  return validateSchema(declared.schema, value.data, doc, { structural });
}

function judge(outcomes: AssertionOutcome[], diff: DiffEntry[], issues: SchemaIssue[]): string | null {
  const failed = failureOf(outcomes);
  if (failed) return failed;
  const breaking = diff.find((entry) => entry.breaking);
  if (breaking) return `Differs from the baseline at ${breaking.path}: expected ${breaking.expected}, got ${breaking.actual}`;
  if (issues.length) return `${issues[0].path} ${issues[0].message}`;
  return null;
}

class SpecCache {
  private docs = new Map<string, Promise<unknown>>();

  constructor(
    private readonly auth: ResourceHttp,
    private readonly recorder: Recorder,
  ) {}

  get(url: string): Promise<unknown> {
    let doc = this.docs.get(url);
    if (!doc) {
      const credentials = credentialsFor(this.auth, url);
      doc = sendHttp({ url, method: 'GET', headers: { accept: 'application/json', ...credentials.headers }, timeoutMs: 10_000, tls: credentials.tls })
        .then((answer) => {
          if (answer.status < 200 || answer.status >= 300) throw new Error(`The contract at ${url} answered ${answer.status}.`);
          const parsed = parseJson(answer.body);
          if (!parsed.ok) throw new Error(`The contract at ${url} is not JSON.`);
          this.recorder.log('info', `Contract read from ${url}`);
          return parsed.value;
        })
        .catch((error) => {
          this.recorder.log('warn', describeError(error));
          return null;
        });
      this.docs.set(url, doc);
    }
    return doc;
  }
}

export interface Compared {
  baseline: Baseline | null;
  recorded: Baseline;
  changed: boolean;
}

export function compareStep(step: HttpStep, observation: Observation | null, compared: Compared, healthy: boolean): DiffEntry[] {
  if (!step.compare || !observation) return [];
  const key = stepKey(step);
  const before = compared.baseline?.steps[key];
  if (!before) {
    if (healthy) {
      compared.recorded.steps[key] = observation;
      compared.changed = true;
    }
    return [];
  }
  const extended = extendBaseline(before, observation, step.compare);
  if (healthy && extended !== before) {
    compared.recorded.steps[key] = extended;
    compared.changed = true;
  }
  return diffObservation(before, observation, step.compare);
}

async function runHttpStep(step: HttpStep, index: number, context: HttpContext, recorder: Recorder, specs: SpecCache, compared: Compared): Promise<boolean> {
  const answer: HttpAnswer = await sendHttp(httpRequest(step, context));
  const outcomes = redact(step, evaluateHttp(step.assertions, answer));
  const observation = step.compare || step.contract ? observe(answer, { headers: step.compare?.headers ?? ['content-type'], values: step.compare?.values ?? [] }) : null;
  const diff = compareStep(step, observation, compared, !failureOf(outcomes));
  let issues: SchemaIssue[] = [];
  if (step.contract) {
    const doc = await specs.get(step.contract.spec);
    if (doc) {
      const parsed = parseJson(answer.body);
      issues = contractIssues(doc, step, answer.status, { parsed: parsed.ok, data: parsed.value }, false);
    }
  }
  const error = judge(outcomes, diff, issues);
  recorder.step(index, { state: error ? 'failed' : 'passed', ms: Math.round(answer.ms), status: answer.status, error, assertions: outcomes, diff, issues, observation });
  return !error;
}

async function finishWith(run: TestRun, recorder: Recorder, reason: TestEndReason, compared: Compared | null, loadTestId: string | null = null): Promise<void> {
  const plan = planOf(run);
  let verdict = stepVerdict(recorder.steps, reason);
  if (isLoadType(plan.type) && verdict !== 'aborted') {
    const failedStep = recorder.steps.some((step) => step.state === 'failed');
    verdict = failedStep ? 'failed' : loadVerdict(recorder.points, plan.settings.load.thresholds, reason).verdict;
  }
  if (isLoadType(plan.type)) {
    const totals = loadTotals(recorder.points);
    recorder.summary = { ...recorder.summary, requests: totals.requests, errorPct: totals.errorPct, p95: totals.p95, peakRps: totals.peakRps, breakingRps: plan.type === 'stress' ? breakingRate(recorder.points, plan.settings.load.thresholds) : null };
  }
  if (compared?.changed && run.scenarioId && reason !== 'stopped') {
    const saved = await prisma.testScenario.updateMany({
      where: { id: run.scenarioId, projectId: run.projectId },
      data: compared.baseline ? { baseline: json(compared.recorded) } : { baseline: json(compared.recorded), baselineAt: new Date() },
    });
    if (saved.count && !compared.baseline) {
      recorder.summary = { ...recorder.summary, baselineRecorded: true };
      recorder.log('info', 'No baseline yet: this run is the baseline from now on.');
    }
  }
  await recorder.finish(reason, verdict, { loadTestId });
}

async function runExisting(run: TestRun, recorder: Recorder, controller: AbortController): Promise<void> {
  const plan = planOf(run);
  const scenario = run.scenarioId ? await prisma.testScenario.findUnique({ where: { id: run.scenarioId }, select: { secret: true, baseline: true } }) : null;
  let secrets: Record<string, string> = {};
  try {
    secrets = decryptJson<Record<string, string>>(scenario?.secret) ?? {};
  } catch {
    recorder.log('error', 'The scenario secrets cannot be read. Was AUTH_SECRET changed?');
  }
  const resource = plan.resourceId ? await prisma.resource.findFirst({ where: { id: plan.resourceId, projectId: run.projectId }, select: { id: true, kind: true, config: true } }) : null;
  const auth = resource ? await resourceHttp(resource) : NO_RESOURCE_HTTP;
  const context: HttpContext = { base: baseOf(plan.settings), runId: run.id, secrets, auth, timeoutMs: plan.settings.timeoutMs, signal: controller.signal };
  const specs = new SpecCache(auth, recorder);
  const compared: Compared = { baseline: baselineOf(scenario?.baseline), recorded: { at: Date.now(), steps: { ...(baselineOf(scenario?.baseline)?.steps ?? {}) } }, changed: false };
  const driver = plan.type === 'protocol' && resource ? protocolDriver(resource) : null;
  if (plan.type === 'protocol' && !driver) {
    recorder.log('error', 'This resource takes no protocol checks, or its settings cannot be read.');
    await finishWith(run, recorder, 'error', null);
    return;
  }
  recorder.log('info', `Running ${plan.steps.length} step${plan.steps.length === 1 ? '' : 's'} against the existing system.`);
  let reason: TestEndReason = 'finished';
  let failed = false;
  for (const [index, step] of plan.steps.entries()) {
    if (controller.signal.aborted) {
      reason = 'stopped';
      recorder.step(index, { state: 'skipped' });
      continue;
    }
    if (failed && plan.settings.stopOnFailure) {
      recorder.step(index, { state: 'skipped' });
      continue;
    }
    recorder.step(index, { state: 'running', startedAt: Date.now() });
    try {
      if (step.kind === 'http') {
        if (!(await runHttpStep(step, index, context, recorder, specs, compared))) failed = true;
      } else if (driver) {
        const answer = await driver.run(step, { runId: run.id, timeoutMs: plan.settings.timeoutMs, signal: controller.signal });
        const outcomes = redact(step, evaluateProtocol(step.assertions, answer));
        const error = failureOf(outcomes);
        recorder.step(index, { state: error ? 'failed' : 'passed', ms: Math.round(answer.ms), error, assertions: outcomes });
        if (error) failed = true;
      }
    } catch (error) {
      failed = true;
      const message = error instanceof TestRunError ? error.message : describeError(error);
      recorder.step(index, { state: 'failed', error: message.slice(0, 500) });
    }
  }
  if (reason === 'finished' && failed && plan.settings.stopOnFailure) reason = 'failed-step';
  let loadTestId: string | null = null;
  if (reason === 'finished' && isLoadType(plan.type) && plan.stages?.length && !controller.signal.aborted) {
    const step = plan.steps[plan.settings.load.step];
    if (step?.kind === 'http') {
      const expected = step.assertions.find((assertion) => assertion.target === 'status' && assertion.op === 'equals')?.value ?? '200-399';
      recorder.log('info', `Load on step ${plan.settings.load.step + 1}: up to ${peakRate(plan.stages)} requests a second for ${plan.stages[plan.stages.length - 1].toSec} s.`);
      const startedAt = Date.now();
      const outcome = await runLoad(
        {
          stages: plan.stages,
          concurrency: plan.settings.load.concurrency,
          expected,
          rails: { abortErrorPct: plan.settings.guardrails.abortErrorPct, abortP95Ms: plan.settings.guardrails.abortP95Ms },
          drainMs: plan.settings.timeoutMs,
        },
        {
          now: () => Date.now(),
          sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          signal: controller.signal,
          send: async () => {
            const answer = await sendHttp(httpRequest(step, context));
            return { status: answer.status, ms: answer.ms };
          },
        },
        (point) => recorder.point(point),
      );
      if (outcome.dropped) recorder.log('warn', `${outcome.dropped} requests were not sent because ${plan.settings.load.concurrency} were already waiting for an answer.`);
      if (outcome.reason === 'error-rate') recorder.log('error', `Stopped: errors went above ${plan.settings.guardrails.abortErrorPct}%.`);
      if (outcome.reason === 'latency') recorder.log('error', `Stopped: the 95th percentile went above ${plan.settings.guardrails.abortP95Ms} ms.`);
      reason = outcome.reason;
      if (outcome.points.length) {
        const endedAt = Date.now();
        try {
          loadTestId = await recordLoadTest(run.projectId, {
            name: run.name,
            resourceId: plan.resourceId,
            startedAt,
            endedAt,
            summary: loadSummaryOf(outcome.points, plan.settings.load.thresholds, plan.settings.load.concurrency, endedAt),
            userId: run.startedById,
          });
        } catch (error) {
          recorder.log('warn', `The load test could not be recorded: ${describeError(error)}`);
        }
      }
    }
  }
  if (controller.signal.aborted && reason === 'finished') reason = 'stopped';
  await finishWith(run, recorder, reason, compared, loadTestId);
}

async function applyEvent(event: SandboxEvent, plan: RunPlan, recorder: Recorder, specs: SpecCache, compared: Compared): Promise<{ done?: { reason: TestEndReason; error: string | null } }> {
  switch (event.t) {
    case 'log':
      recorder.log(event.level, event.text);
      return {};
    case 'service': {
      const services = recorder.summary.services.filter((service) => service.name !== event.name);
      services.push({ name: event.name, state: event.state, port: event.port, ms: event.ms });
      recorder.summary = { ...recorder.summary, services };
      if (event.state !== 'starting') recorder.log(event.state === 'failed' ? 'error' : 'info', `${event.name} ${event.state}${event.ms !== null ? ` after ${Math.round(event.ms / 100) / 10} s` : ''}${event.detail ? `: ${event.detail}` : ''}`);
      else recorder.log('info', `${event.name} starting from ${event.detail}`);
      return {};
    }
    case 'step': {
      const step = plan.steps[event.index];
      if (!step) return {};
      if (event.state === 'running') {
        recorder.step(event.index, { state: 'running', startedAt: Date.now() });
        return {};
      }
      if (event.state === 'skipped') {
        recorder.step(event.index, { state: 'skipped' });
        return {};
      }
      const assertions: AssertionOutcome[] = redact(step, event.assertions);
      let diff: DiffEntry[] = [];
      let issues: SchemaIssue[] = [];
      const observation = event.observation ? (event.observation as Observation) : null;
      if (step.kind === 'http' && event.status !== null) {
        diff = compareStep(step, observation, compared, event.state !== 'failed' && !failureOf(assertions));
        if (step.contract && observation) {
          const doc = await specs.get(step.contract.spec);
          if (doc) issues = contractIssues(doc, step, event.status, { parsed: observation.shape !== null, data: shapeSample(observation.shape) }, true);
        }
      }
      const error = judge(assertions, diff, issues) ?? (event.state === 'failed' ? (event.error ?? 'Failed.') : null);
      recorder.step(event.index, { state: error ? 'failed' : 'passed', ms: event.ms, status: event.status, error, assertions, diff, issues, observation });
      return {};
    }
    case 'point':
      recorder.point({ at: event.at, sent: event.sent, ok: event.ok, failed: event.failed, p50: event.p50, p95: event.p95, p99: event.p99 });
      return {};
    case 'done':
      return { done: { reason: event.reason, error: event.error } };
  }
}

async function runSandbox(run: TestRun, recorder: Recorder, controller: AbortController): Promise<void> {
  const plan = planOf(run);
  const spec = plan.settings.sandbox ? checkSpec(plan.settings.sandbox) : null;
  if (!spec || !spec.ok) {
    recorder.log('error', 'The sandbox spec is missing or not valid.');
    await finishWith(run, recorder, 'error', null);
    return;
  }
  let jobId = run.agentJobId;
  const job = sandboxJob({ runId: run.id, label: `${plan.resourceName ?? run.name} · ${plan.type}`, type: plan.type, steps: plan.steps, settings: plan.settings, spec: spec.spec as SandboxSpec });
  const timeoutMs = job.timeoutMs;
  if (!jobId) {
    const agent = run.startedById ? await sandboxAgentFor(run.startedById) : null;
    if (!agent) {
      recorder.log('error', 'No machine of yours can run a sandbox right now: it must be online, with sandbox runs switched on and Docker answering.');
      await finishWith(run, recorder, 'agent', null);
      return;
    }
    try {
      jobId = await enqueueSandbox(agent.id, job);
    } catch (error) {
      recorder.log('error', describeError(error));
      await finishWith(run, recorder, 'error', null);
      return;
    }
    await prisma.testRun.update({ where: { id: run.id }, data: { agentJobId: jobId } });
    recorder.summary = { ...recorder.summary, fingerprint: job.fingerprint };
    recorder.log('info', `Sent to ${agent.name}. Spec ${job.fingerprint}.`);
  } else recorder.log('info', 'Following the sandbox run again.');
  const scenario = run.scenarioId ? await prisma.testScenario.findUnique({ where: { id: run.scenarioId }, select: { baseline: true } }) : null;
  const compared: Compared = { baseline: baselineOf(scenario?.baseline), recorded: { at: Date.now(), steps: { ...(baselineOf(scenario?.baseline)?.steps ?? {}) } }, changed: false };
  const resource = plan.resourceId ? await prisma.resource.findFirst({ where: { id: plan.resourceId, projectId: run.projectId }, select: { id: true, kind: true, config: true } }) : null;
  const specs = new SpecCache(resource ? await resourceHttp(resource) : NO_RESOURCE_HTTP, recorder);
  let done: { reason: TestEndReason; error: string | null } | null = null;
  try {
    for await (const item of followJob(jobId, Math.max(60_000, timeoutMs - (Date.now() - run.startedAt.getTime())), controller.signal, recorder.summary.seq)) {
      if ('result' in item) {
        if (!done && item.result.error) done = { reason: 'error', error: item.result.error };
        break;
      }
      for (const line of item.chunk.line.split('\n')) {
        const event = parseSandboxEvent(line);
        if (!event) continue;
        const outcome = await applyEvent(event, plan, recorder, specs, compared);
        if (outcome.done) done = outcome.done;
      }
      recorder.summary = { ...recorder.summary, seq: item.chunk.seq };
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      recorder.log('error', error instanceof AgentJobError ? error.message : describeError(error));
      done ??= { reason: 'agent', error: null };
    }
  }
  if (controller.signal.aborted) {
    await cancelJob(jobId, 'stopped');
    done = { reason: 'stopped', error: null };
  }
  if (done?.error) recorder.log('error', done.error);
  const reason: TestEndReason = done?.reason ?? 'agent';
  for (const [index, step] of recorder.steps.entries()) if (step.state === 'pending' || step.state === 'running') recorder.step(index, { state: 'skipped' });
  await finishWith(run, recorder, reason, compared);
}

export async function executeRun(runId: string): Promise<void> {
  const state = live();
  if (state.runs.has(runId)) return;
  const controller = new AbortController();
  state.runs.set(runId, controller);
  const run = await prisma.testRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== 'running') {
    state.runs.delete(runId);
    return;
  }
  const recorder = new Recorder(run.id, run, controller);
  recorder.start();
  try {
    await inProject(run.projectId, () => (planOf(run).target === 'sandbox' ? runSandbox(run, recorder, controller) : runExisting(run, recorder, controller)));
  } catch (error) {
    log(`test run ${runId} failed`, error);
    recorder.log('error', describeError(error));
    await recorder.finish('error', 'inconclusive').catch(() => undefined);
  } finally {
    recorder.stop();
    state.runs.delete(runId);
  }
}

export interface StartInput {
  target?: TestTarget;
  confirm?: string;
  userId: string | null;
  canConfigure: boolean;
  trigger: 'manual' | 'schedule';
}

export async function startRun(projectId: string, scenarioId: string, input: StartInput): Promise<{ id: string; target: TestTarget }> {
  const scenario = await prisma.testScenario.findFirst({ where: { id: scenarioId, projectId }, include: { resource: { select: { id: true, name: true, kind: true, projectId: true } } } });
  if (!scenario) throw new TestRunError('tests.error.scenario');
  const steps = parseSteps(scenario.steps);
  const settings = parseSettings(scenario.settings);
  if (!steps || !steps.length || !settings) throw new TestRunError('tests.error.invalid');
  const type = scenario.type as ScenarioType;
  const target: TestTarget = input.target ?? (scenario.target as TestTarget);
  const risk = scenarioRisk(type, steps);
  const expected = scenario.resource?.name ?? scenario.name;
  const gate = gateRun({ level: risk.level, target, confirm: input.confirm ?? '', expected, guardrails: settings.guardrails, hasSandbox: settings.sandbox !== null, canConfigure: input.canConfigure, scheduled: input.trigger === 'schedule' });
  if (gate) throw new TestRunError(gate);
  if (target === 'sandbox') {
    if (steps.some((step) => step.kind === 'http' && !step.url.startsWith('{{base}}'))) throw new TestRunError('tests.error.sandboxUrl');
    const spec = checkSpec(settings.sandbox);
    if (!spec.ok) throw new TestRunError(spec.error);
    if (spec.spec.services.find((service) => service.role === 'primary')?.ports.length === 0 && steps.some((step) => step.kind === 'http')) throw new TestRunError('tests.error.sandboxPort');
    const agent = input.userId ? await sandboxAgentFor(input.userId) : null;
    if (!agent) throw new TestRunError('tests.error.noAgent');
  } else {
    if (steps.some((step) => step.kind === 'http' && step.url.includes('{{base}}')) && !/^https?:\/\/[^\s]+$/i.test(baseOf(settings))) throw new TestRunError('tests.error.baseUrl');
    if (type === 'protocol' && (!scenario.resource || !['nats', 'redis', 'postgres', 'clickhouse'].includes(scenario.resource.kind))) throw new TestRunError('tests.error.protocolResource');
  }
  const busy = await prisma.testRun.findFirst({ where: { scenarioId: scenario.id, status: 'running' }, select: { id: true } });
  if (busy) throw new TestRunError('tests.error.busy');
  const caps = effectiveCaps(target, settings.guardrails);
  const stages = isLoadType(type) ? capStages(loadStages(type, settings.load), caps) : null;
  const plan: RunPlan = { type, target, level: risk.level, resourceId: scenario.resourceId, resourceName: scenario.resource?.name ?? null, steps, settings, stages, caps };
  const base = baseOf(settings);
  const run = await prisma.testRun.create({
    data: {
      projectId,
      scenarioId: scenario.id,
      resourceId: scenario.resourceId,
      name: scenario.name,
      type,
      target,
      trigger: input.trigger,
      status: 'running',
      plan: json(plan),
      steps: json(pendingSteps(steps, (step) => stepTarget(step, target === 'sandbox' ? 'sandbox' : base))),
      logs: json([]),
      points: json([]),
      summary: json(EMPTY_SUMMARY),
      startedById: input.userId,
    },
  });
  await prisma.testScenario.update({ where: { id: scenario.id }, data: { lastRunAt: new Date() } });
  void executeRun(run.id).catch((error) => log(`test run ${run.id} failed`, error));
  return { id: run.id, target };
}

export async function abortRun(projectId: string, runId: string): Promise<boolean> {
  const run = await prisma.testRun.findFirst({ where: { id: runId, projectId, status: 'running' } });
  if (!run) return false;
  await prisma.testRun.updateMany({ where: { id: runId, status: 'running' }, data: { abortAt: new Date() } });
  if (run.agentJobId) await cancelJob(run.agentJobId, 'stopped');
  const local = live().runs.get(runId);
  if (local) {
    local.abort();
    return true;
  }
  if (Date.now() - run.heartbeatAt.getTime() > STALE_MS) await settleStale(run, 'stopped');
  return true;
}

async function settleStale(run: TestRun, reason: TestEndReason): Promise<void> {
  const steps = ((run.steps as unknown as StepResult[]) ?? []).map((step) => (step.state === 'pending' || step.state === 'running' ? { ...step, state: 'skipped' as const } : step));
  const logs = appendLogs((run.logs as unknown as RunLog[]) ?? [], [{ at: Date.now(), level: 'warn', text: reason === 'stopped' ? 'Stopped.' : 'The process running this test went away; the run is closed as it stood.' }]);
  const saved = await prisma.testRun.updateMany({
    where: { id: run.id, status: 'running' },
    data: { status: 'completed', verdict: reason === 'stopped' ? 'aborted' : stepVerdict(steps, reason), endReason: reason, steps: json(steps), logs: json(logs), endedAt: new Date() },
  });
  if (saved.count) await announceRun(run.id).catch((error) => log(`test run ${run.id} was not announced`, error));
}

const skipped = globalThis as typeof globalThis & { __wizmoniTestSkips?: Map<string, string> };

function skipMemory(): Map<string, string> {
  skipped.__wizmoniTestSkips ??= new Map();
  return skipped.__wizmoniTestSkips;
}

async function announceRun(runId: string): Promise<void> {
  const run = await prisma.testRun.findUnique({ where: { id: runId }, select: { id: true, projectId: true, scenarioId: true, name: true, trigger: true, verdict: true, endReason: true, steps: true, startedAt: true, project: { select: { slug: true } } } });
  if (!run || run.trigger !== 'schedule' || !run.scenarioId) return;
  if (run.verdict !== 'failed' && run.verdict !== 'inconclusive') return;
  const previous = await prisma.testRun.findFirst({
    where: { scenarioId: run.scenarioId, trigger: 'schedule', status: 'completed', id: { not: run.id }, startedAt: { lte: run.startedAt } },
    orderBy: { startedAt: 'desc' },
    select: { verdict: true },
  });
  if (previous?.verdict === run.verdict) return;
  const link = `/p/${run.project.slug}/tests/runs/${run.id}`;
  const reason = `msg:tests.end.${run.endReason ?? 'error'}`;
  if (run.verdict === 'inconclusive') {
    await notify({ projectId: run.projectId, kind: 'test.skipped', severity: 'WARN', titleKey: 'notif.test.skipped.title', bodyKey: 'notif.test.skipped.ended', params: { scenario: run.name, reason }, link });
    return;
  }
  const steps = Array.isArray(run.steps) ? (run.steps as unknown as StepResult[]) : [];
  const failed = steps.filter((step) => step.state === 'failed');
  const first = failed[0];
  await notify({
    projectId: run.projectId,
    kind: 'test.failed',
    severity: 'WARN',
    titleKey: 'notif.test.failed.title',
    bodyKey: first ? 'notif.test.failed.body' : 'notif.test.failed.load',
    params: { scenario: run.name, failed: failed.length, total: steps.length, step: first?.name ?? '', error: (first?.error ?? '').slice(0, 300), reason },
    link,
  });
}

async function announceSkip(projectId: string, scenarioId: string, reasonKey: string): Promise<void> {
  const memory = skipMemory();
  if (memory.get(scenarioId) === reasonKey) return;
  memory.set(scenarioId, reasonKey);
  const scenario = await prisma.testScenario.findFirst({ where: { id: scenarioId, projectId }, select: { name: true, project: { select: { slug: true } } } });
  if (!scenario) return;
  await notify({
    projectId,
    kind: 'test.skipped',
    severity: 'WARN',
    titleKey: 'notif.test.skipped.title',
    bodyKey: 'notif.test.skipped.body',
    params: { scenario: scenario.name, reason: `msg:${reasonKey}` },
    link: `/p/${scenario.project.slug}/tests/scenarios/${scenarioId}`,
  });
}

async function resumeOrClose(now: number): Promise<void> {
  const stale = await prisma.testRun.findMany({ where: { status: 'running', heartbeatAt: { lt: new Date(now - STALE_MS) } }, take: 20 });
  for (const run of stale) {
    if (runIsLive(run.id)) continue;
    const claimed = await prisma.testRun.updateMany({ where: { id: run.id, status: 'running', heartbeatAt: run.heartbeatAt }, data: { heartbeatAt: new Date(now) } });
    if (!claimed.count) continue;
    const plan = planOf(run);
    if (plan.target === 'sandbox' && run.agentJobId && now - run.startedAt.getTime() < MAX_RUN_MS && !run.abortAt) {
      void executeRun(run.id).catch((error) => log(`test run ${run.id} could not be resumed`, error));
      continue;
    }
    await settleStale(run, run.abortAt ? 'stopped' : 'interrupted');
  }
}

async function scheduledRuns(now: number): Promise<void> {
  const scenarios = await prisma.testScenario.findMany({ where: { scheduleOn: true }, select: { id: true, projectId: true, type: true, target: true, steps: true, schedule: true, timeZone: true, scheduleById: true, lastRunAt: true, updatedAt: true } });
  for (const scenario of scenarios) {
    const spec = scenario.schedule ? parseCron(scenario.schedule) : null;
    if (!spec) continue;
    const since = (scenario.lastRunAt ?? scenario.updatedAt).getTime();
    if (!cronDue(spec, scenario.timeZone, since, now)) continue;
    const steps = parseSteps(scenario.steps);
    if (!steps) continue;
    if (!scheduleAllowed(scenarioRisk(scenario.type as ScenarioType, steps).level, scenario.target as TestTarget)) continue;
    const claimed = await prisma.testScenario.updateMany({ where: { id: scenario.id, lastRunAt: scenario.lastRunAt }, data: { lastRunAt: new Date(now) } });
    if (!claimed.count) continue;
    try {
      await startRun(scenario.projectId, scenario.id, { userId: scenario.scheduleById, canConfigure: false, trigger: 'schedule' });
      skipMemory().delete(scenario.id);
    } catch (error) {
      if (error instanceof TestRunError) {
        if (error.message !== 'tests.error.busy') await announceSkip(scenario.projectId, scenario.id, error.message).catch((failure) => log(`scheduled test ${scenario.id} skip was not announced`, failure));
      } else log(`scheduled test ${scenario.id} did not start`, error);
    }
  }
}

const RETENTION_MS = 90 * 86_400_000;
const PRUNE_EVERY_MS = 3_600_000;
const pruning = globalThis as typeof globalThis & { __wizmoniTestPrunedAt?: number };

async function prune(now: number): Promise<void> {
  if (now - (pruning.__wizmoniTestPrunedAt ?? 0) < PRUNE_EVERY_MS) return;
  pruning.__wizmoniTestPrunedAt = now;
  await prisma.testRun.deleteMany({ where: { status: 'completed', startedAt: { lt: new Date(now - RETENTION_MS) } } });
}

export async function testTick(now = Date.now()): Promise<void> {
  await resumeOrClose(now);
  await scheduledRuns(now);
  await prune(now);
}
