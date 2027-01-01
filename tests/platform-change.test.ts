import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as HttpModule from '@/services/net/http';
import { setCloudRunInstances, setCloudRunResources } from '@/services/gcp/run';
import { resizeKubernetes, scaleKubernetes } from '@/services/kubernetes/api';

const cloud = vi.hoisted(() => ({ writes: [] as { path: string; body: unknown }[], answer: {} as unknown }));
vi.mock('@/services/gcp/auth', () => ({
  gcpFetch: vi.fn(async (_credential: string | null, path: string, init?: { method?: string; body?: unknown }) => {
    if (init?.method === 'PATCH') cloud.writes.push({ path, body: init.body });
    return cloud.answer;
  }),
}));
vi.mock('@/services/net/http', async (importOriginal) => ({
  ...(await importOriginal<typeof HttpModule>()),
  httpJson: vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PATCH') cloud.writes.push({ path, body: JSON.parse(init.body!) });
    return cloud.answer;
  }),
}));

const run = { project: 'acme', region: 'europe-west1', name: 'api' };
const workload = { apiUrl: 'https://kube.example.com:6443', namespace: 'shop', workload: 'deployment' as const, name: 'api', container: '', tls: { ca: '', cert: '', serverName: '', insecure: false } };

beforeEach(() => {
  cloud.writes = [];
});

describe('a change of Cloud Run', () => {
  it('is made only when the number is another one, whichever field holds it', async () => {
    cloud.answer = { name: 'api', scaling: { minInstanceCount: 2 } };
    expect(await setCloudRunInstances('gcp', run, 'service', 2)).toEqual({ field: 'scaling.minInstanceCount', previous: 2, unchanged: true });
    expect(await setCloudRunInstances('gcp', run, 'service', 3)).toEqual({ field: 'scaling.minInstanceCount', previous: 2 });
    cloud.answer = { name: 'api', scaling: { scalingMode: 'MANUAL', manualInstanceCount: 4 } };
    expect(await setCloudRunInstances('gcp', run, 'service', 4)).toMatchObject({ field: 'scaling.manualInstanceCount', unchanged: true });
    expect(await setCloudRunInstances('gcp', run, 'workerPool', 4)).toMatchObject({ unchanged: true });
    expect(await setCloudRunInstances('gcp', run, 'workerPool', 0)).toEqual({ field: 'scaling.manualInstanceCount', previous: 4 });
    expect(cloud.writes.map((write) => write.body)).toEqual([{ scaling: { minInstanceCount: 3 } }, { scaling: { manualInstanceCount: 0 } }]);
  });

  it('makes no new revision for the same size in other words', async () => {
    cloud.answer = { name: 'api', template: { containers: [{ name: 'api', image: 'acme/api:1.4', resources: { limits: { cpu: '1000m', memory: '2Gi' } } }] } };
    expect(await setCloudRunResources('gcp', run, 'service', { cpu: '1', memory: '2048Mi' })).toMatchObject({ unchanged: true });
    expect(cloud.writes).toEqual([]);
    expect(await setCloudRunResources('gcp', run, 'service', { cpu: '2', memory: '2Gi' })).toEqual({ field: 'template.containers[0].resources.limits', previous: { cpu: '1000m', memory: '2Gi' } });
    expect(cloud.writes).toHaveLength(1);
  });
});

describe('a change of a Kubernetes workload', () => {
  it('is made only when the number of replicas is another one', async () => {
    cloud.answer = { spec: { replicas: 3 } };
    expect(await scaleKubernetes(workload, {}, 3)).toEqual({ field: 'spec.replicas', previous: 3, unchanged: true });
    expect(await scaleKubernetes(workload, {}, 5)).toEqual({ field: 'spec.replicas', previous: 3 });
    cloud.answer = { spec: {} };
    expect(await scaleKubernetes(workload, {}, 0)).toMatchObject({ unchanged: true });
    expect(cloud.writes).toHaveLength(1);
  });

  it('rolls no pods when both the limit and the request are already that', async () => {
    const container = (limits: object, requests: object) => ({ spec: { template: { spec: { containers: [{ name: 'api', resources: { limits, requests } }] } } } });
    cloud.answer = container({ cpu: '500m', memory: '512Mi' }, { cpu: '0.5', memory: '512Mi' });
    expect(await resizeKubernetes(workload, {}, { cpu: '500m', memory: '512Mi' })).toMatchObject({ container: 'api', unchanged: true });
    cloud.answer = container({ cpu: '500m', memory: '512Mi' }, { cpu: '100m', memory: '128Mi' });
    expect(await resizeKubernetes(workload, {}, { cpu: '500m', memory: '512Mi' })).toEqual({ container: 'api', previous: { cpu: '500m', memory: '512Mi' } });
    expect(cloud.writes).toHaveLength(1);
  });
});
