import type { AgentSandboxReport, SANDBOX_KINDS, SandboxEnv, SandboxHttpStep, SandboxJobRequest, SandboxLoad, SandboxPlan, SandboxProtocolStep, SandboxService, SandboxSpec } from '@/core/agent/sandbox';
import { SANDBOX_LIMITS, agentSupportsSandbox, refuseSandboxJob, specFingerprint } from '@/core/agent/sandbox';
import { capStages, loadStages, stagesDuration } from './load';
import type { ProtocolKind } from './generate';
import type { ScenarioSettings, ScenarioType, TestStep } from './model';
import { isLoadType, sandboxSpecSchema } from './model';
import { effectiveCaps } from './risk';

export type SandboxKind = (typeof SANDBOX_KINDS)[number];

export const OFFICIAL_IMAGES: Record<ProtocolKind, string> = {
  nats: 'nats',
  redis: 'redis',
  postgres: 'postgres',
  clickhouse: 'clickhouse/clickhouse-server',
};

export const DEFAULT_PORTS: Record<ProtocolKind, number[]> = {
  nats: [4222, 8222],
  redis: [6379],
  postgres: [5432],
  clickhouse: [8123, 9000],
};

export const READY_PORT: Record<ProtocolKind, number> = { nats: 4222, redis: 6379, postgres: 5432, clickhouse: 8123 };
export const SERVICE_PORT = 8080;
export const DEFAULT_MEMORY_MB = 1024;

export interface Note {
  key: string;
  params: Record<string, string>;
}

export interface PrimaryFacts {
  name: string;
  kind: SandboxKind;
  image: string | null;
  imageSource: 'revision' | 'deploy' | 'container' | 'official' | null;
  args: string[];
  env: { name: string; secret: boolean }[];
  ports: number[];
  memoryMb: number | null;
  healthPath: string;
  cloudRun: boolean;
  version: string | null;
  jetstream: boolean;
}

export interface DependencyFacts {
  name: string;
  kind: ProtocolKind;
  version: string | null;
  jetstream: boolean;
}

export function serviceName(name: string, taken: Set<string> = new Set()): string {
  let base = name
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+/g, '-')
    .replace(/-$/, '')
    .slice(0, 24);
  if (!base) base = 'service';
  let candidate = base;
  for (let index = 2; taken.has(candidate); index += 1) candidate = `${base.slice(0, 22)}-${index}`;
  taken.add(candidate);
  return candidate;
}

export function versionTag(kind: ProtocolKind, version: string | null): string | null {
  if (!version) return null;
  const clean = version.trim().replace(/^v/i, '');
  const match = kind === 'clickhouse' ? /^\d+(?:\.\d+){1,3}/.exec(clean) : kind === 'postgres' ? /^\d+(?:\.\d+)?/.exec(clean) : /^\d+\.\d+(?:\.\d+)?/.exec(clean);
  return match ? match[0] : null;
}

export function officialImage(kind: ProtocolKind, version: string | null): { image: string; pinned: boolean } {
  const tag = versionTag(kind, version);
  return { image: `${OFFICIAL_IMAGES[kind]}:${tag ?? 'latest'}`, pinned: tag !== null };
}

export function memoryMbOf(limit: string | null | undefined): number | null {
  if (!limit) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(Ki|Mi|Gi|Ti|K|M|G|T)?i?$/i.exec(limit.trim());
  if (!match) return null;
  const value = Number(match[1]);
  const unit = (match[2] ?? '').toLowerCase();
  const mb = unit.startsWith('k') ? value / 1024 : unit.startsWith('m') ? value : unit.startsWith('g') ? value * 1024 : unit.startsWith('t') ? value * 1024 * 1024 : value / 1048576;
  const rounded = Math.round(mb);
  return Math.min(SANDBOX_LIMITS.memoryMb.max, Math.max(SANDBOX_LIMITS.memoryMb.min, rounded));
}

function datastoreService(name: string, kind: ProtocolKind, version: string | null, jetstream: boolean, role: SandboxService['role'], notes: Note[]): SandboxService {
  const official = officialImage(kind, version);
  if (!official.pinned) notes.push({ key: 'tests.sandbox.note.latest', params: { name } });
  const env: SandboxEnv[] = [];
  if (kind === 'postgres') env.push({ name: 'POSTGRES_HOST_AUTH_METHOD', value: 'trust', placeholder: false });
  if (kind === 'clickhouse') env.push({ name: 'CLICKHOUSE_SKIP_USER_SETUP', value: '1', placeholder: false });
  return {
    name,
    role,
    kind,
    image: official.image,
    ports: DEFAULT_PORTS[kind],
    env,
    args: kind === 'nats' && jetstream ? ['--jetstream', '--http_port', '8222'] : [],
    memoryMb: kind === 'clickhouse' ? 2048 : 512,
    ready: { port: READY_PORT[kind], path: kind === 'clickhouse' ? '/ping' : '' },
  };
}

export function draftSandbox(primary: PrimaryFacts, dependencies: DependencyFacts[]): { spec: SandboxSpec; notes: Note[] } {
  const notes: Note[] = [];
  const taken = new Set<string>();
  const primaryName = serviceName(primary.name, taken);
  let main: SandboxService;
  if (primary.kind === 'nats' || primary.kind === 'redis' || primary.kind === 'postgres' || primary.kind === 'clickhouse') {
    main = datastoreService(primaryName, primary.kind, primary.version, primary.jetstream, 'primary', notes);
  } else {
    const ports = primary.ports.length ? primary.ports.slice(0, SANDBOX_LIMITS.ports) : primary.kind === 'worker' ? [] : [SERVICE_PORT];
    const env: SandboxEnv[] = [];
    if (primary.cloudRun && ports[0]) env.push({ name: 'PORT', value: String(ports[0]), placeholder: false });
    for (const entry of primary.env.slice(0, SANDBOX_LIMITS.env - env.length)) {
      if (env.some((item) => item.name === entry.name)) continue;
      env.push({ name: entry.name, value: '', placeholder: true });
    }
    if (!primary.image) notes.push({ key: 'tests.sandbox.note.image', params: { name: primaryName } });
    else if (primary.imageSource === 'deploy') notes.push({ key: 'tests.sandbox.note.deployImage', params: { name: primaryName } });
    if (primary.env.some((entry) => entry.secret)) notes.push({ key: 'tests.sandbox.note.secrets', params: { count: String(primary.env.filter((entry) => entry.secret).length) } });
    if (!primary.ports.length && primary.kind !== 'worker') notes.push({ key: 'tests.sandbox.note.port', params: { port: String(SERVICE_PORT) } });
    const readyPort = ports[0] ?? null;
    main = {
      name: primaryName,
      role: 'primary',
      kind: primary.kind,
      image: primary.image ?? '',
      ports,
      env,
      args: primary.args.slice(0, SANDBOX_LIMITS.args),
      memoryMb: primary.memoryMb ?? DEFAULT_MEMORY_MB,
      ready: { port: readyPort, path: readyPort !== null && primary.healthPath.startsWith('/') ? primary.healthPath : '' },
    };
  }
  const services: SandboxService[] = [main];
  for (const dependency of dependencies) {
    if (services.length >= SANDBOX_LIMITS.services) {
      notes.push({ key: 'tests.sandbox.note.tooMany', params: { count: String(SANDBOX_LIMITS.services) } });
      break;
    }
    services.push(datastoreService(serviceName(dependency.name, taken), dependency.kind, dependency.version, dependency.jetstream, 'dependency', notes));
  }
  return { spec: { name: primaryName, services }, notes };
}

export function checkSpec(spec: unknown): { ok: true; spec: SandboxSpec } | { ok: false; error: string } {
  const parsed = sandboxSpecSchema.safeParse(spec);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '';
    return { ok: false, error: /^tests\.error\.[a-zA-Z]+$/.test(message) ? message : 'tests.error.spec' };
  }
  return { ok: true, spec: parsed.data as SandboxSpec };
}

export function placeholdersOf(spec: SandboxSpec): string[] {
  return [...new Set(spec.services.flatMap((service) => service.env.filter((entry) => entry.placeholder).map((entry) => entry.name)))];
}

export function secretsUsed(steps: TestStep[]): string[] {
  const text = JSON.stringify(steps);
  return [...new Set([...text.matchAll(/\{\{\s*secret\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)].map((match) => match[1]))];
}

export interface AgentFacts {
  online: boolean;
  version: string | null;
  sandbox: AgentSandboxReport;
}

export function sandboxReadiness(agent: AgentFacts | null, spec: unknown): Note[] {
  const reasons: Note[] = [];
  if (!agent) reasons.push({ key: 'tests.sandbox.reason.noAgent', params: {} });
  else if (!agent.online) reasons.push({ key: 'tests.sandbox.reason.offline', params: {} });
  else if (!agentSupportsSandbox(agent.version)) reasons.push({ key: 'tests.sandbox.reason.update', params: { version: agent.version ?? '?' } });
  else if (!agent.sandbox.enabled) reasons.push({ key: 'tests.sandbox.reason.optIn', params: {} });
  else if (!agent.sandbox.docker.available) reasons.push({ key: 'tests.sandbox.reason.docker', params: { error: agent.sandbox.docker.error ?? '' } });
  if (spec === null || spec === undefined) reasons.push({ key: 'tests.sandbox.reason.noSpec', params: {} });
  else {
    const checked = checkSpec(spec);
    if (!checked.ok) reasons.push({ key: 'tests.sandbox.reason.spec', params: { error: checked.error } });
  }
  return reasons;
}

function sandboxSteps(steps: TestStep[], primary: string, runId: string): (SandboxHttpStep | SandboxProtocolStep)[] {
  return steps.map((step, index) => {
    const name = step.name || `#${index + 1}`;
    if (step.kind === 'http') {
      return {
        kind: 'http',
        name,
        method: step.method,
        url: step.url,
        headers: step.headers.map((header) => ({ name: header.name, value: header.value })),
        body: step.body,
        assertions: step.assertions.map((assertion) => ({ ...assertion })),
        observe: step.compare || step.contract ? { headers: step.compare?.headers ?? ['content-type'], values: step.compare?.values ?? [] } : { headers: [], values: [] },
      };
    }
    return {
      kind: 'protocol',
      name,
      service: primary,
      op: step.op,
      subject: step.subject.replace(/\{\{\s*run\s*\}\}/g, runId),
      query: step.query,
      key: step.key.replace(/\{\{\s*run\s*\}\}/g, runId),
      assertions: step.assertions.map((assertion) => ({ ...assertion })),
    };
  });
}

export function sandboxLoad(type: ScenarioType, settings: ScenarioSettings): SandboxLoad | null {
  if (!isLoadType(type)) return null;
  const caps = effectiveCaps('sandbox', settings.guardrails);
  const stages = capStages(loadStages(type, settings.load), caps);
  return {
    step: settings.load.step,
    stages,
    concurrency: settings.load.concurrency,
    abortErrorPct: settings.guardrails.abortErrorPct,
    abortP95Ms: settings.guardrails.abortP95Ms,
  };
}

export function sandboxTimeout(plan: SandboxPlan): number {
  const loadMs = plan.load ? stagesDuration(plan.load.stages) * 1000 : 0;
  const stepMs = plan.steps.length * plan.timeoutMs;
  return Math.min(SANDBOX_LIMITS.timeoutMs, 20 * 60_000 + loadMs + stepMs);
}

export function sandboxJob(input: { runId: string; label: string; type: ScenarioType; steps: TestStep[]; settings: ScenarioSettings; spec: SandboxSpec }): Omit<SandboxJobRequest, 'id'> {
  const primary = input.spec.services.find((service) => service.role === 'primary')?.name ?? input.spec.services[0]?.name ?? '';
  const plan: SandboxPlan = {
    type: input.type,
    timeoutMs: input.settings.timeoutMs,
    stopOnFailure: input.settings.stopOnFailure,
    steps: sandboxSteps(input.steps, primary, input.runId),
    load: sandboxLoad(input.type, input.settings),
  };
  return { kind: 'sandbox', label: input.label.slice(0, 200), timeoutMs: sandboxTimeout(plan), runId: input.runId, fingerprint: specFingerprint(input.spec), spec: input.spec, plan };
}

export function refuseJob(job: Omit<SandboxJobRequest, 'id'>): string | null {
  return refuseSandboxJob({ ...job, id: 'pending' });
}
