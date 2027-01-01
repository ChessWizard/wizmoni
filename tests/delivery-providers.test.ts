import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { argoConnectionSchema, argoJobs, argoLog, argoRuns, argoState, argoSyncBody, argoTokenExpiry, historyJobs } from '@/core/delivery/providers/argocd';
import type { ArgoApp } from '@/core/delivery/providers/argocd';
import { cloudBuildFields, cloudBuildJobs, cloudBuildLog, cloudBuildPending, cloudBuildSource, cloudBuildState, splitBuildScope, triggerRef } from '@/core/delivery/providers/cloudbuild';
import type { CbBuild } from '@/core/delivery/providers/cloudbuild';
import { providerCommitUrl, remoteErrorKey } from '@/core/delivery/providers/common';
import { ciJobKey, gitlabCiSpec, gitlabConnectionSchema, gitlabJobs, gitlabStartBody, gitlabStartSpec, gitlabState, gitlabTrace, splitProjectPath } from '@/core/delivery/providers/gitlab';
import type { GlJob } from '@/core/delivery/providers/gitlab';

const fake = vi.hoisted(() => ({
  gcp: [] as { url: string; method: string; body: unknown; quotaProject?: string }[],
  answers: new Map<string, unknown>(),
  http: [] as { method: string; url: string; headers: Record<string, string>; body: unknown }[],
  routes: new Map<string, () => Response>(),
}));

vi.mock('@/services/gcp/auth', () => {
  class GcpError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
      this.name = 'GcpError';
    }
  }
  return {
    GCP_CREDENTIAL_KINDS: ['gcp-service-account', 'gcp-adc', 'gcp-metadata'],
    GcpError,
    gcpFetch: vi.fn(async (_credential: string, url: string, init: { method?: string; body?: unknown; quotaProject?: string } = {}) => {
      const method = init.method ?? 'GET';
      fake.gcp.push({ url, method, body: init.body, quotaProject: init.quotaProject });
      const key = `${method} ${url}`;
      const match = [...fake.answers.keys()].filter((pattern) => key.includes(pattern)).sort((a, b) => b.length - a.length)[0];
      if (match === undefined) throw new GcpError(404, 'not found');
      const answer = fake.answers.get(match);
      if (answer instanceof Error) throw answer;
      return answer;
    }),
  };
});

const SECRET = 'providers-test-secret-0123456789abcdef';
const T0 = Date.parse('2026-12-16T10:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString();
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

describe('GitLab CI mapping', () => {
  it('maps pipeline and job statuses to pipeline states', () => {
    expect(['success', 'failed', 'canceled', 'skipped', 'manual', 'scheduled', 'running', 'canceling', 'created', 'pending', 'waiting_for_resource', 'unknown'].map(gitlabState)).toEqual([
      'success',
      'failure',
      'cancelled',
      'skipped',
      'waiting',
      'waiting',
      'running',
      'running',
      'queued',
      'queued',
      'queued',
      'neutral',
    ]);
  });

  it('reads project paths and connection input', () => {
    expect(splitProjectPath('https://gitlab.example.com/platform/backend/payments-api.git')).toEqual({ owner: 'platform/backend', name: 'payments-api' });
    expect(splitProjectPath('https://gitlab.example.com/platform/payments-api/-/pipelines')).toEqual({ owner: 'platform', name: 'payments-api' });
    expect(splitProjectPath('payments-api')).toBeNull();
    expect(gitlabConnectionSchema.parse({ name: 'GitLab', token: 'glpat-0123456789abcdefghij' }).baseUrl).toBe('https://gitlab.com');
    expect(gitlabConnectionSchema.parse({ name: 'GitLab', token: 'glpat-0123456789abcdefghij', baseUrl: 'https://gitlab.example.com/api/v4/' }).baseUrl).toBe('https://gitlab.example.com');
    expect(gitlabConnectionSchema.safeParse({ name: 'GitLab', token: 'glpat-0123456789abcdefghij', baseUrl: 'http://gitlab.example.com' }).error?.issues[0].message).toBe('delivery.provider.gitlab.error.baseUrl');
  });

  it('groups jobs by stage and links them by needs from the configuration file', () => {
    const spec = gitlabCiSpec(
      [
        'stages: [build, test, deploy]',
        'build:',
        '  stage: build',
        '  script: make',
        'unit:',
        '  stage: test',
        '  needs: [build]',
        '  parallel: 2',
        '  script: make test',
        'lint:',
        '  stage: test',
        '  script: make lint',
        'deploy:',
        '  stage: deploy',
        '  needs: [{ job: unit }]',
        '  script: make deploy',
        '.template:',
        '  script: echo',
      ].join('\n'),
    );
    expect(spec?.stages).toEqual(['build', 'test', 'deploy']);
    expect([...(spec?.jobs.keys() ?? [])]).toEqual(['build', 'unit', 'lint', 'deploy']);
    const job = (id: number, name: string, stage: string, status: string): GlJob => ({ id, name, stage, status, started_at: at(id), finished_at: status === 'running' ? null : at(id + 30), web_url: `https://gitlab.example.com/platform/payments-api/-/jobs/${id}` }) as GlJob;
    const jobs = gitlabJobs([job(14, 'deploy', 'deploy', 'manual'), job(11, 'build', 'build', 'success'), job(12, 'unit 1/2', 'test', 'success'), job(13, 'unit 2/2', 'test', 'running'), job(15, 'lint', 'test', 'failed')], spec, T0 + 60_000);
    expect(jobs.map((item) => [item.name, item.key, item.group, item.needs, item.state])).toEqual([
      ['build', 'build', 'build', [], 'success'],
      ['unit 1/2', 'unit', 'test', ['build'], 'success'],
      ['unit 2/2', 'unit', 'test', ['build'], 'running'],
      ['lint', 'lint', 'test', ['build'], 'failure'],
      ['deploy', 'deploy', 'deploy', ['unit'], 'waiting'],
    ]);
    expect(jobs[1].durationMs).toBe(30_000);
    expect(jobs[2].durationMs).toBe(47_000);
    expect(ciJobKey('build: [linux, amd64]', spec?.jobs ?? null)).toBe('build');
    expect(gitlabJobs([job(1, 'only', 'test', 'success')], null)[0].needs).toEqual([]);
  });

  it('builds the start form from spec inputs and described variables', () => {
    const text = [
      'spec:',
      '  inputs:',
      '    environment:',
      '      options: [staging, production]',
      '      default: staging',
      '    replicas:',
      '      type: number',
      '      default: 2',
      '    dry_run:',
      '      type: boolean',
      '      default: false',
      '    regions:',
      '      type: array',
      '---',
      'variables:',
      '  IMAGE_TAG:',
      '    description: Image tag to deploy',
      '    value: latest',
      '  REGION:',
      '    description: Region',
      '    value: eu',
      '    options: [eu, us]',
      '  PLAIN: "x"',
      'deploy:',
      '  script: make deploy',
    ].join('\n');
    const spec = gitlabStartSpec(text);
    expect(spec?.fields.map((field) => [field.name, field.type, field.required, field.default, field.options])).toEqual([
      ['environment', 'choice', false, 'staging', ['staging', 'production']],
      ['replicas', 'number', false, '2', []],
      ['dry_run', 'boolean', false, 'false', []],
      ['regions', 'string', true, null, []],
      ['IMAGE_TAG', 'string', false, 'latest', []],
      ['REGION', 'choice', false, 'eu', ['eu', 'us']],
    ]);
    expect(spec?.kinds).toEqual({ environment: 'input', replicas: 'number', dry_run: 'boolean', regions: 'array', IMAGE_TAG: 'variable', REGION: 'variable' });
    expect(gitlabStartBody('main', { environment: 'production', replicas: '3', dry_run: 'true', regions: '["eu","us"]', IMAGE_TAG: 'v2' }, spec?.kinds ?? {})).toEqual({
      ref: 'main',
      variables: [{ key: 'IMAGE_TAG', value: 'v2' }],
      inputs: { environment: 'production', replicas: 3, dry_run: true, regions: ['eu', 'us'] },
    });
    expect(gitlabStartBody('main', {}, {})).toEqual({ ref: 'main' });
    expect(gitlabStartSpec('deploy: [unclosed')).toBeNull();
  });

  it('splits a job trace into its collapsible sections', () => {
    const trace = [
      '\u001b[0Ksection_start:1765879200:prepare_executor\r\u001b[0K\u001b[0K\u001b[36;1mPreparing the "docker" executor\u001b[0;m',
      'Using Docker executor with image alpine',
      '\u001b[0Ksection_end:1765879201:prepare_executor\r\u001b[0K',
      '\u001b[0Ksection_start:1765879202:step_script\r\u001b[0K\u001b[0K\u001b[36;1mExecuting "step_script" stage of the job script\u001b[0;m',
      '\u001b[32;1m$ make test\u001b[0;m',
      'ERROR: 2 tests failed',
      '\u001b[0Ksection_end:1765879203:step_script\r\u001b[0K',
      'Job failed: exit code 1',
      '',
    ].join('\n');
    const log = gitlabTrace(trace);
    expect(log.sections.map((section) => [section.name, section.lines.map((line) => line.text)])).toEqual([
      ['Preparing the "docker" executor', ['Using Docker executor with image alpine']],
      ['Executing "step_script" stage of the job script', ['$ make test', 'ERROR: 2 tests failed']],
      ['', ['Job failed: exit code 1']],
    ]);
    expect(log.errors).toBe(1);
  });
});

describe('Cloud Build mapping', () => {
  const build: CbBuild = {
    id: 'b-1',
    status: 'WORKING',
    logUrl: 'https://console.cloud.google.com/cloud-build/builds/b-1?project=example-project',
    steps: [
      { id: 'fetch', name: 'gcr.io/cloud-builders/git', status: 'SUCCESS', timing: { startTime: at(0), endTime: at(10) } },
      { id: 'build', name: 'gcr.io/cloud-builders/docker', waitFor: ['fetch'], status: 'WORKING', timing: { startTime: at(10) } },
      { id: 'lint', name: 'node', waitFor: ['-'], status: 'FAILURE', timing: { startTime: at(0), endTime: at(5) } },
      { name: 'gcr.io/cloud-builders/kubectl' },
    ],
  } as CbBuild;

  it('maps build statuses, approvals included', () => {
    expect(['SUCCESS', 'FAILURE', 'INTERNAL_ERROR', 'TIMEOUT', 'EXPIRED', 'CANCELLED', 'WORKING', 'QUEUED', 'PENDING', 'STATUS_UNKNOWN'].map((status) => cloudBuildState(status))).toEqual([
      'success',
      'failure',
      'failure',
      'failure',
      'failure',
      'cancelled',
      'running',
      'queued',
      'queued',
      'neutral',
    ]);
    expect(cloudBuildState('PENDING', 'PENDING')).toBe('waiting');
    expect(cloudBuildPending({ ...build, status: 'PENDING', approval: { state: 'PENDING' } } as CbBuild, 'deploy-orders-api')).toEqual([{ id: 1, name: 'deploy-orders-api', canApprove: true, reviewers: [], waitTimerMin: null }]);
  });

  it('turns steps into jobs ordered by waitFor', () => {
    const jobs = cloudBuildJobs(build, T0 + 25_000);
    expect(jobs.map((job) => [job.id, job.name, job.key, [...job.needs].sort(), job.group, job.state])).toEqual([
      [1, 'fetch', 'fetch', [], null, 'success'],
      [2, 'build', 'build', ['fetch'], null, 'running'],
      [3, 'lint', 'lint', [], null, 'failure'],
      [4, 'Step #3 · kubectl', '3', ['build', 'lint'], null, 'queued'],
    ]);
    expect(jobs[1].durationMs).toBe(15_000);
  });

  it('builds the start form from user substitutions and the source from the ref', () => {
    const trigger = { id: 'trigger-1', name: 'deploy-orders-api', substitutions: { _IMAGE: 'orders', _REGION: 'eu', BRANCH_NAME: 'main' }, github: { push: { branch: '^main$' } } };
    expect(cloudBuildFields(trigger as never).map((field) => [field.name, field.default])).toEqual([
      ['_IMAGE', 'orders'],
      ['_REGION', 'eu'],
    ]);
    expect(triggerRef(trigger as never)).toBe('main');
    expect(cloudBuildSource('branch', 'main', { _IMAGE: 'orders:v2' })).toEqual({ substitutions: { _IMAGE: 'orders:v2' }, branchName: 'main' });
    expect(cloudBuildSource('branch', 'a'.repeat(40), {})).toEqual({ commitSha: 'a'.repeat(40) });
    expect(cloudBuildSource('branch', 'refs/tags/v1.2.0', {})).toEqual({ tagName: 'v1.2.0' });
    expect(cloudBuildSource('tag', 'v1.2.0', {})).toEqual({ tagName: 'v1.2.0' });
    expect(splitBuildScope('example-project/europe-west1')).toEqual({ owner: 'example-project', name: 'europe-west1' });
    expect(splitBuildScope('example-project')).toEqual({ owner: 'example-project', name: 'global' });
    expect(splitBuildScope('Example_Project/global')).toBeNull();
  });

  it('keeps only the chosen step of the Cloud Logging entries', () => {
    const log = cloudBuildLog(
      [
        { textPayload: 'Step #0 - "fetch": Cloning', timestamp: at(1) },
        { textPayload: 'Building image', labels: { build_step: 'Step #1 - "build"' }, timestamp: at(11) },
        { textPayload: 'Step #1 - "build": pushed orders:v2', timestamp: at(12) },
        { textPayload: 'ERROR: push denied', labels: { build_step: 'Step #1 - "build"' }, severity: 'ERROR', timestamp: at(13) },
      ],
      1,
      'build',
      'failure',
    );
    expect(log.sections).toHaveLength(1);
    expect(log.sections[0].name).toBe('build');
    expect(log.sections[0].lines.map((line) => line.text)).toEqual(['Building image', 'pushed orders:v2', 'ERROR: push denied']);
    expect(log.errors).toBe(1);
  });
});

describe('Argo CD mapping', () => {
  const app: ArgoApp = {
    metadata: { name: 'orders-api', namespace: 'argocd', resourceVersion: '120', uid: 'u-1' },
    spec: { project: 'default', source: { repoURL: 'https://git.example.com/orders.git', path: 'deploy', targetRevision: 'main' } },
    status: {
      history: [
        { id: 2, revision: 'bbb', deployStartedAt: at(100), deployedAt: at(130), initiatedBy: { username: 'wizard' } },
        { id: 1, revision: 'aaa', deployStartedAt: at(0), deployedAt: at(30), initiatedBy: { automated: true } },
      ],
      resources: [
        { group: 'apps', kind: 'Deployment', namespace: 'orders', name: 'api', syncWave: 1 },
        { group: '', kind: 'ConfigMap', namespace: 'orders', name: 'cfg', syncWave: 0 },
      ],
      operationState: {
        phase: 'Running',
        message: 'waiting for completion of hook batch/Job/smoke',
        startedAt: at(200),
        retryCount: 1,
        operation: { initiatedBy: { username: 'grace' }, sync: { revision: 'ccc' } },
        syncResult: {
          revision: 'ccc',
          resources: [
            { group: 'batch', kind: 'Job', namespace: 'orders', name: 'migrate', hookType: 'PreSync', hookPhase: 'Succeeded', syncPhase: 'PreSync' },
            { group: '', kind: 'ConfigMap', namespace: 'orders', name: 'cfg', status: 'Synced', syncPhase: 'Sync' },
            { group: 'apps', kind: 'Deployment', namespace: 'orders', name: 'api', status: 'Synced', syncPhase: 'Sync' },
            { group: 'batch', kind: 'Job', namespace: 'orders', name: 'smoke', hookType: 'PostSync', hookPhase: 'Failed', syncPhase: 'PostSync', message: 'BackoffLimitExceeded' },
          ],
        },
      },
    },
  } as ArgoApp;

  it('maps operation phases to pipeline states', () => {
    expect(['Succeeded', 'Failed', 'Error', 'Running', 'Terminating', undefined].map(argoState)).toEqual(['success', 'failure', 'failure', 'running', 'running', 'queued']);
  });

  it('lists the history and the current operation as runs', () => {
    const runs = argoRuns(app, 'https://argocd.example.com');
    expect(runs.map((run) => [run.externalId, run.number, run.attempt, run.event, run.sha, run.actor, run.status, run.branch])).toEqual([
      [at(0), 1, 1, 'automated', 'aaa', null, 'completed', 'main'],
      [at(100), 2, 1, 'manual', 'bbb', 'wizard', 'completed', 'main'],
      [at(200), 3, 2, 'manual', 'ccc', 'grace', 'in_progress', 'main'],
    ]);
    expect(runs[2].url).toBe('https://argocd.example.com/applications/argocd/orders-api');
    const dry = argoRuns({ ...app, status: { ...app.status, operationState: { ...app.status!.operationState!, operation: { sync: { dryRun: true } } } } } as ArgoApp, 'https://argocd.example.com');
    expect(dry[2].event).toBe('dry_run');
  });

  it('turns sync phases and waves into jobs with the resources as steps', () => {
    const jobs = argoJobs(app, 'https://argocd.example.com');
    expect(jobs.map((job) => [job.id, job.name, job.key, job.group, job.needs, job.state, job.steps.map((step) => `${step.name}:${step.state}`)])).toEqual([
      [1, 'PreSync', 'PreSync:0', 'PreSync', [], 'success', ['Job/migrate:success']],
      [2, 'Sync · wave 0', 'Sync:0', 'Sync', ['PreSync:0'], 'success', ['ConfigMap/cfg:success']],
      [3, 'Sync · wave 1', 'Sync:1', 'Sync', ['Sync:0'], 'success', ['Deployment/api:success']],
      [4, 'PostSync', 'PostSync:0', 'PostSync', ['Sync:1'], 'failure', ['Job/smoke:failure']],
    ]);
    const log = argoLog(app, 4);
    expect(log?.name).toBe('PostSync');
    expect(log?.log.sections.map((section) => section.name)).toEqual(['operation', 'PostSync']);
    expect(log?.log.sections[1].lines[0]).toMatchObject({ text: 'Job/smoke (orders) Failed: BackoffLimitExceeded', kind: 'error' });
    expect(argoLog(app, 9)).toBeNull();
    expect(historyJobs(null, 'success', 'https://argocd.example.com/applications/argocd/orders-api')).toMatchObject([{ id: 1, name: 'Sync', key: 'Sync:0', group: 'Sync', state: 'success' }]);
  });

  it('builds the sync request and reads the connection input', () => {
    expect(argoSyncBody(app, 'v1.4.0', { prune: 'true', dryRun: 'false' })).toEqual({ name: 'orders-api', appNamespace: 'argocd', revision: 'v1.4.0', prune: true, dryRun: false });
    expect(argoSyncBody({ metadata: { name: 'orders-api' } }, null, {})).toEqual({ name: 'orders-api', prune: false, dryRun: false });
    const token = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ sub: 'delivery:apiKey', exp: Date.parse('2027-03-01T00:00:00Z') / 1000 })).toString('base64url'), 'c2lnbmF0dXJl'].join('.');
    expect(argoTokenExpiry(token)).toBe('2027-03-01T00:00:00.000Z');
    expect(argoTokenExpiry('opaque-token-without-claims')).toBeNull();
    const parsed = argoConnectionSchema.parse({ name: 'Argo CD', serverUrl: 'https://argocd.example.com/api/v1/', token });
    expect(parsed).toMatchObject({ serverUrl: 'https://argocd.example.com', ca: '', insecure: false });
    expect(argoConnectionSchema.safeParse({ name: 'Argo CD', serverUrl: 'http://argocd.example.com', token }).error?.issues[0].message).toBe('delivery.provider.argocd.error.serverUrl');
    expect(argoConnectionSchema.safeParse({ name: 'Argo CD', serverUrl: 'https://argocd.example.com', token, ca: 'not a certificate' }).error?.issues[0].message).toBe('delivery.provider.argocd.error.ca');
  });
});

describe('shared provider helpers', () => {
  it('names errors and commit links per provider', () => {
    expect([null, 400, 401, 403, 404, 429, 502].map((status) => remoteErrorKey('gitlab', status))).toEqual([
      'delivery.provider.gitlab.error.unreachable',
      'delivery.remote.refused',
      'delivery.provider.gitlab.error.unauthorized',
      'delivery.provider.gitlab.error.forbidden',
      'delivery.provider.gitlab.error.notFound',
      'delivery.provider.gitlab.error.rateLimited',
      'delivery.provider.gitlab.error.upstream',
    ]);
    const sha = 'abcdef0123456789abcdef0123456789abcdef01';
    expect(providerCommitUrl('gitlab', 'https://gitlab.example.com/platform/payments-api', sha)).toBe(`https://gitlab.example.com/platform/payments-api/-/commit/${sha}`);
    expect(providerCommitUrl('github', 'https://github.com/acme/api', sha)).toBe(`https://github.com/acme/api/commit/${sha}`);
    expect(providerCommitUrl('argocd', 'https://argocd.example.com/applications/argocd/orders-api', sha)).toBeNull();
  });
});

describe('provider clients against stubbed APIs', () => {
  const originalSecret = process.env.AUTH_SECRET;

  beforeAll(() => {
    process.env.AUTH_SECRET = SECRET;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: URL | string, init: RequestInit = {}) => {
        const url = new URL(String(input));
        const method = init.method ?? 'GET';
        fake.http.push({ method, url: url.toString(), headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
        const route = fake.routes.get(`${method} ${url.pathname}`);
        return route ? route() : json({ message: `unexpected ${method} ${url.pathname}` }, 500);
      }),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    process.env.AUTH_SECRET = originalSecret;
  });

  async function credential(kind: string, token: string | null, meta: Record<string, unknown>) {
    const { encryptSecret } = await import('@/services/auth/crypto');
    return { id: `cred-${kind}`, projectId: 'project-1', name: kind, kind, secret: token ? encryptSecret(token) : null, meta };
  }

  function row(patch: Record<string, unknown>) {
    return { id: 'run-1', number: 1, attempt: 1, workflow: 'deploy', workflowPath: null, status: 'completed', conclusion: 'success', branch: 'main', sha: 'a'.repeat(40), externalId: '900', ...patch } as never;
  }

  it('verifies a GitLab token and drives pipelines, approvals and rollbacks', async () => {
    const { verifyGitLab, gitLabProvider } = await import('@/services/delivery/providers/gitlab');
    fake.routes.clear();
    fake.http.length = 0;
    fake.routes.set('GET /api/v4/user', () => json({ id: 1, username: 'deploy-bot' }));
    fake.routes.set('GET /api/v4/personal_access_tokens/self', () => json({ scopes: ['api', 'read_api'], expires_at: '2027-03-01' }));
    expect(await verifyGitLab('glpat-0123456789abcdefghij', 'https://gitlab.example.com')).toEqual({
      label: 'deploy-bot · gitlab.example.com',
      baseUrl: 'https://gitlab.example.com',
      login: 'deploy-bot',
      scopes: 'api, read_api',
      expiresAt: '2027-03-01T00:00:00.000Z',
    });
    expect(fake.http.every((call) => call.headers['PRIVATE-TOKEN'] === 'glpat-0123456789abcdefghij')).toBe(true);
    fake.routes.set('GET /api/v4/user', () => json({ message: '401 Unauthorized' }, 401));
    await expect(verifyGitLab('glpat-0123456789abcdefghij', 'https://gitlab.example.com')).rejects.toMatchObject({ key: 'delivery.provider.gitlab.error.unauthorized' });

    const repository = { id: 'repo-gl', projectId: 'project-1', provider: 'gitlab', owner: 'platform', name: 'payments-api', externalId: '42', defaultBranch: 'main', meta: { projectId: 42, ciConfigPath: null }, credential: await credential('gitlab', 'glpat-0123456789abcdefghij', { baseUrl: 'https://gitlab.example.com' }) } as never;
    fake.routes.set('GET /api/v4/projects/42/jobs/7', () => json({ id: 7, name: 'deploy', status: 'failed', pipeline: { id: 900 }, web_url: 'https://gitlab.example.com/platform/payments-api/-/jobs/7' }));
    fake.routes.set('GET /api/v4/projects/42/jobs/7/trace', () => new Response('\u001b[0Ksection_start:1765879202:step_script\r\u001b[0KExecuting "step_script" stage of the job script\n$ make deploy\nERROR: rollout failed\n', { status: 200 }));
    const log = await gitLabProvider.jobLog(repository, row({}), 7);
    expect(log).toMatchObject({ name: 'deploy', state: 'failure', available: 'ready', url: 'https://gitlab.example.com/platform/payments-api/-/jobs/7', truncated: false });
    expect(log.log?.errors).toBe(1);
    await expect(gitLabProvider.jobLog(repository, row({ externalId: '901' }), 7)).rejects.toMatchObject({ key: 'delivery.error.run' });

    fake.routes.set('POST /api/v4/projects/42/pipeline', () => json({ id: 904, iid: 12, web_url: 'https://gitlab.example.com/platform/payments-api/-/pipelines/904' }, 201));
    const spec = { path: '.gitlab-ci.yml', file: '.gitlab-ci.yml', ref: 'main', spec: { state: 'ok' as const, fields: [] }, environments: null, kinds: { environment: 'input', IMAGE_TAG: 'variable' } };
    expect(await gitLabProvider.start(repository, spec, 'main', { environment: 'production', IMAGE_TAG: 'v2' }, { wait: async () => undefined, now: () => T0 })).toEqual({ externalId: '904', url: 'https://gitlab.example.com/platform/payments-api/-/pipelines/904' });
    expect(fake.http.at(-1)?.body).toEqual({ ref: 'main', variables: [{ key: 'IMAGE_TAG', value: 'v2' }], inputs: { environment: 'production' } });

    fake.routes.set('GET /api/v4/projects/42/pipelines/900/jobs', () => json([
      { id: 7, name: 'deploy', status: 'manual' },
      { id: 8, name: 'notify', status: 'manual' },
      { id: 6, name: 'build', status: 'success' },
    ]));
    fake.routes.set('GET /api/v4/projects/42/deployments', () => json([{ id: 55, status: 'blocked', deployable: { id: 7 } }]));
    fake.routes.set('POST /api/v4/projects/42/deployments/55/approval', () => json({ status: 'approved' }, 201));
    fake.routes.set('POST /api/v4/projects/42/jobs/7/play', () => json({ id: 7, status: 'pending' }));
    fake.routes.set('POST /api/v4/projects/42/jobs/8/play', () => json({ id: 8, status: 'pending' }));
    fake.http.length = 0;
    expect(await gitLabProvider.review(repository, row({ status: 'in_progress', conclusion: null }), [], 'approved', 'ship it', 'Wizard')).toEqual(['deploy', 'notify']);
    expect(fake.http.filter((call) => call.method === 'POST').map((call) => [new URL(call.url).pathname, call.body])).toEqual([
      ['/api/v4/projects/42/deployments/55/approval', { status: 'approved', comment: expect.stringContaining('Sent from wizmoni by Wizard') }],
      ['/api/v4/projects/42/jobs/7/play', undefined],
      ['/api/v4/projects/42/jobs/8/play', undefined],
    ]);
    await expect(gitLabProvider.review(repository, row({}), [], 'rejected', '', 'Wizard')).rejects.toMatchObject({ key: 'delivery.provider.gitlab.error.reject' });
    fake.http.length = 0;
    expect(await gitLabProvider.review(repository, row({}), [7], 'rejected', 'not now', 'Wizard')).toEqual(['deploy']);
    expect(fake.http.filter((call) => call.method === 'POST').map((call) => new URL(call.url).pathname)).toEqual(['/api/v4/projects/42/deployments/55/approval']);

    fake.routes.set('POST /api/v4/projects/42/jobs/7001/retry', () => json({ id: 7002, status: 'pending' }, 201));
    expect(await gitLabProvider.rollback(repository, { row: row({}), externalRef: 'gitlab:deployment:71:7001' })).toEqual({ reopened: true });
    await expect(gitLabProvider.rollback(repository, { row: row({}), externalRef: null })).rejects.toMatchObject({ key: 'delivery.provider.gitlab.error.rollback' });
    fake.routes.set('POST /api/v4/projects/42/pipelines/900/retry', () => json({ id: 900, status: 'pending' }, 201));
    expect(await gitLabProvider.rerun(repository, row({}), true)).toEqual({ reopened: true });
    fake.routes.set('POST /api/v4/projects/42/pipeline', () => json({ id: 905 }, 201));
    expect(await gitLabProvider.rerun(repository, row({}), false)).toEqual({ reopened: false, externalId: '905' });
    expect(gitLabProvider.failure(new (await import('@/services/delivery/providers/http')).RemoteError(403, 'forbidden')).key).toBe('delivery.provider.gitlab.error.forbidden');
  });

  it('verifies an Argo CD token and syncs, cancels and rolls back applications', async () => {
    const { verifyArgo, argoProvider } = await import('@/services/delivery/providers/argocd');
    fake.routes.clear();
    fake.http.length = 0;
    const token = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ sub: 'delivery:apiKey', exp: Date.parse('2027-03-01T00:00:00Z') / 1000 })).toString('base64url'), 'c2lnbmF0dXJl'].join('.');
    fake.routes.set('GET /api/v1/session/userinfo', () => json({ loggedIn: true, username: 'delivery' }));
    expect(await verifyArgo('https://argocd.example.com', token, null, false)).toEqual({ label: 'delivery · argocd.example.com', serverUrl: 'https://argocd.example.com', username: 'delivery', insecure: false, ca: null, expiresAt: '2027-03-01T00:00:00.000Z' });
    expect(fake.http[0].headers.authorization).toBe(`Bearer ${token}`);
    fake.routes.set('GET /api/v1/session/userinfo', () => json({ loggedIn: false }));
    await expect(verifyArgo('https://argocd.example.com', token, null, false)).rejects.toMatchObject({ key: 'delivery.provider.argocd.error.unauthorized' });

    const repository = { id: 'repo-argo', projectId: 'project-1', provider: 'argocd', owner: 'argocd', name: 'orders-api', defaultBranch: 'main', etag: null, credential: await credential('argocd', token, { serverUrl: 'https://argocd.example.com' }) } as never;
    let synced = false;
    fake.routes.set('POST /api/v1/applications/orders-api/sync', () => {
      synced = true;
      return json({});
    });
    fake.routes.set('GET /api/v1/applications/orders-api', () =>
      json({ metadata: { name: 'orders-api', namespace: 'argocd' }, status: synced ? { operationState: { phase: 'Running', startedAt: '2026-12-16T10:00:01Z', operation: { sync: { revision: 'v1.4.0' } } } } : {} }),
    );
    fake.http.length = 0;
    const waits: number[] = [];
    const spec = await argoProvider.startSpec(repository, 'sync', 'v1.4.0');
    expect(spec.spec).toMatchObject({ state: 'ok', fields: [{ name: 'prune' }, { name: 'dryRun' }] });
    expect(await argoProvider.start(repository, spec, 'v1.4.0', { prune: 'true', dryRun: 'false' }, { wait: async (ms) => void waits.push(ms), now: () => T0 })).toEqual({
      externalId: '2026-12-16T10:00:01.000Z',
      url: 'https://argocd.example.com/applications/argocd/orders-api',
    });
    expect(fake.http[0]).toMatchObject({ method: 'POST', body: { name: 'orders-api', appNamespace: 'argocd', revision: 'v1.4.0', prune: true, dryRun: false } });
    expect(waits).toEqual([1000]);
    expect(new URL(fake.http[1].url).searchParams.get('appNamespace')).toBe('argocd');

    fake.routes.set('DELETE /api/v1/applications/orders-api/operation', () => json({}));
    await argoProvider.cancel(repository, row({}));
    fake.routes.set('POST /api/v1/applications/orders-api/rollback', () => json({}));
    expect(await argoProvider.rollback(repository, { row: row({ number: 1 }), externalRef: null })).toEqual({ reopened: false, externalId: null });
    expect(fake.http.at(-1)?.body).toEqual({ name: 'orders-api', id: 1, prune: false, dryRun: false, appNamespace: 'argocd' });
    await expect(argoProvider.review(repository, row({}), [], 'approved', '', 'Wizard')).rejects.toMatchObject({ key: 'delivery.error.cannotApprove' });
  });

  it('runs Cloud Build triggers, reads step logs from Cloud Logging and retries builds', async () => {
    const { cloudBuildProvider } = await import('@/services/delivery/providers/cloudbuild');
    const { GcpError } = await import('@/services/gcp/auth');
    fake.gcp.length = 0;
    fake.answers.clear();
    const base = 'https://cloudbuild.googleapis.com/v1/projects/example-project/locations/global';
    const repository = { id: 'repo-cb', projectId: 'project-1', provider: 'cloudbuild', owner: 'example-project', name: 'global', credential: { id: 'cred-cb', kind: 'cloudbuild', secret: null, meta: { gcpCredentialId: 'gcp-1', project: 'example-project' } } } as never;
    fake.answers.set(`GET ${base}/triggers`, { triggers: [{ id: 'trigger-1', name: 'deploy-orders-api', substitutions: { _IMAGE: 'orders', _REGION: 'eu' }, github: { push: { branch: '^main$' } } }] });
    const spec = await cloudBuildProvider.startSpec(repository, 'deploy-orders-api', null);
    expect(spec).toMatchObject({ path: 'trigger-1', file: 'deploy-orders-api', ref: 'main', context: { refKind: 'branch' } });
    expect(spec.spec.state === 'ok' ? spec.spec.fields.map((field) => field.name) : []).toEqual(['_IMAGE', '_REGION']);
    await expect(cloudBuildProvider.startSpec(repository, 'missing', null)).rejects.toMatchObject({ key: 'delivery.dispatch.error.workflow' });

    fake.answers.set(`POST ${base}/triggers/trigger-1:run`, { name: 'operations/1', metadata: { build: { id: 'b-2', logUrl: 'https://console.cloud.google.com/cloud-build/builds/b-2' } } });
    expect(await cloudBuildProvider.start(repository, spec, 'main', { _IMAGE: 'orders:v2' }, { wait: async () => undefined, now: () => T0 })).toEqual({ externalId: 'b-2', url: 'https://console.cloud.google.com/cloud-build/builds/b-2' });
    expect(fake.gcp.at(-1)).toEqual({ url: `${base}/triggers/trigger-1:run`, method: 'POST', body: { projectId: 'example-project', triggerId: 'trigger-1', source: { substitutions: { _IMAGE: 'orders:v2' }, branchName: 'main' } }, quotaProject: 'example-project' });
    await expect(cloudBuildProvider.start(repository, spec, ' ', {}, { wait: async () => undefined, now: () => T0 })).rejects.toMatchObject({ key: 'delivery.provider.cloudbuild.error.ref' });

    fake.answers.set(`GET ${base}/builds/b-1`, {
      id: 'b-1',
      status: 'FAILURE',
      logUrl: 'https://console.cloud.google.com/cloud-build/builds/b-1',
      steps: [
        { id: 'fetch', name: 'gcr.io/cloud-builders/git', status: 'SUCCESS', timing: { startTime: at(0), endTime: at(10) } },
        { id: 'build', name: 'gcr.io/cloud-builders/docker', status: 'FAILURE', timing: { startTime: at(10), endTime: at(40) } },
      ],
    });
    fake.answers.set('POST https://logging.googleapis.com/v2/entries:list', {
      entries: [
        { textPayload: 'ERROR: push denied', labels: { build_step: 'Step #1 - "build"' }, severity: 'ERROR', timestamp: at(39) },
        { textPayload: 'Step #1 - "build": Building image', timestamp: at(11) },
      ],
    });
    const log = await cloudBuildProvider.jobLog(repository, row({ externalId: 'b-1' }), 2);
    expect(log).toMatchObject({ name: 'build', state: 'failure', available: 'ready', truncated: false });
    expect(log.log?.sections[0].lines.map((line) => line.text)).toEqual(['Building image', 'ERROR: push denied']);
    const query = fake.gcp.at(-1)?.body as { filter: string; orderBy: string; resourceNames: string[] };
    expect(query).toMatchObject({ orderBy: 'timestamp desc', resourceNames: ['projects/example-project'] });
    expect(query.filter).toContain('resource.labels.build_id="b-1"');
    expect(query.filter).toContain('Step #1');
    fake.answers.set('POST https://logging.googleapis.com/v2/entries:list', { entries: [] });
    expect(await cloudBuildProvider.jobLog(repository, row({ externalId: 'b-1' }), 2)).toMatchObject({ available: 'gone', log: null });

    fake.answers.set(`GET ${base}/builds/b-3`, { id: 'b-3', status: 'PENDING', approval: { state: 'PENDING' }, steps: [] });
    fake.answers.set(`POST ${base}/builds/b-3:approve`, {});
    expect(await cloudBuildProvider.review(repository, row({ externalId: 'b-3', workflow: 'deploy-orders-api' }), [], 'rejected', 'wrong image', 'Wizard')).toEqual(['deploy-orders-api']);
    expect(fake.gcp.at(-1)?.body).toEqual({ approvalResult: { decision: 'REJECTED', comment: expect.stringContaining('Sent from wizmoni by Wizard') } });
    await expect(cloudBuildProvider.review(repository, row({ externalId: 'b-1' }), [], 'approved', '', 'Wizard')).rejects.toMatchObject({ key: 'delivery.error.cannotApprove' });

    fake.answers.set(`POST ${base}/builds/b-1:retry`, { name: 'operations/2', metadata: { build: { id: 'b-4' } } });
    expect(await cloudBuildProvider.rollback(repository, { row: row({ externalId: 'b-1' }), externalRef: null })).toEqual({ reopened: false, externalId: 'b-4' });
    expect(fake.gcp.at(-1)?.body).toEqual({ name: 'projects/example-project/locations/global/builds/b-1', projectId: 'example-project', id: 'b-1' });
    fake.answers.set(`POST ${base}/builds/b-1:cancel`, {});
    await cloudBuildProvider.cancel(repository, row({ externalId: 'b-1' }));
    expect(fake.gcp.at(-1)?.url).toBe(`${base}/builds/b-1:cancel`);
    expect(fake.gcp.every((call) => call.quotaProject === 'example-project')).toBe(true);
    expect(cloudBuildProvider.failure(new GcpError(404, 'missing')).key).toBe('delivery.provider.cloudbuild.error.notFound');
    expect(cloudBuildProvider.failure(new GcpError(429, 'slow down')).key).toBe('delivery.provider.cloudbuild.error.rateLimited');
  });
});
