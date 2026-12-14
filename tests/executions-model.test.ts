import { describe, expect, it } from 'vitest';
import {
  argsFromText,
  checkOverrides,
  cloudRunExecutionRow,
  cloudRunExecutionState,
  cloudRunOverrides,
  cloudRunTask,
  durationSeconds,
  envFromText,
  jobFromCronJob,
  kubeJobRow,
  kubeJobState,
  kubePodTask,
  manualJobName,
  NO_OVERRIDES,
  parseSeconds,
  runOverridesSchema,
  schedulerTargetsJob,
} from '@/core/executions/model';
import { consoleLinks, hostAbilities, hostOf } from '@/core/hosts/target';
import { cloudLoggingFilter } from '@/core/logs/query';
import { workerConfigSchema } from '@/core/resources/kinds';
import { jobFailed, notReady, noInstances } from '@/core/rules/worker-rules';
import { EMPTY_PLATFORM } from '@/core/workers/derive';

describe('Cloud Run execution state', () => {
  it('reads running, succeeded, failed, cancelled and pending', () => {
    expect(cloudRunExecutionState({ createTime: 'a' })).toBe('pending');
    expect(cloudRunExecutionState({ startTime: 'a', runningCount: 2 })).toBe('running');
    expect(cloudRunExecutionState({ completionTime: 'b', succeededCount: 3, taskCount: 3, conditions: [{ type: 'Completed', state: 'CONDITION_SUCCEEDED' }] })).toBe('succeeded');
    expect(cloudRunExecutionState({ completionTime: 'b', failedCount: 1, conditions: [{ type: 'Completed', state: 'CONDITION_FAILED' }] })).toBe('failed');
    expect(cloudRunExecutionState({ completionTime: 'b', cancelledCount: 2, succeededCount: 1, taskCount: 3 })).toBe('cancelled');
    expect(cloudRunExecutionState({ startTime: 'a', cancelledCount: 1, runningCount: 0 })).toBe('cancelled');
  });

  it('marks executions started by a Cloud Scheduler account as scheduled and keeps the failure message', () => {
    const scheduler = new Set(['sched@p.iam.gserviceaccount.com']);
    const scheduled = cloudRunExecutionRow(
      {
        name: 'projects/p/locations/r/jobs/nightly/executions/nightly-abc12',
        creator: 'sched@p.iam.gserviceaccount.com',
        createTime: '2026-12-14T02:00:00Z',
        startTime: '2026-12-14T02:00:05Z',
        completionTime: '2026-12-14T02:03:05Z',
        taskCount: 4,
        succeededCount: 3,
        failedCount: 1,
        retriedCount: 2,
        conditions: [{ type: 'Completed', state: 'CONDITION_FAILED', message: 'Task nightly-abc12-task3 failed with exit code 2' }],
        logUri: 'https://console.cloud.google.com/logs/viewer?x',
      },
      scheduler,
    );
    expect(scheduled).toMatchObject({ name: 'nightly-abc12', state: 'failed', trigger: 'schedule', by: 'sched@p.iam.gserviceaccount.com', message: 'Task nightly-abc12-task3 failed with exit code 2' });
    expect(scheduled.tasks).toEqual({ total: 4, running: 0, succeeded: 3, failed: 1, cancelled: 0, retried: 2 });
    expect(cloudRunExecutionRow({ name: 'x/executions/e1', creator: 'dev@example.com' }, scheduler).trigger).toBe('manual');
    expect(cloudRunExecutionRow({ name: 'x/executions/e1' }, scheduler).trigger).toBe('unknown');
  });

  it('reads a task with its exit code and retries', () => {
    expect(
      cloudRunTask({
        name: 'x/tasks/nightly-abc12-task3',
        index: 3,
        retried: 2,
        startTime: 's',
        completionTime: 'e',
        conditions: [{ type: 'Completed', state: 'CONDITION_FAILED', reason: 'Failed' }],
        lastAttemptResult: { exitCode: 2, status: { code: 2, message: 'exit 2' } },
      }),
    ).toMatchObject({ name: 'nightly-abc12-task3', index: 3, state: 'failed', exitCode: 2, retries: 2, message: 'exit 2' });
    expect(cloudRunTask({ name: 'x/tasks/t0', index: 0, conditions: [{ type: 'Completed', state: 'CONDITION_FAILED', reason: 'Cancelled' }] }).state).toBe('cancelled');
    expect(cloudRunTask({ name: 'x/tasks/t1', index: 1, startTime: 's' }).state).toBe('running');
  });
});

describe('Kubernetes job state', () => {
  const job = (status: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ metadata: { name: 'backup-29001', creationTimestamp: 'c', ownerReferences: [{ kind: 'CronJob', name: 'backup' }] }, spec: { completions: 1 }, status, ...extra });

  it('reads complete, failed, stopped, running and pending', () => {
    expect(kubeJobState(job({ conditions: [{ type: 'Complete', status: 'True' }] }))).toBe('succeeded');
    expect(kubeJobState(job({ failed: 7, conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded' }] }))).toBe('failed');
    expect(kubeJobState(job({}, { spec: { suspend: true } }))).toBe('cancelled');
    expect(kubeJobState(job({ active: 1, startTime: 's' }))).toBe('running');
    expect(kubeJobState(job({}))).toBe('pending');
  });

  it('tells a manual run from a scheduled one and keeps who stopped it', () => {
    const manual = kubeJobRow({ ...job({ active: 1, startTime: 's' }), metadata: { name: 'backup-manual-x', annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' }, ownerReferences: [{ kind: 'CronJob', name: 'backup' }] } });
    expect(manual).toMatchObject({ trigger: 'manual', state: 'running', finished: null });
    const failed = kubeJobRow(job({ failed: 3, startTime: 's', conditions: [{ type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded', message: 'Job has reached the specified backoff limit', lastTransitionTime: 'f' }] }));
    expect(failed).toMatchObject({ trigger: 'schedule', state: 'failed', finished: 'f', message: 'Job has reached the specified backoff limit' });
    expect(failed.tasks.retried).toBe(2);
    const stopped = kubeJobRow({ ...job({ startTime: 's' }, { spec: { suspend: true } }), metadata: { name: 'b', annotations: { 'wizmoni.io/cancelled-by': 'Ayşe' }, ownerReferences: [] } });
    expect(stopped).toMatchObject({ state: 'cancelled', cancelledBy: 'Ayşe', trigger: 'unknown' });
  });

  it('reads a pod as a task with its exit code, restarts and node', () => {
    const task = kubePodTask(
      {
        metadata: { name: 'backup-29001-x7', labels: { 'batch.kubernetes.io/job-completion-index': '0' } },
        spec: { nodeName: 'node-a' },
        status: { phase: 'Failed', startTime: 's', containerStatuses: [{ name: 'main', restartCount: 1, state: { terminated: { exitCode: 137, reason: 'OOMKilled', finishedAt: 'f' } } }] },
      },
      'main',
    );
    expect(task).toMatchObject({ index: 0, state: 'failed', exitCode: 137, retries: 1, message: 'OOMKilled', node: 'node-a', finished: 'f' });
  });
});

describe('run overrides', () => {
  it('parses arguments and variables from text, one per line', () => {
    expect(argsFromText('--date\n2026-12-01\n\n--dry-run\r\n')).toEqual(['--date', '2026-12-01', '--dry-run']);
    expect(envFromText('MODE=full\nURL=https://x/?a=b\n\nEMPTY')).toEqual([
      { name: 'MODE', value: 'full' },
      { name: 'URL', value: 'https://x/?a=b' },
      { name: 'EMPTY', value: '' },
    ]);
  });

  it('refuses bad or repeated variable names and bad numbers', () => {
    expect(checkOverrides({ ...NO_OVERRIDES, env: [{ name: '1BAD', value: '' }] })).toBe('executions.error.envName');
    expect(checkOverrides({ ...NO_OVERRIDES, env: [{ name: 'A', value: '1' }, { name: 'A', value: '2' }] })).toBe('executions.error.envDuplicate');
    expect(checkOverrides({ ...NO_OVERRIDES, env: [{ name: 'GOOD_1', value: '' }] })).toBeNull();
    expect(runOverridesSchema.safeParse({ args: null, env: [], taskCount: 0, timeoutSeconds: null }).success).toBe(false);
    expect(runOverridesSchema.safeParse({ args: null, env: [], taskCount: null, timeoutSeconds: 8 * 24 * 3600 }).success).toBe(false);
  });

  it('builds the Cloud Run overrides body, or none when nothing is overridden', () => {
    expect(cloudRunOverrides(NO_OVERRIDES, 'job')).toBeNull();
    expect(cloudRunOverrides({ args: ['--full'], env: [{ name: 'MODE', value: 'x' }], taskCount: 5, timeoutSeconds: 600 }, 'job')).toEqual({
      containerOverrides: [{ name: 'job', args: ['--full'], env: [{ name: 'MODE', value: 'x' }] }],
      taskCount: 5,
      timeout: '600s',
    });
    expect(cloudRunOverrides({ ...NO_OVERRIDES, args: [] }, null)).toEqual({ containerOverrides: [{ args: [], clearArgs: true }] });
  });

  it('builds a manual Job from a CronJob template and changes only what is overridden', () => {
    const cron = {
      metadata: { name: 'backup', uid: 'uid-1' },
      spec: {
        schedule: '0 3 * * *',
        jobTemplate: {
          metadata: { labels: { app: 'backup' } },
          spec: {
            completions: 4,
            parallelism: 4,
            backoffLimit: 2,
            template: { spec: { restartPolicy: 'Never', containers: [{ name: 'side', image: 's' }, { name: 'main', image: 'm:1', args: ['--all'], env: [{ name: 'MODE', value: 'full' }, { name: 'KEEP', value: 'yes' }] }] } },
          },
        },
      },
    };
    const job = jobFromCronJob(cron, 'backup-manual-abc', 'main', { args: ['--since', '1d'], env: [{ name: 'MODE', value: 'quick' }, { name: 'EXTRA', value: '1' }], taskCount: 2, timeoutSeconds: 900 }) as {
      metadata: { name: string; annotations: Record<string, string>; labels: Record<string, string>; ownerReferences: { kind: string; uid: string; controller: boolean }[] };
      spec: { completions: number; parallelism: number; activeDeadlineSeconds: number; backoffLimit: number; template: { spec: { restartPolicy: string; containers: { name: string; args?: string[]; env?: { name: string; value: string }[] }[] } } };
    };
    expect(job.metadata).toMatchObject({ name: 'backup-manual-abc', labels: { app: 'backup' }, annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' } });
    expect(job.metadata.ownerReferences).toEqual([{ apiVersion: 'batch/v1', kind: 'CronJob', name: 'backup', uid: 'uid-1', controller: true }]);
    expect(job.spec).toMatchObject({ completions: 2, parallelism: 2, activeDeadlineSeconds: 900, backoffLimit: 2 });
    expect(job.spec.template.spec.restartPolicy).toBe('Never');
    expect(job.spec.template.spec.containers[0]).toEqual({ name: 'side', image: 's' });
    expect(job.spec.template.spec.containers[1].args).toEqual(['--since', '1d']);
    expect(job.spec.template.spec.containers[1].env).toEqual([
      { name: 'MODE', value: 'quick' },
      { name: 'KEEP', value: 'yes' },
      { name: 'EXTRA', value: '1' },
    ]);
    expect(cron.spec.jobTemplate.spec.template.spec.containers[1].args).toEqual(['--all']);
    expect(cron.spec.jobTemplate.spec.completions).toBe(4);
  });

  it('names a manual job within the 63-character limit', () => {
    const long = 'a'.repeat(70);
    const name = manualJobName(long, Date.UTC(2026, 11, 14));
    expect(name.length).toBeLessThanOrEqual(63);
    expect(name).toMatch(/^a+-manual-[0-9a-z]+$/);
    expect(manualJobName('backup', Date.UTC(2026, 11, 14))).toMatch(/^backup-manual-[0-9a-z]+$/);
  });
});

describe('Cloud Scheduler triggers', () => {
  const job = { project: 'example-project', projectNumber: '123456789012', region: 'europe-west4', name: 'nightly' };

  it('matches both URI forms of the job, and nothing else', () => {
    expect(schedulerTargetsJob('https://run.googleapis.com/v2/projects/example-project/locations/europe-west4/jobs/nightly:run', job)).toBe(true);
    expect(schedulerTargetsJob('https://europe-west4-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/123456789012/jobs/nightly:run', job)).toBe(true);
    expect(schedulerTargetsJob('https://run.googleapis.com/v2/projects/example-project/locations/europe-west1/jobs/nightly:run', job)).toBe(false);
    expect(schedulerTargetsJob('https://run.googleapis.com/v2/projects/other/locations/europe-west4/jobs/nightly:run', job)).toBe(false);
    expect(schedulerTargetsJob('https://run.googleapis.com/v2/projects/example-project/locations/europe-west4/jobs/nightly-2:run', job)).toBe(false);
    expect(schedulerTargetsJob('https://example.com/hook', job)).toBe(false);
    expect(schedulerTargetsJob(undefined, job)).toBe(false);
  });
});

describe('job hosts', () => {
  it('turn a Cloud Run job and a CronJob worker into hosts with executions, not revisions', () => {
    const run = hostOf('worker', workerConfigSchema.parse({ platform: 'cloud_run_job', cloudRun: { project: 'p', region: 'r', name: 'nightly' } }));
    expect(run).toEqual({ type: 'cloud_run_job', project: 'p', region: 'r', name: 'nightly' });
    expect(hostAbilities(run)).toMatchObject({ logs: 'cloud_logging', executions: 'cloud_run', revisions: null, traffic: false, configExport: false });
    expect(consoleLinks(run)[0].url).toContain('/run/jobs/details/r/nightly/executions?project=p');
    const cron = hostOf('worker', workerConfigSchema.parse({ platform: 'kubernetes', kubernetes: { workload: 'cronjob', name: 'backup', namespace: 'ops' } }));
    expect(cron).toMatchObject({ type: 'kubernetes', workload: 'cronjob', name: 'backup' });
    expect(hostAbilities(cron)).toMatchObject({ logs: 'kubernetes', executions: 'kubernetes', revisions: null, rollout: false });
    const deployment = hostOf('worker', workerConfigSchema.parse({ platform: 'kubernetes', kubernetes: { name: 'api' } }));
    expect(hostAbilities(deployment)).toMatchObject({ executions: null, revisions: 'kubernetes', rollout: true });
  });

  it('read a Cloud Run job from Cloud Logging by its job name', () => {
    const filter = cloudLoggingFilter({ type: 'cloud_run_job', project: 'p', region: 'europe-west4', name: 'nightly' }, { from: 0, to: 1, level: 'all', text: '', limit: 100 } as never);
    expect(filter).toContain('resource.type="cloud_run_job"');
    expect(filter).toContain('resource.labels.job_name="nightly"');
  });

  it('read durations and timeouts', () => {
    expect(durationSeconds('2026-12-14T02:00:00Z', '2026-12-14T02:03:05Z', 0)).toBe(185);
    expect(durationSeconds('2026-12-14T02:00:00Z', null, Date.parse('2026-12-14T02:00:30Z'))).toBe(30);
    expect(durationSeconds(null, null, 0)).toBeNull();
    expect(parseSeconds('600s')).toBe(600);
    expect(parseSeconds('1.5s')).toBe(2);
    expect(parseSeconds(undefined)).toBeNull();
  });
});

describe('worker rules for jobs', () => {
  const derived = (platformInfo: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ kind: 'worker', platform: 'cloud_run_job', instances: 0, throughput: { backlog: 50 }, consumes: [], produces: [], platformInfo: { ...EMPTY_PLATFORM, reachable: true, ...platformInfo }, ...extra }) as never;

  it('raise a job failure from the last finished execution and close when it succeeds', () => {
    const failed = jobFailed.evaluate({ derived: derived({ ready: false, job: { lastFinished: 'nightly-abc12', lastState: 'failed' } }), history: [], params: { _: true } } as never);
    expect(failed).toEqual([{ subject: 'platform', severity: 'CRIT', params: { execution: 'nightly-abc12' }, evidence: { execution: 'nightly-abc12' } }]);
    expect(jobFailed.evaluate({ derived: derived({ ready: true, job: { lastFinished: 'nightly-abc13', lastState: 'succeeded' } }), history: [], params: { _: true } } as never)).toEqual([]);
    expect(jobFailed.evaluate({ derived: derived({ ready: false }), history: [], params: { _: true } } as never)).toEqual([]);
  });

  it('keep service rules quiet for a job between runs', () => {
    const between = derived({ ready: false, job: { lastFinished: 'x', lastState: 'failed' } });
    expect(noInstances.evaluate({ derived: between, history: [], params: { _: true } } as never)).toEqual([]);
    expect(notReady.evaluate({ derived: between, history: [], params: { forFrames: 2 } } as never)).toEqual([]);
    const service = derived({ ready: false }, { platform: 'cloud_run_service' });
    expect(noInstances.evaluate({ derived: service, history: [], params: { _: true } } as never)).toHaveLength(1);
  });
});
