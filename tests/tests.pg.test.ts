import type { Prisma, TestRun } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { specFingerprint } from '@/core/agent/sandbox';
import type { SandboxSpec } from '@/core/agent/sandbox';
import type { HttpStep, Observation, ProtocolStep, RunSummary, ScenarioInput, StepResult } from '@/core/tests/model';
import { scenarioInputSchema } from '@/core/tests/model';
import { NOT_STORED } from '@/core/tests/assertions';
import type { prisma as Client } from '@/services/db/client';
import type * as RegistryModule from '@/services/agent/registry';
import type * as RevisionsModule from '@/services/revisions/read';
import type * as ProtocolModule from '@/services/tests/protocol';
import type * as RunnerModule from '@/services/tests/runner';
import type * as RunsModule from '@/services/tests/runs';
import type * as SandboxModule from '@/services/tests/sandbox';
import type * as ScenariosModule from '@/services/tests/scenarios';

const url = process.env.WIZMONI_TEST_DATABASE_URL;
const SECRET = 'tests-pg-secret-long-enough-for-wizmoni';
const BASE = 'https://orders.example.test';
const AGENT_URL = new URL('../public/wizmoni-agent.mjs', import.meta.url).href;

const driver = vi.hoisted(() => ({ ran: [] as string[] }));

vi.mock('@/services/tests/protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof ProtocolModule>()),
  protocolDriver: vi.fn((resource: { kind: string }) =>
    resource.kind === 'redis'
      ? {
          run: async (step: ProtocolStep) => {
            driver.ran.push(step.op === 'query' ? `query ${step.query}` : step.op);
            if (step.op === 'info') return { ms: 2, value: '7.2.4', count: null };
            if (step.op === 'query') return { ms: 3, value: '42', count: 42 };
            return { ms: 1, value: 'PONG', count: null };
          },
        }
      : null,
  ),
}));

vi.mock('@/services/revisions/read', async (importOriginal) => ({
  ...(await importOriginal<typeof RevisionsModule>()),
  revisionsOf: vi.fn(async () => {
    throw new Error('revisions are not read in these tests');
  }),
}));

interface AgentModule {
  AGENT_VERSION: string;
  refuseSandboxJob(job: unknown): string | null;
  runSandboxJob(job: unknown, deps: unknown): Promise<{ reason: string; error: string | null }>;
}

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}

const net = { calls: [] as Call[], state: 'open', numericId: false, slowStarted: null as null | (() => void) };

const ORDERS_DOC = {
  openapi: '3.0.3',
  paths: {
    '/orders': {
      get: {
        operationId: 'listOrders',
        parameters: [{ name: 'limit', in: 'query', required: true, example: 1 }],
        responses: {
          '200': {
            content: { 'application/json': { schema: { type: 'object', required: ['id', 'state'], properties: { id: { type: 'string' }, state: { type: 'string' }, total: { type: 'number' } } } } },
          },
        },
      },
    },
  },
};

function answer(target: URL, init: RequestInit): Response | Promise<Response> {
  if (target.origin === BASE) {
    if (target.pathname === '/healthz') return new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } });
    if (target.pathname === '/orders') return Response.json({ id: net.numericId ? 7 : `ord-${net.calls.length}`, state: net.state, total: 12.5 }, { headers: { 'x-request-id': `req-${net.calls.length}` } });
    if (target.pathname === '/openapi.json') return Response.json(ORDERS_DOC);
    if (target.pathname === '/slow') {
      return new Promise((_, reject) => {
        net.slowStarted?.();
        init.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')), { once: true });
      });
    }
  }
  if (target.origin === 'https://elsewhere.example.test' && target.pathname === '/ping') return new Response(null, { status: 204 });
  return new Response('not found', { status: 404 });
}

function http(name: string, path: string, overrides: Partial<HttpStep> = {}): HttpStep {
  return { kind: 'http', name, method: 'GET', url: path.startsWith('http') ? path : `{{base}}${path}`, headers: [], body: '', auth: 'resource', assertions: [{ target: 'status', path: '', op: 'equals', value: '200' }], compare: null, contract: null, ...overrides };
}

const HEALTH = http('health', '/healthz', { assertions: [{ target: 'status', path: '', op: 'equals', value: '200' }, { target: 'body', path: '', op: 'contains', value: 'ok' }] });
const ORDERS = http('orders', '/orders?limit=1', { headers: [{ name: 'Authorization', value: 'Bearer {{secret.TOKEN}}' }], compare: { headers: ['content-type'], values: ['$.state'], ignore: ['$.id'] } });

const SPEC: SandboxSpec = {
  name: 'orders-api',
  services: [{ name: 'orders-api', role: 'primary', kind: 'api', image: 'registry.example.com/orders-api:1.4.2', ports: [8080], env: [{ name: 'TOKEN', value: '', placeholder: true }], args: [], memoryMb: 512, ready: { port: 8080, path: '/healthz' } }],
};

function input(overrides: Record<string, unknown>): ScenarioInput {
  return scenarioInputSchema.parse({ name: 'orders smoke', type: 'smoke', target: 'existing', steps: [HEALTH], settings: { baseUrl: BASE }, ...overrides });
}

describe.skipIf(!url)('tests on PostgreSQL', () => {
  let prisma: typeof Client;
  let runner: typeof RunnerModule;
  let scenarios: typeof ScenariosModule;
  let runs: typeof RunsModule;
  let sandbox: typeof SandboxModule;
  let registry: typeof RegistryModule;
  let agent: AgentModule;
  let postHello: (request: Request) => Promise<Response>;
  let getJobs: (request: Request) => Promise<Response>;
  let postJob: (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
  const suffix = Math.random().toString(36).slice(2, 8);
  const projects: string[] = [];
  const users: string[] = [];
  let projectId = '';
  let otherId = '';
  let apiId = '';
  let cacheId = '';
  let strangerId = '';
  let adminId = '';
  let loneId = '';
  let token = '';
  const originalSecret = process.env.AUTH_SECRET;

  const settled = async (runId: string, timeoutMs = 20_000): Promise<TestRun> => {
    const until = Date.now() + timeoutMs;
    for (;;) {
      const row = await prisma.testRun.findUniqueOrThrow({ where: { id: runId } });
      if (row.status === 'completed' && !runner.runIsLive(runId)) return row;
      if (Date.now() > until) throw new Error(`run ${runId} is still ${row.status}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  const stepsOf = (run: TestRun) => run.steps as unknown as StepResult[];
  const summaryOf = (run: TestRun) => run.summary as unknown as RunSummary;
  const start = (scenarioId: string, extra: Partial<RunnerModule.StartInput> = {}) => runner.startRun(projectId, scenarioId, { userId: adminId, canConfigure: false, trigger: 'manual', ...extra });
  const authorised = (path: string, init: RequestInit = {}) => new Request(`http://wizmoni.test${path}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  const claim = async () => {
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      const body = (await (await getJobs(authorised('/api/agent/jobs?wait=0'))).json()) as { job: ({ id: string } & Record<string, unknown>) | null };
      if (body.job) return body.job;
    }
    throw new Error('no job was queued');
  };
  const report = async (jobId: string, body: unknown) => (await postJob(authorised(`/api/agent/jobs/${jobId}`, { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: jobId }) })).json();

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_SECRET = SECRET;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init: RequestInit = {}) => {
        const target = new URL(String(input));
        net.calls.push({ url: target.toString(), method: init.method ?? 'GET', headers: Object.fromEntries(new Headers(init.headers).entries()) });
        return answer(target, init);
      }),
    );
    ({ prisma } = await import('@/services/db/client'));
    runner = await import('@/services/tests/runner');
    scenarios = await import('@/services/tests/scenarios');
    runs = await import('@/services/tests/runs');
    sandbox = await import('@/services/tests/sandbox');
    registry = await import('@/services/agent/registry');
    agent = (await import(AGENT_URL)) as AgentModule;
    postHello = (await import('@/app/api/agent/hello/route')).POST;
    getJobs = (await import('@/app/api/agent/jobs/route')).GET;
    postJob = (await import('@/app/api/agent/jobs/[id]/route')).POST;

    const slug = `tests-pg-${suffix}`;
    await prisma.project.deleteMany({ where: { slug: { startsWith: 'tests-pg-' } } });
    projectId = (await prisma.project.create({ data: { slug, name: 'Tests PG' } })).id;
    otherId = (await prisma.project.create({ data: { slug: `${slug}-other`, name: 'Tests PG other' } })).id;
    projects.push(projectId, otherId);
    const resource = async (name: string, kind: string, config: Prisma.InputJsonObject, owner = projectId) => (await prisma.resource.create({ data: { projectId: owner, kind, name, config } })).id;
    apiId = await resource('orders-api', 'api', { platform: 'none', health: { target: `${BASE}/healthz`, headers: [{ name: 'X-Team', value: 'orders' }] } });
    cacheId = await resource('orders-cache', 'redis', { address: 'redis://orders-cache.test:6379' });
    strangerId = await resource('payments-api', 'api', { platform: 'none' }, otherId);
    await prisma.resourceState.create({ data: { resourceId: cacheId, status: 'UP', derived: { version: '7.2.4' } } });
    await prisma.relation.create({ data: { projectId, fromId: apiId, toId: cacheId, kind: 'uses', config: {} } });
    await prisma.deployMarker.create({ data: { projectId, resourceId: apiId, source: 'manual', image: 'registry.example.com/orders-api:1.4.2' } });
    const user = async (name: string) => {
      const created = await prisma.user.create({ data: { email: `${name}-${suffix}@example.test`, name: `${name} ${suffix}`, passwordHash: 'x', allProjects: true, role: 'ADMIN' } });
      users.push(created.id);
      return created.id;
    };
    adminId = await user('tests-admin');
    loneId = await user('tests-lone');
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (originalSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = originalSecret;
    if (!prisma) return;
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    net.calls.length = 0;
    net.state = 'open';
    net.numericId = false;
    driver.ran.length = 0;
  });

  it('proposes scenarios from what the resource exposes and drafts a sandbox from the project', async () => {
    const proposals = await scenarios.proposalsFor(projectId, apiId);
    expect(proposals?.map((proposal) => proposal.type)).toEqual(expect.arrayContaining(['smoke', 'contract', 'load']));
    expect(net.calls.find((call) => call.url === `${BASE}/openapi.json`)?.headers['x-team']).toBe('orders');
    expect(await scenarios.proposalsFor(otherId, apiId)).toBeNull();
    const draft = await sandbox.draftSpec(projectId, apiId);
    expect(draft?.spec.services.map((service) => `${service.role} ${service.name} ${service.image}`)).toEqual(['primary orders-api registry.example.com/orders-api:1.4.2', 'dependency orders-cache redis:7.2.4']);
    expect(draft?.notes.map((note) => note.key)).toEqual(expect.arrayContaining(['tests.sandbox.note.deployImage', 'tests.sandbox.note.port']));
    await expect(scenarios.saveScenario(projectId, null, input({ resourceId: strangerId }), adminId)).rejects.toThrow('tests.error.resource');
    await expect(scenarios.saveScenario(projectId, null, input({ steps: [http('create', '/orders', { method: 'POST' })], schedule: { cron: '*/5 * * * *', timeZone: 'UTC', enabled: true } }), adminId)).rejects.toThrow('tests.error.scheduleRisky');
    await expect(scenarios.saveScenario(projectId, null, input({ settings: { baseUrl: '' } }), adminId)).rejects.toThrow('tests.error.baseUrl');
  });

  it('runs a read-only scenario on the existing system, records the baseline and keeps answers and secrets out', async () => {
    const id = await scenarios.saveScenario(projectId, null, input({ resourceId: apiId, steps: [HEALTH, ORDERS, http('elsewhere', 'https://elsewhere.example.test/ping', { assertions: [{ target: 'status', path: '', op: 'equals', value: '204' }] })], secrets: [{ name: 'TOKEN', value: 'tok-1' }] }), adminId);
    const started = await start(id);
    expect(started.target).toBe('existing');
    const run = await settled(started.id);
    expect(run).toMatchObject({ verdict: 'passed', endReason: 'finished', trigger: 'manual', startedById: adminId });
    const steps = stepsOf(run);
    expect(steps.map((step) => step.state)).toEqual(['passed', 'passed', 'passed']);
    expect(steps[0].assertions.find((outcome) => outcome.label.startsWith('body'))?.actual).toBe(NOT_STORED);
    expect(steps[1].observation?.values).toEqual({ '$.state': 'open' });
    expect(summaryOf(run).baselineRecorded).toBe(true);
    const health = net.calls.find((call) => call.url === `${BASE}/healthz`);
    const orders = net.calls.find((call) => call.url === `${BASE}/orders?limit=1`);
    const elsewhere = net.calls.find((call) => call.url === 'https://elsewhere.example.test/ping');
    expect(health?.headers['x-team']).toBe('orders');
    expect(orders?.headers).toMatchObject({ 'x-team': 'orders', authorization: 'Bearer tok-1' });
    expect(elsewhere?.headers['x-team']).toBeUndefined();
    expect(elsewhere?.headers.authorization).toBeUndefined();
    const scenario = await prisma.testScenario.findUniqueOrThrow({ where: { id } });
    expect(JSON.stringify(run)).not.toMatch(/tok-1|ord-\d/);
    expect(JSON.stringify(scenario)).not.toContain('tok-1');
    expect((scenario.baseline as unknown as { steps: Record<string, Observation> }).steps['GET {{base}}/orders?limit=1'].values).toEqual({ '$.state': 'open' });
    expect(scenario.lastRunAt).not.toBeNull();
    const detail = await runs.runDetail(projectId, started.id);
    expect(detail).toMatchObject({ verdict: 'passed', level: 'read-only', resourceName: 'orders-api', live: false, scenarioExists: true });
    expect(await runs.runDetail(otherId, started.id)).toBeNull();
  }, 30_000);

  it('fails on a changed value and takes the new answer as the baseline when asked', async () => {
    const id = (await prisma.testScenario.findFirstOrThrow({ where: { projectId, name: 'orders smoke' } })).id;
    net.state = 'paid';
    const changed = await settled((await start(id)).id);
    expect(changed.verdict).toBe('failed');
    const orders = stepsOf(changed)[1];
    expect(orders.state).toBe('failed');
    expect(orders.diff).toEqual([expect.objectContaining({ kind: 'value', path: '$.state', expected: 'open', actual: 'paid', breaking: true })]);
    await expect(scenarios.acceptBaseline(otherId, changed.id)).rejects.toThrow('tests.error.run');
    expect(await scenarios.acceptBaseline(projectId, changed.id)).toBe(id);
    const accepted = await settled((await start(id)).id);
    expect(accepted.verdict).toBe('passed');
    expect(stepsOf(accepted)[1].diff).toEqual([]);
  }, 30_000);

  it('checks answers against the OpenAPI document', async () => {
    const proposal = (await scenarios.proposalsFor(projectId, apiId))?.find((item) => item.type === 'contract');
    if (!proposal) throw new Error('no contract proposal');
    const id = await scenarios.saveScenario(projectId, null, { ...proposal.input, name: 'orders contract' }, adminId);
    const kept = await settled((await start(id)).id);
    expect(kept.verdict).toBe('passed');
    expect(stepsOf(kept)[0].issues).toEqual([]);
    net.numericId = true;
    const broken = await settled((await start(id)).id);
    expect(broken.verdict).toBe('failed');
    expect(stepsOf(broken)[0].issues).toEqual([{ path: '$.id', message: 'is integer but should be string' }]);
  }, 30_000);

  it('runs protocol checks through the driver without keeping query answers', async () => {
    const steps: ProtocolStep[] = [
      { kind: 'protocol', name: 'round trip', op: 'ping', subject: '', query: '', key: '', assertions: [{ target: 'latency', path: '', op: 'below', value: '1000' }] },
      { kind: 'protocol', name: 'version', op: 'info', subject: '', query: '', key: '', assertions: [{ target: 'body', path: '', op: 'contains', value: '7.2' }] },
      { kind: 'protocol', name: 'keys', op: 'query', subject: '', query: 'DBSIZE', key: '', assertions: [{ target: 'body', path: '', op: 'equals', value: '42' }] },
    ];
    const id = await scenarios.saveScenario(projectId, null, input({ name: 'cache checks', type: 'protocol', resourceId: cacheId, steps, settings: {} }), adminId);
    const run = await settled((await start(id)).id);
    expect(run.verdict).toBe('passed');
    expect(driver.ran).toEqual(['ping', 'info', 'query DBSIZE']);
    expect(stepsOf(run)[1].assertions[0].actual).toBe('7.2.4');
    expect(stepsOf(run)[2].assertions[0]).toMatchObject({ ok: true, actual: NOT_STORED });
    const wrong = await scenarios.saveScenario(projectId, null, input({ name: 'api as cache', type: 'protocol', resourceId: apiId, steps, settings: {} }), adminId);
    await expect(start(wrong)).rejects.toThrow('tests.error.protocolResource');
  }, 30_000);

  it('asks risky runs for the role and the name, then runs the load within the caps', async () => {
    const id = await scenarios.saveScenario(
      projectId,
      null,
      input({ name: 'orders load', type: 'load', resourceId: apiId, steps: [http('orders', '/orders?limit=1')], settings: { baseUrl: BASE, load: { rps: 2, durationSec: 5, rampSec: 0, concurrency: 5 } } }),
      adminId,
    );
    await expect(start(id, { confirm: 'orders-api' })).rejects.toThrow('tests.error.riskyRole');
    await expect(start(id, { canConfigure: true, confirm: 'orders' })).rejects.toThrow('tests.error.confirm');
    await expect(start(id, { canConfigure: true, target: 'sandbox' })).rejects.toThrow('tests.error.noSandbox');
    await expect(start(id, { canConfigure: true, confirm: 'orders-api', trigger: 'schedule' })).rejects.toThrow('tests.error.scheduleRisky');
    expect(await prisma.testRun.count({ where: { scenarioId: id } })).toBe(0);
    const started = await start(id, { canConfigure: true, confirm: ' orders-api ' });
    await expect(start(id, { canConfigure: true, confirm: 'orders-api' })).rejects.toThrow('tests.error.busy');
    const run = await settled(started.id);
    expect(run).toMatchObject({ verdict: 'passed', endReason: 'finished' });
    const points = run.points as unknown as { sent: number }[];
    expect(points.length).toBeGreaterThanOrEqual(4);
    expect(points.reduce((total, point) => total + point.sent, 0)).toBe(10);
    expect(summaryOf(run)).toMatchObject({ requests: 10, errorPct: 0, peakRps: 2 });
    expect(await prisma.loadTest.findUniqueOrThrow({ where: { id: run.loadTestId ?? '' } })).toMatchObject({ projectId, resourceId: apiId, source: 'scenario', format: 'wizmoni' });
    expect((run.plan as unknown as RunnerModule.RunPlan).caps).toEqual({ maxRps: 50, maxDurationSec: 600 });
  }, 30_000);

  it('stops a run when asked and closes it as aborted', async () => {
    const id = await scenarios.saveScenario(projectId, null, input({ name: 'slow path', resourceId: apiId, steps: [http('slow', '/slow'), HEALTH] }), adminId);
    const reached = new Promise<void>((resolve) => {
      net.slowStarted = resolve;
    });
    const started = await start(id);
    await reached;
    net.slowStarted = null;
    expect(await runner.abortRun(otherId, started.id)).toBe(false);
    expect(await runner.abortRun(projectId, started.id)).toBe(true);
    const run = await settled(started.id);
    expect(run).toMatchObject({ verdict: 'aborted', endReason: 'stopped' });
    expect(stepsOf(run).map((step) => step.state)).toEqual(['failed', 'skipped']);
    expect(run.abortAt).not.toBeNull();
    await expect(runner.startRun(otherId, id, { userId: adminId, canConfigure: true, trigger: 'manual' })).rejects.toThrow('tests.error.scenario');
  }, 30_000);

  it('hands a sandbox run to the paired machine and reads its events back', async () => {
    const lone = await sandbox.readinessFor(loneId, SPEC);
    expect([lone.agent, ...lone.reasons.map((reason) => reason.key)]).toEqual([null, 'tests.sandbox.reason.noAgent']);
    const { code } = await registry.openPairing(adminId, 'dev-laptop');
    const paired = await registry.redeemPairing({ code, hostname: 'dev-laptop', platform: 'darwin', agentVersion: agent.AGENT_VERSION, protocol: 1 });
    if (!paired) throw new Error('pairing failed');
    token = paired.token;
    expect((await sandbox.readinessFor(adminId, SPEC)).reasons.map((reason) => reason.key)).toEqual(['tests.sandbox.reason.optIn']);
    const hello = { protocol: 1, agentVersion: agent.AGENT_VERSION, hostname: 'dev-laptop', platform: 'darwin', claude: { available: false, flags: [] }, sandbox: { enabled: true, docker: { available: true, version: '27.3.1', error: null } } };
    expect((await postHello(authorised('/api/agent/hello', { method: 'POST', body: JSON.stringify(hello) }))).status).toBe(200);
    expect(await sandbox.readinessFor(adminId, SPEC)).toEqual({ agent: 'dev-laptop', reasons: [] });

    const id = await scenarios.saveScenario(projectId, null, input({ name: 'orders sandbox', target: 'sandbox', resourceId: apiId, steps: [HEALTH, ORDERS], settings: { baseUrl: '', sandbox: SPEC }, secrets: [{ name: 'TOKEN', value: 'tok-1' }] }), adminId);
    await expect(runner.startRun(projectId, id, { userId: loneId, canConfigure: true, trigger: 'manual' })).rejects.toThrow('tests.error.noAgent');
    const started = await start(id);
    expect(started.target).toBe('sandbox');
    const job = await claim();
    expect(job).toMatchObject({ kind: 'sandbox', runId: started.id, fingerprint: specFingerprint(SPEC) });
    expect(agent.refuseSandboxJob(job)).toBeNull();
    expect(JSON.stringify(job)).not.toMatch(/tok-1|x-team/i);

    const events: Record<string, unknown>[] = [];
    const seen: Record<string, string>[] = [];
    const outcome = await agent.runSandboxJob(job, {
      emit: (event: Record<string, unknown>) => events.push(event),
      exec: async (args: string[]) => {
        if (args[0] === 'port') return { code: 0, stdout: '127.0.0.1:49001\n', stderr: '' };
        if (args[0] === 'inspect') return { code: 0, stdout: 'true 0\n', stderr: '' };
        if (args[0] === 'ps') return { code: 0, stdout: 'abc123def456\n', stderr: '' };
        return { code: 0, stdout: '', stderr: '' };
      },
      request: async (address: string, init: { headers: Record<string, string> }) => {
        seen.push(init.headers);
        return new URL(address).pathname === '/healthz' ? { status: 200, headers: { 'content-type': 'text/plain' }, body: 'ok' } : { status: 200, headers: { 'content-type': 'application/json' }, body: '{"id":"ord-9","state":"open","total":3}' };
      },
      tcp: async () => ({ data: '+PONG\r\n', ms: 1 }),
      values: { TOKEN: 'tok-machine' },
      envPath: '~/.wizmoni-agent/sandbox.env',
      now: () => Date.now(),
      sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
      writeEnv: async (runId: string, name: string) => `/sandbox/${runId}/${name}.env`,
      removeFile: async () => undefined,
    });
    expect(outcome).toEqual({ reason: 'finished', error: null });
    expect(seen.find((headers) => headers.authorization)?.authorization).toBe('Bearer tok-machine');
    expect(seen.some((headers) => 'x-team' in headers)).toBe(false);
    const lines = events.map((event) => JSON.stringify(event));
    for (let at = 0; at < lines.length; at += 4) expect(await report(job.id, { chunks: [{ seq: at / 4, stream: 'stdout', line: lines.slice(at, at + 4).join('\n') }] })).toEqual({ ok: true });
    expect(await report(job.id, { result: { code: 0, stdout: '', stderr: '', timedOut: false } })).toEqual({ ok: true });

    const run = await settled(started.id);
    expect(run).toMatchObject({ verdict: 'passed', endReason: 'finished', agentJobId: job.id });
    expect(stepsOf(run).map((step) => step.state)).toEqual(['passed', 'passed']);
    expect(stepsOf(run)[0].assertions.find((item) => item.label.startsWith('body'))?.actual).toBe(NOT_STORED);
    const summary = summaryOf(run);
    expect(summary).toMatchObject({ fingerprint: specFingerprint(SPEC), baselineRecorded: true });
    expect(summary.services).toEqual([expect.objectContaining({ name: 'orders-api', state: 'ready' })]);
    expect(JSON.stringify(run)).not.toMatch(/tok-|ord-9/);
    expect(await prisma.agentJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ state: 'DONE' });

    const second = await start(id);
    const queued = await claim();
    expect(queued.runId).toBe(second.id);
    expect(await runner.abortRun(projectId, second.id)).toBe(true);
    const stopped = await settled(second.id);
    expect(stopped).toMatchObject({ verdict: 'aborted', endReason: 'stopped' });
    expect(await report(queued.id, { chunks: [{ seq: 0, stream: 'stdout', line: JSON.stringify({ t: 'log', level: 'info', text: 'late' }) }] })).toEqual({ ok: false, state: 'EXPIRED' });
  }, 60_000);

  it('starts due read-only schedules, skips risky ones and closes runs nobody is running', async () => {
    const due = await scenarios.saveScenario(projectId, null, input({ name: 'scheduled health', resourceId: apiId, schedule: { cron: '* * * * *', timeZone: 'UTC', enabled: true } }), adminId);
    const risky = await prisma.testScenario.create({
      data: { projectId, name: 'risky schedule', type: 'smoke', target: 'existing', steps: [http('create', '/orders', { method: 'POST' })] as unknown as Prisma.InputJsonArray, settings: { baseUrl: BASE }, schedule: '* * * * *', scheduleOn: true, scheduleById: adminId },
    });
    const past = new Date(Date.now() - 2 * 3_600_000);
    await prisma.testScenario.updateMany({ where: { id: { in: [due, risky.id] } }, data: { lastRunAt: past } });
    const stale = await prisma.testRun.create({
      data: {
        projectId,
        name: 'left behind',
        type: 'smoke',
        target: 'existing',
        status: 'running',
        plan: { type: 'smoke', target: 'existing', level: 'read-only', resourceId: null, resourceName: null, steps: [], settings: {}, stages: null, caps: { maxRps: 50, maxDurationSec: 600 } },
        steps: [{ name: 'health', target: `${BASE}/healthz`, state: 'running', startedAt: null, ms: null, status: null, error: null, assertions: [], diff: [], issues: [], observation: null }],
        heartbeatAt: new Date(Date.now() - 5 * 60_000),
      },
    });
    await runner.testTick(Date.now());
    const scheduled = await prisma.testRun.findFirstOrThrow({ where: { scenarioId: due } });
    expect(scheduled.trigger).toBe('schedule');
    expect((await settled(scheduled.id)).verdict).toBe('passed');
    expect(await prisma.testRun.count({ where: { scenarioId: risky.id } })).toBe(0);
    expect((await prisma.testScenario.findUniqueOrThrow({ where: { id: risky.id } })).lastRunAt).toEqual(past);
    const closed = await prisma.testRun.findUniqueOrThrow({ where: { id: stale.id } });
    expect(closed).toMatchObject({ status: 'completed', endReason: 'interrupted', verdict: 'inconclusive' });
    expect(stepsOf(closed)[0].state).toBe('skipped');
    const overview = await runs.testsOverview(projectId);
    expect(overview.scheduled.map((item) => item.name)).toContain('scheduled health');
    expect(overview.running).toEqual([]);
    expect(overview.recent.length).toBeGreaterThan(5);
    expect((await runs.testsOverview(otherId)).recent).toEqual([]);
  }, 30_000);

  it('announces a failing scheduled test once and a schedule that cannot start once per reason', async () => {
    const { translateDynamic } = await import('@/shared/i18n/translate');
    const failing = await scenarios.saveScenario(projectId, null, input({ name: 'scheduled missing', resourceId: apiId, steps: [http('missing', '/missing')], schedule: { cron: '* * * * *', timeZone: 'UTC', enabled: true } }), adminId);
    const blocked = await prisma.testScenario.create({
      data: { projectId, name: 'scheduled without base', type: 'smoke', target: 'existing', steps: [HEALTH] as unknown as Prisma.InputJsonArray, settings: {}, schedule: '* * * * *', scheduleOn: true, scheduleById: adminId },
    });
    const notices = () => prisma.notification.findMany({ where: { projectId, kind: { in: ['test.failed', 'test.skipped'] } }, orderBy: { createdAt: 'asc' } });
    const tick = async () => {
      await prisma.testScenario.updateMany({ where: { id: { in: [failing, blocked.id] } }, data: { lastRunAt: new Date(Date.now() - 2 * 3_600_000) } });
      await runner.testTick(Date.now());
      const latest = await prisma.testRun.findFirstOrThrow({ where: { scenarioId: failing }, orderBy: { startedAt: 'desc' } });
      return settled(latest.id);
    };

    const first = await tick();
    expect(first).toMatchObject({ trigger: 'schedule', verdict: 'failed' });
    const sent = await notices();
    expect(sent.map((item) => [item.kind, item.severity, item.titleKey, (item.params as Record<string, unknown>).scenario])).toEqual(
      expect.arrayContaining([
        ['test.failed', 'WARN', 'notif.test.failed.title', 'scheduled missing'],
        ['test.skipped', 'WARN', 'notif.test.skipped.title', 'scheduled without base'],
      ]),
    );
    expect(sent).toHaveLength(2);
    const failed = sent.find((item) => item.kind === 'test.failed')!;
    expect(failed.link).toBe(`/p/${(await prisma.project.findUniqueOrThrow({ where: { id: projectId } })).slug}/tests/runs/${first.id}`);
    expect(translateDynamic('en', failed.bodyKey, failed.params as Record<string, string | number>)).toBe('1 of 1 steps failed. First failure, missing: ' + String((failed.params as Record<string, unknown>).error));
    const skip = sent.find((item) => item.kind === 'test.skipped')!;
    expect(translateDynamic('en', skip.bodyKey, skip.params as Record<string, string | number>)).toContain('could not start: Steps use {{base}}: set a base address');
    expect(translateDynamic('tr', skip.bodyKey, skip.params as Record<string, string | number>)).toContain('başlayamadı:');

    const second = await tick();
    expect(second.id).not.toBe(first.id);
    expect(second.verdict).toBe('failed');
    expect(await notices()).toHaveLength(2);
  }, 30_000);
});
