import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Reachable } from '@/services/hosts/access';
import type * as KubeApi from '@/services/kubernetes/api';

const fake = vi.hoisted(() => ({
  gcp: [] as { url: string; method: string; body: unknown }[],
  kube: [] as { path: string; method: string; body: unknown; dryRun: boolean }[],
  gcpAnswers: new Map<string, unknown>(),
  kubeAnswers: new Map<string, unknown>(),
}));

vi.mock('@/services/gcp/auth', () => ({
  gcpFetch: async (_credential: string | null, url: string, init: { method?: string; body?: unknown } = {}) => {
    const method = init.method ?? 'GET';
    fake.gcp.push({ url, method, body: init.body });
    const key = `${method} ${url}`;
    const match = [...fake.gcpAnswers.keys()].filter((pattern) => key.includes(pattern)).sort((x, y) => y.length - x.length)[0];
    if (match === undefined) return {};
    const answer = fake.gcpAnswers.get(match);
    if (answer instanceof Error) throw answer;
    return answer;
  },
}));

vi.mock('@/services/kubernetes/api', async (importOriginal) => {
  const real = await importOriginal<typeof KubeApi>();
  return {
    ...real,
    kubeJson: async (_target: unknown, _secret: unknown, path: string, init: { method?: string; body?: unknown; dryRun?: boolean } = {}) => {
      const method = init.method ?? 'GET';
      fake.kube.push({ path, method, body: init.body, dryRun: Boolean(init.dryRun) });
      const key = `${method} ${path}`;
      const match = [...fake.kubeAnswers.keys()].filter((pattern) => key.includes(pattern)).sort((x, y) => y.length - x.length)[0];
      return match === undefined ? {} : fake.kubeAnswers.get(match);
    },
    kubeText: async (_target: unknown, _secret: unknown, path: string) => {
      fake.kube.push({ path, method: 'GET', body: undefined, dryRun: false });
      return '2026-12-14T03:00:01Z starting backup\n2026-12-14T03:00:09Z done\n';
    },
  };
});

const { changeExecution, executionLogs, executionTasks, executionsOf, runJob, setSchedulePaused } = await import('@/services/executions/read');

const RUN = 'https://run.googleapis.com/v2/projects/example-project/locations/europe-west4/jobs/nightly';

function runTarget(): Reachable {
  return {
    id: 'r1',
    name: 'nightly',
    kind: 'worker',
    config: {},
    secret: {},
    credentialId: 'cred-1',
    host: { type: 'cloud_run_job', project: 'example-project', region: 'europe-west4', name: 'nightly' },
    docker: null,
    kube: null,
    platformSecret: {},
    product: null,
    resource: {} as never,
  };
}

function cronTarget(): Reachable {
  const kube = { apiUrl: 'https://k8s.test', namespace: 'ops', workload: 'cronjob' as const, name: 'backup', container: 'main', tls: { ca: '', cert: '', serverName: '', insecure: false } };
  return { ...runTarget(), name: 'backup', host: { type: 'kubernetes', namespace: 'ops', workload: 'cronjob', name: 'backup', container: 'main' }, kube, credentialId: null };
}

beforeEach(() => {
  fake.gcp.length = 0;
  fake.kube.length = 0;
  fake.gcpAnswers.clear();
  fake.kubeAnswers.clear();
});

describe('Cloud Run job executions', () => {
  beforeEach(() => {
    fake.gcpAnswers.set(`GET ${RUN}/executions?`, {
      executions: [
        { name: `${RUN}/executions/nightly-old`, createTime: '2026-12-13T02:00:00Z', completionTime: '2026-12-13T02:01:00Z', creator: 'sched@example-project.iam.gserviceaccount.com', taskCount: 1, succeededCount: 1, conditions: [{ type: 'Completed', state: 'CONDITION_SUCCEEDED' }] },
        { name: `${RUN}/executions/nightly-new`, createTime: '2026-12-14T02:00:00Z', startTime: '2026-12-14T02:00:02Z', creator: 'dev@example.com', taskCount: 2, runningCount: 2 },
      ],
    });
    fake.gcpAnswers.set('cloudresourcemanager.googleapis.com/v1/projects/example-project', { projectNumber: '123456789012' });
    fake.gcpAnswers.set('cloudscheduler.googleapis.com/v1/projects/example-project/locations/europe-west4/jobs?', {
      jobs: [
        { name: 'projects/example-project/locations/europe-west4/jobs/nightly-trigger', schedule: '0 2 * * *', timeZone: 'Europe/Istanbul', state: 'ENABLED', scheduleTime: '2026-12-15T02:00:00Z', httpTarget: { uri: 'https://europe-west4-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/123456789012/jobs/nightly:run', oauthToken: { serviceAccountEmail: 'sched@example-project.iam.gserviceaccount.com' } } },
        { name: 'projects/example-project/locations/europe-west4/jobs/other', schedule: '* * * * *', state: 'ENABLED', httpTarget: { uri: 'https://run.googleapis.com/v2/projects/example-project/locations/europe-west4/jobs/other:run' } },
      ],
    });
    fake.gcpAnswers.set(`GET ${RUN}`, {
      name: 'projects/example-project/locations/europe-west4/jobs/nightly',
      executionCount: 41,
      template: { taskCount: 2, parallelism: 2, template: { maxRetries: 1, timeout: '900s', serviceAccount: 'job@example-project.iam.gserviceaccount.com', containers: [{ name: 'job', image: 'img:1', args: ['--all'], env: [{ name: 'MODE', value: 'secret-ish' }] }] } },
    });
  });

  it('lists executions newest first with the job, its trigger and who started each run', async () => {
    const view = await executionsOf(runTarget());
    expect(view.error).toBeNull();
    expect(view.rows.map((row) => [row.name, row.state, row.trigger])).toEqual([
      ['nightly-new', 'running', 'manual'],
      ['nightly-old', 'succeeded', 'schedule'],
    ]);
    expect(view.job).toMatchObject({ image: 'img:1', container: 'job', args: ['--all'], envNames: ['MODE'], taskCount: 2, maxRetries: 1, timeoutSeconds: 900, executionCount: 41 });
    expect(JSON.stringify(view)).not.toContain('secret-ish');
    expect(view.schedules).toEqual([
      { id: 'projects/example-project/locations/europe-west4/jobs/nightly-trigger', label: 'nightly-trigger', schedule: '0 2 * * *', timeZone: 'Europe/Istanbul', paused: false, lastRun: null, nextRun: '2026-12-15T02:00:00Z', source: 'cloud_scheduler' },
    ]);
  });

  it('still lists executions when Cloud Scheduler cannot be read', async () => {
    fake.gcpAnswers.set('GET https://cloudscheduler.googleapis.com/v1/projects/example-project/locations/europe-west4/jobs?pageSize', new Error('Permission cloudscheduler.jobs.list denied'));
    const view = await executionsOf(runTarget());
    expect(view.rows).toHaveLength(2);
    expect(view.schedules).toEqual([]);
    expect(view.scheduleError).toContain('cloudscheduler.jobs.list');
    expect(view.rows[1].trigger).toBe('manual');
  });

  it('runs the job with overrides, as a dry run first', async () => {
    fake.gcpAnswers.set(`POST ${RUN}:run`, { name: 'operations/op-1', metadata: { name: `${RUN}/executions/nightly-x1` } });
    const result = await runJob(runTarget(), { args: ['--since', '1d'], env: [{ name: 'MODE', value: 'quick' }], taskCount: 1, timeoutSeconds: 120 }, true, 0);
    expect(result).toEqual({ operation: 'operations/op-1', execution: 'nightly-x1' });
    const call = fake.gcp.find((entry) => entry.method === 'POST' && entry.url === `${RUN}:run`)!;
    expect(call.body).toEqual({ validateOnly: true, overrides: { containerOverrides: [{ name: 'job', args: ['--since', '1d'], env: [{ name: 'MODE', value: 'quick' }] }], taskCount: 1, timeout: '120s' } });
    await runJob(runTarget(), { args: null, env: [], taskCount: null, timeoutSeconds: null }, false, 0);
    expect(fake.gcp.filter((entry) => entry.url === `${RUN}:run`).at(-1)!.body).toEqual({ validateOnly: false });
  });

  it('cancels and deletes an execution through its own path', async () => {
    await changeExecution(runTarget(), 'cancel', 'nightly-new', 'Ayşe', true);
    await changeExecution(runTarget(), 'delete', 'nightly-old', 'Ayşe', false);
    expect(fake.gcp.map((entry) => `${entry.method} ${entry.url}`)).toEqual([`POST ${RUN}/executions/nightly-new:cancel`, `DELETE ${RUN}/executions/nightly-old`]);
    expect(fake.gcp[0].body).toEqual({ validateOnly: true });
  });

  it('pauses only a Cloud Scheduler job that starts this job, and checks without pausing on a dry run', async () => {
    await expect(setSchedulePaused(runTarget(), 'projects/example-project/locations/europe-west4/jobs/other', true, false)).rejects.toThrow('does not start this job');
    fake.gcpAnswers.set('GET https://cloudscheduler.googleapis.com/v1/projects/example-project/locations/europe-west4/jobs/nightly-trigger', { state: 'ENABLED' });
    expect(await setSchedulePaused(runTarget(), 'projects/example-project/locations/europe-west4/jobs/nightly-trigger', true, true)).toEqual({ previous: false });
    expect(fake.gcp.some((entry) => entry.url.endsWith(':pause'))).toBe(false);
    await setSchedulePaused(runTarget(), 'projects/example-project/locations/europe-west4/jobs/nightly-trigger', true, false);
    expect(fake.gcp.filter((entry) => entry.url.endsWith('nightly-trigger:pause')).map((entry) => entry.method)).toEqual(['POST']);
  });

  it('reads tasks and the logs of one task of one execution', async () => {
    fake.gcpAnswers.set(`GET ${RUN}/executions/nightly-new/tasks`, { tasks: [{ name: 'x/tasks/t1', index: 1, startTime: 's' }, { name: 'x/tasks/t0', index: 0, completionTime: 'e', conditions: [{ type: 'Completed', state: 'CONDITION_SUCCEEDED' }] }] });
    expect((await executionTasks(runTarget(), 'nightly-new')).map((task) => [task.index, task.state])).toEqual([
      [0, 'succeeded'],
      [1, 'running'],
    ]);
    fake.gcpAnswers.set(`GET ${RUN}/executions/nightly-new`, { name: 'x', createTime: '2026-12-14T02:00:00Z' });
    fake.gcpAnswers.set('POST https://logging.googleapis.com/v2/entries:list', { entries: [{ timestamp: 't2', textPayload: 'second', labels: { 'run.googleapis.com/task_index': '1' } }, { timestamp: 't1', textPayload: 'first', labels: { 'run.googleapis.com/task_index': '1' } }] });
    const lines = await executionLogs(runTarget(), 'nightly-new', '1');
    expect(lines.map((line) => line.text)).toEqual(['first', 'second']);
    const filter = (fake.gcp.find((entry) => entry.url.includes('entries:list'))!.body as { filter: string }).filter;
    expect(filter).toContain('labels."run.googleapis.com/execution_name"="nightly-new"');
    expect(filter).toContain('labels."run.googleapis.com/task_index"="1"');
    expect(filter).toContain('timestamp>="2026-12-14T01:59:00.000Z"');
  });
});

describe('Kubernetes CronJob executions', () => {
  const cron = {
    metadata: { name: 'backup', uid: 'uid-1' },
    spec: { schedule: '0 3 * * *', timeZone: 'Europe/Istanbul', suspend: false, jobTemplate: { spec: { completions: 1, template: { spec: { containers: [{ name: 'main', image: 'backup:2', args: ['--all'] }] } } } } },
    status: { lastScheduleTime: '2026-12-14T03:00:00Z' },
  };
  const owned = (name: string, status: Record<string, unknown>, created: string) => ({ metadata: { name, creationTimestamp: created, ownerReferences: [{ kind: 'CronJob', name: 'backup' }] }, spec: { completions: 1 }, status });

  beforeEach(() => {
    fake.kubeAnswers.set('GET /apis/batch/v1/namespaces/ops/cronjobs/backup', cron);
    fake.kubeAnswers.set('GET /apis/batch/v1/namespaces/ops/jobs?limit=1000', {
      items: [
        owned('backup-1', { succeeded: 1, conditions: [{ type: 'Complete', status: 'True' }] }, '2026-12-13T03:00:00Z'),
        { metadata: { name: 'unrelated', ownerReferences: [{ kind: 'CronJob', name: 'other' }] }, status: {} },
        owned('backup-2', { active: 1, startTime: 's' }, '2026-12-14T03:00:00Z'),
      ],
    });
    fake.kubeAnswers.set('GET /apis/batch/v1/namespaces/ops/jobs/backup-2', owned('backup-2', { active: 1, startTime: 's' }, '2026-12-14T03:00:00Z'));
    fake.kubeAnswers.set('GET /apis/batch/v1/namespaces/ops/jobs/backup-1', owned('backup-1', { conditions: [{ type: 'Complete', status: 'True' }] }, '2026-12-13T03:00:00Z'));
    fake.kubeAnswers.set('GET /apis/batch/v1/namespaces/ops/jobs/foreign', { metadata: { name: 'foreign', ownerReferences: [{ kind: 'CronJob', name: 'other' }] } });
  });

  it("lists only the CronJob's own jobs, newest first, with its schedule", async () => {
    const view = await executionsOf(cronTarget());
    expect(view.error).toBeNull();
    expect(view.rows.map((row) => [row.name, row.state])).toEqual([
      ['backup-2', 'running'],
      ['backup-1', 'succeeded'],
    ]);
    expect(view.schedules[0]).toMatchObject({ schedule: '0 3 * * *', timeZone: 'Europe/Istanbul', paused: false, lastRun: '2026-12-14T03:00:00Z', source: 'cronjob' });
    expect(view.suspended).toBe(false);
    expect(view.job).toMatchObject({ image: 'backup:2', container: 'main', executionCount: 2 });
  });

  it('runs the CronJob now by creating an owned Job, dry run first', async () => {
    const result = await runJob(cronTarget(), { args: ['--quick'], env: [], taskCount: null, timeoutSeconds: null }, true, Date.UTC(2026, 11, 14));
    expect(result.execution).toMatch(/^backup-manual-/);
    const post = fake.kube.find((entry) => entry.method === 'POST')!;
    expect(post).toMatchObject({ path: '/apis/batch/v1/namespaces/ops/jobs', dryRun: true });
    expect(post.body).toMatchObject({ kind: 'Job', metadata: { name: result.execution, ownerReferences: [{ kind: 'CronJob', uid: 'uid-1' }] } });
  });

  it('stops a running job by suspending it, refuses a finished one, and deletes in the background', async () => {
    await changeExecution(cronTarget(), 'cancel', 'backup-2', 'Ayşe', false);
    expect(fake.kube.find((entry) => entry.method === 'PATCH')).toMatchObject({ path: '/apis/batch/v1/namespaces/ops/jobs/backup-2', body: { metadata: { annotations: { 'wizmoni.io/cancelled-by': 'Ayşe' } }, spec: { suspend: true } } });
    await expect(changeExecution(cronTarget(), 'cancel', 'backup-1', 'Ayşe', false)).rejects.toThrow('not finished');
    await changeExecution(cronTarget(), 'delete', 'backup-1', 'Ayşe', true);
    expect(fake.kube.find((entry) => entry.method === 'DELETE')).toMatchObject({ path: '/apis/batch/v1/namespaces/ops/jobs/backup-1?propagationPolicy=Background', dryRun: true });
    await expect(changeExecution(cronTarget(), 'delete', 'foreign', 'Ayşe', false)).rejects.toThrow('does not belong');
  });

  it('suspends the schedule with a patch, and reads only pods of its own jobs', async () => {
    expect(await setSchedulePaused(cronTarget(), 'backup', true, true)).toEqual({ previous: false });
    expect(fake.kube.find((entry) => entry.method === 'PATCH')).toMatchObject({ path: '/apis/batch/v1/namespaces/ops/cronjobs/backup', body: { spec: { suspend: true } }, dryRun: true });
    fake.kubeAnswers.set('GET /api/v1/namespaces/ops/pods?labelSelector=job-name%3Dbackup-2', { items: [{ metadata: { name: 'backup-2-abc' }, status: { phase: 'Running' } }] });
    await expect(executionLogs(cronTarget(), 'backup-2', 'some-other-pod')).rejects.toThrow('does not belong');
    const lines = await executionLogs(cronTarget(), 'backup-2', 'backup-2-abc');
    expect(lines.map((line) => [line.at, line.text, line.source])).toEqual([
      ['2026-12-14T03:00:01Z', 'starting backup', 'backup-2-abc'],
      ['2026-12-14T03:00:09Z', 'done', 'backup-2-abc'],
    ]);
    expect(fake.kube.at(-1)!.path).toBe('/api/v1/namespaces/ops/pods/backup-2-abc/log?tailLines=1000&timestamps=true&container=main');
  });
});
