import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResourceDerived } from '@/core/resources/derived';
import type { PlatformInfo } from '@/core/workers/derive';
import type * as HttpModule from '@/services/net/http';
import { noteVersion } from '@/services/deploys/record';
import { cloudRunJobInfo } from '@/services/gcp/jobs';
import type { Reachable } from '@/services/hosts/access';
import { cronJobInfo } from '@/services/kubernetes/jobs';
import { runtimeRead } from '@/services/security/runtime-reads';

const state = vi.hoisted(() => ({ markers: [] as { revision: string | null; image: string | null }[], answer: (path: string): unknown => path }));
vi.mock('@/services/db/client', () => ({
  prisma: {
    deployMarker: {
      findFirst: vi.fn(async () => state.markers.at(-1) ?? null),
      create: vi.fn(async ({ data }: { data: { revision: string | null; image: string | null } }) => {
        state.markers.push(data);
        return data;
      }),
    },
    resourceState: { findUnique: vi.fn(async () => null) },
  },
}));
vi.mock('@/services/gcp/auth', () => ({ gcpFetch: vi.fn(async (_credential: string | null, path: string) => state.answer(path)) }));
vi.mock('@/services/net/http', async (importOriginal) => ({ ...(await importOriginal<typeof HttpModule>()), httpJson: vi.fn(async (path: string) => state.answer(path)) }));

const worker = (platformInfo: PlatformInfo) => ({ kind: 'worker', platformInfo }) as unknown as ResourceDerived;
const kube = { apiUrl: 'https://kube.example.com:6443', namespace: 'shop', workload: 'cronjob' as const, name: 'nightly', container: '', tls: { ca: '', cert: '', serverName: '', insecure: false } };

beforeEach(() => {
  state.markers = [];
});

describe('the runs of a job', () => {
  it('have names of their own on Cloud Run, apart from the revision', async () => {
    const base = 'projects/acme/locations/europe-west1/jobs/nightly/executions';
    state.answer = (path) =>
      path.includes('/executions')
        ? {
            executions: [
              { name: `${base}/nightly-1`, createTime: '2026-12-30T03:00:00Z', completionTime: '2026-12-30T03:05:00Z', succeededCount: 1, taskCount: 1 },
              { name: `${base}/nightly-2`, createTime: '2026-12-31T03:00:00Z', runningCount: 2, taskCount: 2 },
            ],
          }
        : { template: { taskCount: 2, parallelism: 2, template: { containers: [{ image: 'acme/report:3', resources: { limits: { cpu: '1', memory: '512Mi' } } }] } }, latestCreatedExecution: { name: `${base}/nightly-2` } };
    expect(await cloudRunJobInfo('gcp', { project: 'acme', region: 'europe-west1', name: 'nightly' })).toMatchObject({ reachable: true, instances: 2, ready: true, revision: null, image: 'acme/report:3', job: { lastFinished: 'nightly-1', lastState: 'succeeded', latest: 'nightly-2' } });
  });

  it('have names of their own in Kubernetes too', async () => {
    const cron = { metadata: { name: 'nightly', uid: 'u1' }, spec: { schedule: '0 3 * * *', jobTemplate: { spec: { template: { spec: { containers: [{ name: 'main', image: 'acme/report:3' }] } } } } } };
    const job = (name: string, createdAt: string, status: object) => ({ metadata: { name, creationTimestamp: createdAt, ownerReferences: [{ kind: 'CronJob', name: 'nightly', uid: 'u1' }] }, status });
    state.answer = (path) => (path.includes('/cronjobs/') ? cron : { items: [job('nightly-29', '2026-12-30T03:00:00Z', { failed: 1, conditions: [{ type: 'Failed', status: 'True' }] }), job('nightly-30', '2026-12-31T03:00:00Z', { active: 1 })] });
    expect(await cronJobInfo(kube, {})).toMatchObject({ reachable: true, instances: 1, ready: false, revision: null, image: 'acme/report:3', job: { lastFinished: 'nightly-29', lastState: 'failed', latest: 'nightly-30' } });
  });

  it('are scanned like a service, with the account they use', async () => {
    const asked: string[] = [];
    const job = (serviceAccount?: string) => ({ template: { template: { serviceAccount, containers: [{ name: 'main', image: 'acme/report:latest', env: [{ name: 'API_TOKEN', value: 'plain' }, { name: 'MODE', value: 'full' }] }] } } });
    const scan = async (account?: string) => {
      state.answer = (path) => {
        asked.push(path);
        return job(account);
      };
      const host = { type: 'cloud_run_job', project: 'acme', region: 'europe-west1', name: 'nightly' } as const;
      const read = await runtimeRead({ id: 'job-1', name: 'Nightly', kind: 'worker', credentialId: 'gcp', host, docker: null, kube: null, platformSecret: {} } as unknown as Reachable);
      if (!read || read === 'managed') throw new Error('nothing read');
      return read;
    };
    const read = await scan();
    expect(asked).toEqual([expect.stringMatching(/\/projects\/acme\/locations\/europe-west1\/jobs\/nightly$/)]);
    expect(read.facts).toMatchObject([{ platform: 'cloud_run', name: 'main', image: 'acme/report:latest', plainSecrets: ['API_TOKEN'] }]);
    expect(Object.fromEntries(read.extra.map((item) => [item.key, item.state]))).toEqual({ 'security.run.identity': 'fail', 'security.run.public': 'skip', 'security.kubernetes.network': 'skip' });
    expect((await scan('reports@acme.iam.gserviceaccount.com')).extra[0]).toMatchObject({ key: 'security.run.identity', state: 'pass' });
  });

  it('are no deploys: only a new image is one', async () => {
    const info = (latest: string, image: string) => ({ reachable: true, revision: null, image, job: { lastFinished: null, lastState: null, latest } }) as PlatformInfo;
    const resource = { id: 'job-1', projectId: 'project-1' };
    expect(await noteVersion(resource, worker(info('nightly-1', 'acme/report:3')))).toBeNull();
    expect(await noteVersion(resource, worker(info('nightly-2', 'acme/report:3')))).toBeNull();
    expect(state.markers).toEqual([]);
    expect(await noteVersion(resource, worker(info('nightly-3', 'acme/report:4')))).toMatchObject({ source: 'platform', image: 'acme/report:4', previousImage: 'acme/report:3', revision: null });
  });

  it('do not count as a deploy after the upgrade either, when the last reading still held a run as its revision', async () => {
    state.markers = [{ revision: 'nightly-7', image: 'acme/report:3' }];
    expect(await noteVersion({ id: 'job-2', projectId: 'project-1' }, worker({ reachable: true, revision: null, image: 'acme/report:3', job: { lastFinished: null, lastState: null, latest: 'nightly-8' } } as PlatformInfo))).toBeNull();
    expect(state.markers).toHaveLength(1);
  });
});
