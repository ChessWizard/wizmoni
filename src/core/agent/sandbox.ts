export const SANDBOX_LIMITS = {
  services: 6,
  ports: 8,
  env: 100,
  args: 40,
  steps: 50,
  assertions: 30,
  headers: 30,
  stages: 40,
  memoryMb: { min: 128, max: 16_384 },
  rps: 2_000,
  concurrency: 500,
  durationSec: 3_600,
  timeoutMs: 105 * 60_000,
  valueLength: 4_000,
  bodyLength: 100_000,
};

export const SANDBOX_KINDS = ['api', 'worker', 'endpoint', 'nats', 'redis', 'postgres', 'clickhouse'] as const;
export const SANDBOX_OPS = ['connect', 'ping', 'pubsub', 'query', 'info', 'write'] as const;
export const SANDBOX_EVENTS = ['log', 'service', 'step', 'point', 'done'] as const;
export const SANDBOX_END_REASONS = ['finished', 'stopped', 'error-rate', 'latency', 'failed-step', 'not-ready', 'error'] as const;

export const IMAGE_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]{1,5})?(?:\/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?(?:@sha256:[a-f0-9]{64})?$/;
export const SERVICE_NAME = /^[a-z][a-z0-9-]{0,30}$/;
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
export const RUN_ID = /^[a-z0-9]{6,40}$/;

export interface SandboxEnv {
  name: string;
  value: string;
  placeholder: boolean;
}

export interface SandboxService {
  name: string;
  role: 'primary' | 'dependency';
  kind: (typeof SANDBOX_KINDS)[number];
  image: string;
  ports: number[];
  env: SandboxEnv[];
  args: string[];
  memoryMb: number;
  ready: { port: number | null; path: string };
}

export interface SandboxSpec {
  name: string;
  services: SandboxService[];
}

export interface SandboxAssertion {
  target: string;
  path: string;
  op: string;
  value: string;
}

export interface SandboxHttpStep {
  kind: 'http';
  name: string;
  method: string;
  url: string;
  headers: { name: string; value: string }[];
  body: string;
  assertions: SandboxAssertion[];
  observe: { headers: string[]; values: string[] };
}

export interface SandboxProtocolStep {
  kind: 'protocol';
  name: string;
  service: string;
  op: (typeof SANDBOX_OPS)[number];
  subject: string;
  query: string;
  key: string;
  assertions: SandboxAssertion[];
}

export type SandboxStep = SandboxHttpStep | SandboxProtocolStep;

export interface LoadStage {
  fromSec: number;
  toSec: number;
  fromRps: number;
  toRps: number;
}

export interface SandboxLoad {
  step: number;
  stages: LoadStage[];
  concurrency: number;
  abortErrorPct: number;
  abortP95Ms: number;
}

export interface SandboxPlan {
  type: string;
  timeoutMs: number;
  stopOnFailure: boolean;
  steps: SandboxStep[];
  load: SandboxLoad | null;
}

export interface SandboxJobRequest {
  id: string;
  kind: 'sandbox';
  label: string;
  timeoutMs: number;
  runId: string;
  fingerprint: string;
  spec: SandboxSpec;
  plan: SandboxPlan;
}

export interface AgentDockerReport {
  available: boolean;
  version?: string;
  error?: string;
}

export interface AgentSandboxReport {
  enabled: boolean;
  docker: AgentDockerReport;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export function specFingerprint(spec: SandboxSpec): string {
  const text = canonical(spec);
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let index = 0; index < text.length; index += 1) {
    low = (low ^ text.charCodeAt(index)) >>> 0;
    const lowProduct = Math.imul(low, 0x1b3) >>> 0;
    const carry = Math.floor((low * 0x1b3) / 0x100000000);
    high = (Math.imul(high, 0x1b3) + Math.imul(low, 0x100) + carry) >>> 0;
    low = lowProduct;
  }
  return `${high.toString(16).padStart(8, '0')}${low.toString(16).padStart(8, '0')}`;
}

function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max;
}

function port(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

export function refuseSandboxSpec(spec: unknown): string | null {
  const value = spec as Partial<SandboxSpec> | null;
  if (!value || typeof value !== 'object') return 'spec';
  if (!text(value.name, 31) || !SERVICE_NAME.test(value.name)) return 'spec name';
  if (!Array.isArray(value.services) || !value.services.length || value.services.length > SANDBOX_LIMITS.services) return 'services';
  const names = new Set<string>();
  let primaries = 0;
  for (const service of value.services as Partial<SandboxService>[]) {
    if (!service || typeof service !== 'object') return 'service';
    if (!text(service.name, 31) || !SERVICE_NAME.test(service.name) || names.has(service.name)) return 'service name';
    names.add(service.name);
    if (service.role !== 'primary' && service.role !== 'dependency') return 'role';
    if (service.role === 'primary') primaries += 1;
    if (!(SANDBOX_KINDS as readonly string[]).includes(String(service.kind))) return 'kind';
    if (!text(service.image, 300) || !IMAGE_PATTERN.test(service.image)) return 'image';
    if (!Array.isArray(service.ports) || service.ports.length > SANDBOX_LIMITS.ports || !service.ports.every(port)) return 'ports';
    if (!Array.isArray(service.env) || service.env.length > SANDBOX_LIMITS.env) return 'env';
    for (const entry of service.env) {
      if (!entry || !text(entry.name, 128) || !ENV_NAME.test(entry.name)) return 'env name';
      if (!text(entry.value, SANDBOX_LIMITS.valueLength) || /[\r\n\0]/.test(entry.value)) return 'env value';
      if (typeof entry.placeholder !== 'boolean') return 'env placeholder';
    }
    if (!Array.isArray(service.args) || service.args.length > SANDBOX_LIMITS.args || !service.args.every((arg) => text(arg, 500) && !arg.includes('\0'))) return 'args';
    if (typeof service.memoryMb !== 'number' || !Number.isInteger(service.memoryMb) || service.memoryMb < SANDBOX_LIMITS.memoryMb.min || service.memoryMb > SANDBOX_LIMITS.memoryMb.max) return 'memory';
    if (!service.ready || (service.ready.port !== null && (!port(service.ready.port) || !service.ports.includes(service.ready.port))) || !text(service.ready.path, 200) || (service.ready.path && (service.ready.port === null || !service.ready.path.startsWith('/')))) return 'ready';
  }
  if (primaries !== 1) return 'primary';
  return null;
}

function refuseAssertions(assertions: unknown): boolean {
  return !Array.isArray(assertions) || assertions.length > SANDBOX_LIMITS.assertions || !assertions.every((item) => item && text(item.target, 20) && text(item.path, 300) && text(item.op, 20) && text(item.value, 2000));
}

export function refuseSandboxPlan(plan: unknown, services: readonly string[]): string | null {
  const value = plan as Partial<SandboxPlan> | null;
  if (!value || typeof value !== 'object') return 'plan';
  if (!text(value.type, 20)) return 'type';
  if (typeof value.timeoutMs !== 'number' || value.timeoutMs < 500 || value.timeoutMs > 60_000) return 'step timeout';
  if (typeof value.stopOnFailure !== 'boolean') return 'stop on failure';
  if (!Array.isArray(value.steps) || !value.steps.length || value.steps.length > SANDBOX_LIMITS.steps) return 'steps';
  for (const step of value.steps as Partial<SandboxStep>[]) {
    if (!step || !text(step.name, 80)) return 'step';
    if (step.kind === 'http') {
      if (!text(step.method, 10) || !/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(step.method)) return 'method';
      if (!text(step.url, 2000) || !step.url.startsWith('{{base}}')) return 'url';
      if (!Array.isArray(step.headers) || step.headers.length > SANDBOX_LIMITS.headers || !step.headers.every((header) => header && text(header.name, 200) && text(header.value, SANDBOX_LIMITS.valueLength))) return 'headers';
      if (!text(step.body, SANDBOX_LIMITS.bodyLength)) return 'body';
      if (refuseAssertions(step.assertions)) return 'assertions';
      if (!step.observe || !Array.isArray(step.observe.headers) || !Array.isArray(step.observe.values) || step.observe.headers.length > 20 || step.observe.values.length > 30) return 'observe';
    } else if (step.kind === 'protocol') {
      if (!text(step.service, 31) || !services.includes(step.service)) return 'service';
      if (!(SANDBOX_OPS as readonly string[]).includes(String(step.op))) return 'op';
      if (!text(step.subject, 200) || !text(step.query, 10_000) || !text(step.key, 200)) return 'protocol fields';
      if (refuseAssertions(step.assertions)) return 'assertions';
    } else return 'step kind';
  }
  if (value.load !== null) {
    const load = value.load as Partial<SandboxLoad> | undefined;
    if (!load || typeof load !== 'object') return 'load';
    if (typeof load.step !== 'number' || !Number.isInteger(load.step) || load.step < 0 || load.step >= value.steps.length || value.steps[load.step]?.kind !== 'http') return 'load step';
    if (!Array.isArray(load.stages) || !load.stages.length || load.stages.length > SANDBOX_LIMITS.stages) return 'stages';
    for (const stage of load.stages) {
      if (!stage || ![stage.fromSec, stage.toSec, stage.fromRps, stage.toRps].every((part) => typeof part === 'number' && Number.isFinite(part) && part >= 0)) return 'stage';
      if (stage.toSec <= stage.fromSec || stage.toSec > SANDBOX_LIMITS.durationSec || stage.fromRps > SANDBOX_LIMITS.rps || stage.toRps > SANDBOX_LIMITS.rps) return 'stage';
    }
    if (typeof load.concurrency !== 'number' || !Number.isInteger(load.concurrency) || load.concurrency < 1 || load.concurrency > SANDBOX_LIMITS.concurrency) return 'concurrency';
    if (typeof load.abortErrorPct !== 'number' || load.abortErrorPct <= 0 || load.abortErrorPct > 100) return 'abort error rate';
    if (typeof load.abortP95Ms !== 'number' || load.abortP95Ms < 10) return 'abort latency';
  }
  return null;
}

export function refuseSandboxJob(job: Partial<SandboxJobRequest> | null | undefined): string | null {
  if (!job || job.kind !== 'sandbox') return `unknown kind ${String(job?.kind)}`;
  if (typeof job.runId !== 'string' || !RUN_ID.test(job.runId)) return 'run id';
  if (typeof job.timeoutMs !== 'number' || job.timeoutMs < 10_000 || job.timeoutMs > SANDBOX_LIMITS.timeoutMs) return 'timeout';
  const spec = refuseSandboxSpec(job.spec);
  if (spec) return spec;
  const services = (job.spec as SandboxSpec).services.map((service) => service.name);
  const plan = refuseSandboxPlan(job.plan, services);
  if (plan) return plan;
  if (job.fingerprint !== specFingerprint(job.spec as SandboxSpec)) return 'fingerprint';
  return null;
}

export function sandboxNetwork(runId: string): string {
  return `wizmoni-sbx-${runId.slice(-12)}`;
}

export function sandboxContainer(runId: string, service: string): string {
  return `wizmoni-sbx-${runId.slice(-12)}-${service}`;
}

export function sandboxNetworkArgs(runId: string): string[] {
  return ['network', 'create', '--driver', 'bridge', '--label', `wizmoni.sandbox=${runId}`, sandboxNetwork(runId)];
}

export function sandboxRunArgs(runId: string, service: SandboxService, envFile: string | null): string[] {
  const args = [
    'run',
    '--detach',
    '--pull',
    'missing',
    '--name',
    sandboxContainer(runId, service.name),
    '--network',
    sandboxNetwork(runId),
    '--network-alias',
    service.name,
    '--label',
    `wizmoni.sandbox=${runId}`,
    '--label',
    `wizmoni.service=${service.name}`,
    '--memory',
    `${service.memoryMb}m`,
    '--pids-limit',
    '1024',
    '--security-opt',
    'no-new-privileges',
  ];
  for (const published of service.ports) args.push('--publish', `127.0.0.1::${published}`);
  if (envFile) args.push('--env-file', envFile);
  args.push(service.image, ...service.args);
  return args;
}

export function sandboxListArgs(runId: string | null): string[] {
  return ['ps', '--all', '--quiet', '--filter', runId ? `label=wizmoni.sandbox=${runId}` : 'label=wizmoni.sandbox'];
}

export function sandboxRemoveArgs(ids: string[]): string[] {
  return ['rm', '--force', '--volumes', ...ids];
}

export function sandboxNetworkRemoveArgs(runId: string): string[] {
  return ['network', 'rm', sandboxNetwork(runId)];
}

export function envFileText(env: SandboxEnv[], values: Record<string, string>): { text: string; missing: string[] } {
  const lines: string[] = [];
  const missing: string[] = [];
  for (const entry of env) {
    const value = entry.placeholder ? values[entry.name] : entry.value;
    if (value === undefined) {
      missing.push(entry.name);
      continue;
    }
    if (/[\r\n\0]/.test(value)) {
      missing.push(entry.name);
      continue;
    }
    lines.push(`${entry.name}=${value}`);
  }
  return { text: lines.length ? `${lines.join('\n')}\n` : '', missing };
}

export function parseEnvFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (!ENV_NAME.test(name)) continue;
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    values[name] = value;
  }
  return values;
}

export type SandboxEvent =
  | { t: 'log'; level: 'info' | 'warn' | 'error'; text: string }
  | { t: 'service'; name: string; state: 'starting' | 'ready' | 'failed'; port: number | null; ms: number | null; detail: string }
  | {
      t: 'step';
      index: number;
      state: 'running' | 'passed' | 'failed' | 'skipped';
      ms: number | null;
      status: number | null;
      error: string | null;
      assertions: { label: string; ok: boolean; actual: string }[];
      observation: { status: number | null; headers: Record<string, string>; shape: unknown; values: Record<string, string> } | null;
    }
  | { t: 'point'; at: number; sent: number; ok: number; failed: number; p50: number | null; p95: number | null; p99: number | null }
  | { t: 'done'; reason: (typeof SANDBOX_END_REASONS)[number]; error: string | null };

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function record(value: unknown, entries: number, max: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, entries)) if (typeof item === 'string') out[key.slice(0, 300)] = item.slice(0, max);
  return out;
}

export function parseSandboxEvent(line: string): SandboxEvent | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  switch (raw.t) {
    case 'log':
      return { t: 'log', level: raw.level === 'warn' || raw.level === 'error' ? raw.level : 'info', text: clip(raw.text, 2000) };
    case 'service':
      if (typeof raw.name !== 'string' || !['starting', 'ready', 'failed'].includes(String(raw.state))) return null;
      return { t: 'service', name: clip(raw.name, 31), state: raw.state as 'starting' | 'ready' | 'failed', port: finiteOrNull(raw.port), ms: finiteOrNull(raw.ms), detail: clip(raw.detail, 2000) };
    case 'step': {
      if (typeof raw.index !== 'number' || !Number.isInteger(raw.index) || raw.index < 0 || raw.index >= SANDBOX_LIMITS.steps) return null;
      if (!['running', 'passed', 'failed', 'skipped'].includes(String(raw.state))) return null;
      const assertions = Array.isArray(raw.assertions)
        ? (raw.assertions as unknown[]).slice(0, SANDBOX_LIMITS.assertions).flatMap((item) => {
            const entry = item as Record<string, unknown> | null;
            return entry && typeof entry.ok === 'boolean' ? [{ label: clip(entry.label, 300), ok: entry.ok, actual: clip(entry.actual, 300) }] : [];
          })
        : [];
      const observed = raw.observation as Record<string, unknown> | null | undefined;
      const observation = observed && typeof observed === 'object' ? { status: finiteOrNull(observed.status), headers: record(observed.headers, 20, 500), shape: observed.shape ?? null, values: record(observed.values, 30, 500) } : null;
      return { t: 'step', index: raw.index, state: raw.state as 'running' | 'passed' | 'failed' | 'skipped', ms: finiteOrNull(raw.ms), status: finiteOrNull(raw.status), error: typeof raw.error === 'string' ? raw.error.slice(0, 2000) : null, assertions, observation };
    }
    case 'point': {
      const at = finiteOrNull(raw.at);
      if (at === null) return null;
      const count = (value: unknown) => Math.max(0, Math.round(finiteOrNull(value) ?? 0));
      return { t: 'point', at, sent: count(raw.sent), ok: count(raw.ok), failed: count(raw.failed), p50: finiteOrNull(raw.p50), p95: finiteOrNull(raw.p95), p99: finiteOrNull(raw.p99) };
    }
    case 'done':
      if (!(SANDBOX_END_REASONS as readonly string[]).includes(String(raw.reason))) return null;
      return { t: 'done', reason: raw.reason as (typeof SANDBOX_END_REASONS)[number], error: typeof raw.error === 'string' ? raw.error.slice(0, 2000) : null };
    default:
      return null;
  }
}

export function sandboxReport(value: unknown): AgentSandboxReport {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const docker = (raw.docker && typeof raw.docker === 'object' ? raw.docker : {}) as Record<string, unknown>;
  return {
    enabled: raw.enabled === true,
    docker: {
      available: docker.available === true,
      version: typeof docker.version === 'string' ? docker.version.slice(0, 60) : undefined,
      error: typeof docker.error === 'string' ? docker.error.slice(0, 200) : undefined,
    },
  };
}

export const SANDBOX_AGENT_VERSION = '1.2.0';

export function agentSupportsSandbox(version: string | null | undefined): boolean {
  if (!version) return false;
  const [major, minor] = version.split('.').map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return false;
  return major > 1 || (major === 1 && minor >= 2);
}
