import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppPlan, WebSite } from '@/core/azure/app-service';
import type { AppReplica, ContainerApp } from '@/core/azure/container-apps';
import { AWS_TARGET_DEFAULT } from '@/core/resources/kinds';
import { forgetAzureTokens } from '@/services/azure/auth';
import { setPlanInstances, setPlanSize, siteAction } from '@/services/azure/app-service';
import { changeRevision, setAppReplicas, setAppSize, setAppTraffic } from '@/services/azure/container-apps';
import { startContainerJob, stopContainerExecution } from '@/services/azure/container-jobs';
import { forgetReads } from '@/services/platforms/cached';
import type { PlatformTarget } from '@/services/platforms/workers';
import { platformInfo } from '@/services/platforms/workers';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, azureCredential, azureMonitor, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const GIB = 1024 ** 3;
const NOW = Date.parse('2026-12-30T10:00:00Z');
const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop`;
const place = (name: string) => ({ subscription: AZURE.subscription, group: 'shop', name });
const config = (platform: PlatformTarget['platform'], name: string): PlatformTarget => ({ platform, cloudRun: { project: '', region: '', name: '' }, aws: AWS_TARGET_DEFAULT, azure: place(name), kubernetes: {} as never, docker: {} as never });

let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;
const changes = () => cloud.calls.filter((call) => !isAzureToken(call) && call.method !== 'GET');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isAzureToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call, decodeURIComponent(call.url.pathname))));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAzureTokens('azure');
});

describe('a container app', () => {
  const ID = `${GROUP}/providers/Microsoft.App/containerApps/api`;
  const replica = (name: string, container: Record<string, unknown> = {}, over: AppReplica['properties'] = {}): AppReplica => ({
    name,
    properties: { createdTime: '2026-12-30T08:00:00+00:00', runningState: 'Running', containers: [{ name: 'api', ready: true, started: true, restartCount: 1, runningState: 'Running', ...container }], ...over },
  });
  let app: ContainerApp;
  let replicas: Record<string, AppReplica[]>;

  beforeEach(() => {
    app = {
      name: 'api',
      location: 'West Europe',
      properties: {
        provisioningState: 'Succeeded',
        runningStatus: 'Running',
        latestRevisionName: 'api--v7',
        latestReadyRevisionName: 'api--v7',
        configuration: { activeRevisionsMode: 'Multiple', ingress: { fqdn: 'api.example.westeurope.azurecontainerapps.io', external: true, traffic: [{ latestRevision: true, weight: 100 }] } },
        template: { revisionSuffix: 'v7', containers: [{ name: 'api', image: 'acme/api:1.4', resources: { cpu: 0.5, memory: '1Gi' } }], scale: { minReplicas: 1, maxReplicas: 5 } },
      },
    };
    replicas = { 'api--v7': [replica('api--v7-5d9c-a'), replica('api--v7-5d9c-b')] };
    answer = (call, path) => {
      if (path === ID) return call.method === 'GET' ? { json: app } : { status: 202, json: {} };
      if (path === `${ID}/revisions`) return { json: { value: Object.keys(replicas).map((name, index) => ({ name, properties: { active: true, createdTime: `2026-12-2${9 - index}T10:00:00+00:00`, replicas: replicas[name].length } })) } };
      const revision = /\/revisions\/([^/]+)\/replicas$/.exec(path)?.[1];
      if (revision) return { json: { value: replicas[revision] } };
      if (/\/(?:restart|activate|deactivate)$/.test(path)) return { status: 200, json: {} };
      return azureMonitor(call, (name) => (name === 'UsageNanoCores' ? { 'api--v7-5d9c-a': [1e8, 2.5e8], 'api--v7-5d9c-b': 5e7 } : { 'api--v7-5d9c-a': GIB / 2 }));
    };
  });

  it('is shown replica by replica, each with its share of what it may use', async () => {
    const info = await platformInfo(config('azure_container_app', 'api'), 'azure', {});
    expect(info).toMatchObject({ reachable: true, instances: 2, minInstances: 1, maxInstances: 5, scalingMode: 'AUTOMATIC', ready: true, restarts: 2, revision: 'api--v7', image: 'acme/api:1.4', cpuLimit: '0.5', memoryLimit: '1Gi', url: 'https://api.example.westeurope.azurecontainerapps.io', note: null });
    expect(info.cpuUtilization).toBeCloseTo((0.5 + 0.1) / 2, 9);
    expect(info.memoryUtilization).toBeCloseTo(0.5, 9);
    expect(info.instanceList!.map((item) => [item.name, item.state, item.cores, item.memory, item.startedAt, item.node])).toEqual([
      ['5d9c-a', 'running', 0.25, GIB / 2, Date.parse('2026-12-30T08:00:00Z'), 'api--v7'],
      ['5d9c-b', 'running', 0.05, null, Date.parse('2026-12-30T08:00:00Z'), 'api--v7'],
    ]);
  });

  it('tells a replica that keeps falling over, one that waits for its image and one that is not ready', async () => {
    replicas = {
      'api--v7': [
        replica('api--v7-1-a', { ready: false, runningState: 'Waiting', runningStateDetails: 'CrashLoopBackOff: back-off 40s restarting failed container', restartCount: 6 }),
        replica('api--v7-1-b', { ready: false, runningState: 'Waiting', runningStateDetails: 'ImagePullBackOff' }),
        replica('api--v7-1-c', { ready: false }),
        replica('api--v7-1-d', { ready: false, runningState: 'Terminated', runningStateDetails: 'exit code 137' }),
      ],
    };
    const info = await platformInfo(config('azure_container_app', 'api'), 'azure', {});
    expect(Object.fromEntries(info.instanceList!.map((item) => [item.name, item.state]))).toEqual({ '1-a': 'restarting', '1-b': 'waiting', '1-c': 'unhealthy', '1-d': 'failed' });
    expect(info).toMatchObject({ instances: 1, ready: false, note: { code: 'partly' } });
  });

  it('knows the difference between scaled to zero, stopped and a revision that never became ready', async () => {
    replicas = { 'api--v7': [] };
    app.properties!.template!.scale!.minReplicas = null;
    expect(await platformInfo(config('azure_container_app', 'api'), 'azure', {})).toMatchObject({ instances: 0, minInstances: 0, ready: null, note: { code: 'zero' } });
    app.properties!.runningStatus = 'Stopped';
    expect(await platformInfo(config('azure_container_app', 'api'), 'azure', {})).toMatchObject({ ready: false, note: { code: 'stopped', detail: 'Stopped' } });
    app.properties!.runningStatus = 'Running';
    app.properties!.template!.scale!.minReplicas = 1;
    app.properties!.latestReadyRevisionName = 'api--v6';
    expect(await platformInfo(config('azure_container_app', 'api'), 'azure', {})).toMatchObject({ ready: null, note: { code: 'starting', detail: 'api--v7' } });
  });

  it('says in Azure’s words why it cannot be read', async () => {
    answer = () => ({ status: 403, json: { error: { code: 'AuthorizationFailed', message: 'The client does not have authorization to perform action \'Microsoft.App/containerApps/read\'.' } } });
    expect(await platformInfo(config('azure_container_app', 'api'), 'azure', {})).toMatchObject({ reachable: false, error: expect.stringContaining('AuthorizationFailed') });
  });

  it('gets another number of replicas without a new image and without repeating the suffix', async () => {
    expect(await setAppReplicas('azure', place('api'), 8)).toEqual({ field: 'template.scale.minReplicas', previous: 1, most: 8 });
    expect(changes()).toHaveLength(1);
    expect(changes()[0]).toMatchObject({ method: 'PATCH', json: { properties: { template: { revisionSuffix: null, scale: { minReplicas: 8, maxReplicas: 8 } } } } });
    expect(changes()[0].url.searchParams.get('api-version')).toBe('2025-01-01');
  });

  it('is left alone when it already keeps that many', async () => {
    expect(await setAppReplicas('azure', place('api'), 1)).toEqual({ field: 'template.scale.minReplicas', previous: 1, most: 5, unchanged: true });
    expect(changes()).toHaveLength(0);
  });

  it('makes no new revision for a size it already has', async () => {
    expect(await setAppSize('azure', place('api'), { cpu: '300m', memory: '1024Mi' })).toMatchObject({ previous: { cpu: '0.5', memory: '1Gi' }, now: { cpu: '0.5', memory: '1Gi' }, unchanged: true });
    expect(changes()).toHaveLength(0);
  });

  it('gets a size the consumption plan has, and refuses one it has not', async () => {
    expect(await setAppSize('azure', place('api'), { cpu: '600m', memory: '1Gi' })).toEqual({ field: 'template.containers[0].resources', previous: { cpu: '0.5', memory: '1Gi' }, now: { cpu: '0.75', memory: '1.5Gi' } });
    expect(changes()[0].json).toMatchObject({ properties: { template: { containers: [{ name: 'api', image: 'acme/api:1.4', resources: { cpu: 0.75, memory: '1.5Gi' } }] } } });
    await expect(setAppSize('azure', place('api'), { cpu: '8', memory: '16Gi' })).rejects.toThrow('at most 4 vCPUs');
    app.properties!.workloadProfileName = 'D8';
    expect((await setAppSize('azure', place('api'), { cpu: '6', memory: '20Gi' })).now).toEqual({ cpu: '6', memory: '20Gi' });
  });

  it('shares its requests out over revisions and runs an operation on one', async () => {
    expect(await setAppTraffic('azure', place('api'), [{ revisionName: 'api--v6', weight: 20 }, { revisionName: 'api--v7', weight: 80 }])).toEqual({ previous: [{ latestRevision: true, weight: 100 }] });
    expect(changes()[0].json).toEqual({ properties: { configuration: { ingress: { traffic: [{ revisionName: 'api--v6', weight: 20 }, { revisionName: 'api--v7', weight: 80 }] } } } });
    await changeRevision('azure', place('api'), 'api--v7', 'restart');
    expect(changes()[1].url.pathname).toBe(`${ID}/revisions/api--v7/restart`);
    app.properties!.configuration!.ingress = null;
    await expect(setAppTraffic('azure', place('api'), [])).rejects.toThrow('takes no requests');
  });
});

describe('an app of App Service', () => {
  const ID = `${GROUP}/providers/Microsoft.Web/sites/shop`;
  const PLAN = `${GROUP}/providers/Microsoft.Web/serverfarms/plan`;
  const one = '7f3ae6c2b1d04a1c9e55f0a1b2c3d4e5f60718293a4b5c6d7e8f901234567890';
  const two = 'a13ae6c2b1d04a1c9e55f0a1b2c3d4e5f60718293a4b5c6d7e8f901234567890';
  let site: WebSite;
  let plan: AppPlan;
  let settings: Record<string, unknown>;
  let instances: { name: string; properties: { state: string; physicalZone?: string } }[];

  beforeEach(() => {
    site = { name: 'shop', kind: 'app,linux', properties: { state: 'Running', enabled: true, availabilityState: 'Normal', defaultHostName: 'shop.azurewebsites.net', serverFarmId: PLAN, lastModifiedTimeUtc: '2026-12-28T09:00:00' } };
    plan = { name: 'plan', sku: { name: 'P1v3', tier: 'PremiumV3', capacity: 2 }, properties: { maximumNumberOfWorkers: 30, numberOfSites: 3 } };
    settings = { linuxFxVersion: 'NODE|24-lts' };
    instances = [{ name: one, properties: { state: 'READY', physicalZone: 'westeurope-az1' } }, { name: two, properties: { state: 'READY' } }];
    answer = (call, path) => {
      if (path.replace('/slots/staging', '') === ID) return { json: site };
      if (path.endsWith('/config/web')) return { json: { properties: settings } };
      if (path.endsWith('/instances')) return { json: { value: instances } };
      if (path === PLAN) return call.method === 'GET' ? { json: plan } : { status: 202, json: {} };
      if (path.endsWith('/restart')) return { status: 200 };
      return azureMonitor(call, (name) => (name === 'CpuTime' ? { [one]: [30, 60], [two]: 30 } : { [one]: 2 * GIB, [two]: 4 * GIB }));
    };
  });

  it('is shown with the instances of its plan and what each uses', async () => {
    const info = await platformInfo(config('azure_app_service', 'shop'), 'azure', {});
    expect(info).toMatchObject({ reachable: true, instances: 2, minInstances: 2, manualInstances: 2, maxInstances: 30, scalingMode: 'MANUAL', ready: true, image: 'NODE 24-lts', cpuLimit: '2', memoryLimit: '8Gi', url: 'https://shop.azurewebsites.net', note: null });
    expect(info.instanceList!.map((item) => [item.name, item.state, item.cores, item.cpuShare, item.memoryShare, item.node])).toEqual([
      ['7f3ae6c2b1d0', 'running', 1, 0.5, 0.25, 'P1v3 · westeurope-az1'],
      ['a13ae6c2b1d0', 'running', 0.5, 0.25, 0.5, 'P1v3'],
    ]);
    expect(info.shared).toEqual({ plan: 'plan', apps: 3 });
  });

  it('is read as a slot when it is named with one, and says when it is stopped', async () => {
    site.properties!.state = 'Stopped';
    instances = [];
    const info = await platformInfo(config('azure_app_service', 'shop/staging'), 'azure', {});
    expect(info).toMatchObject({ ready: false, note: { code: 'stopped', detail: 'Stopped' } });
    expect(cloud.calls.some((call) => call.url.pathname === `${ID}/slots/staging/config/web`)).toBe(true);
  });

  it('shows a function app that waits for work as scaled to zero, not as broken', async () => {
    site = { name: 'shop', kind: 'functionapp,linux', properties: { state: 'Running', serverFarmId: PLAN, functionAppConfig: { runtime: { name: 'python', version: '3.13' }, scaleAndConcurrency: { maximumInstanceCount: 100, instanceMemoryMB: 2048 } } } };
    plan = { name: 'plan', sku: { name: 'FC1', tier: 'FlexConsumption' }, properties: { numberOfSites: 1 } };
    settings = {};
    instances = [];
    expect((await platformInfo(config('azure_app_service', 'shop'), 'azure', {})).shared).toBeUndefined();
    expect(await platformInfo(config('azure_app_service', 'shop'), 'azure', {})).toMatchObject({ instances: 0, minInstances: 0, maxInstances: 100, manualInstances: null, scalingMode: 'AUTOMATIC', ready: null, image: 'python 3.13', memoryLimit: '2Gi', note: { code: 'zero' } });
    await expect(setPlanInstances('azure', place('shop'), 3)).rejects.toThrow('no number of instances to set');
  });

  it('changes the plan and tells that its other apps change with it', async () => {
    expect(await setPlanInstances('azure', place('shop'), 4)).toEqual({ field: 'sku.capacity', plan: 'plan', previous: 2, apps: 3 });
    expect(changes()[0]).toMatchObject({ method: 'PATCH', json: { sku: { name: 'P1v3', tier: 'PremiumV3', capacity: 4 } } });
    expect(await setPlanSize('azure', place('shop'), { cpu: '3', memory: '10Gi' })).toEqual({ field: 'sku.name', plan: 'plan', previous: { size: 'P1v3' }, now: { size: 'P2v3' } });
    expect(changes()[1]).toMatchObject({ method: 'PUT', json: { name: 'plan', sku: { name: 'P2v3', tier: 'PremiumV3', capacity: 2 } } });
    await expect(setPlanSize('azure', place('shop'), { cpu: '64', memory: '10Gi' })).rejects.toThrow('no size as big as that');
    await expect(setPlanInstances('azure', place('shop'), 0)).rejects.toThrow('at least one instance');
    expect(await setPlanInstances('azure', place('shop'), 2)).toMatchObject({ previous: 2, unchanged: true });
    expect(await setPlanSize('azure', place('shop'), { cpu: '1500m', memory: '4Gi' })).toMatchObject({ now: { size: 'P1v3' }, unchanged: true });
    expect(changes()).toHaveLength(2);
    await siteAction('azure', place('shop'), 'restart');
    expect(changes()[2].url.pathname).toBe(`${ID}/restart`);
  });
});

describe('a job of Container Apps', () => {
  const ID = `${GROUP}/providers/Microsoft.App/jobs/nightly`;
  const run = (name: string, status: string, startTime: string, endTime?: string) => ({ name, properties: { status, startTime, endTime } });

  beforeEach(() => {
    const template = { containers: [{ name: 'main', image: 'acme/report:3', args: ['--all'], env: [{ name: 'MODE', value: 'full' }, { name: 'KEY', secretRef: 'key' }], resources: { cpu: 1, memory: '2Gi' } }] };
    answer = (call, path) => {
      if (path === ID) return { json: { name: 'nightly', properties: { configuration: { triggerType: 'Schedule', scheduleTriggerConfig: { cronExpression: '0 3 * * *', parallelism: 2, replicaCompletionCount: 2 } }, template } } };
      if (path === `${ID}/executions`) return { json: { value: [run('nightly-1', 'Failed', '2026-12-29T03:00:00+00:00', '2026-12-29T03:04:00+00:00'), run('nightly-2', 'Running', '2026-12-30T03:00:00+00:00')] } };
      if (path === `${ID}/start`) return { json: { name: 'nightly-3' } };
      if (path.endsWith('/stop')) return { status: 202, json: {} };
      return undefined;
    };
  });

  it('is shown with its last finished run and what runs now', async () => {
    expect(await platformInfo(config('azure_container_job', 'nightly'), 'azure', {})).toMatchObject({ reachable: true, instances: 2, maxInstances: 2, manualInstances: 2, scalingMode: 'JOB', ready: false, revision: null, image: 'acme/report:3', cpuLimit: '1', memoryLimit: '2Gi', job: { lastFinished: 'nightly-1', lastState: 'failed', latest: 'nightly-2' } });
  });

  it('starts as it is, or with other arguments and one variable changed, and a trial starts nothing', async () => {
    const none = { args: null, env: [], taskCount: null, timeoutSeconds: null };
    expect(await startContainerJob('azure', place('nightly'), none, true)).toBeNull();
    expect(changes()).toHaveLength(0);
    expect(await startContainerJob('azure', place('nightly'), none, false)).toBe('nightly-3');
    expect(changes()[0].body).toBe('');
    await startContainerJob('azure', place('nightly'), { ...none, args: ['--day', '2026-12-29'], env: [{ name: 'MODE', value: 'quick' }] }, false);
    expect(changes()[1].json).toEqual({ containers: [{ name: 'main', image: 'acme/report:3', args: ['--day', '2026-12-29'], env: [{ name: 'KEY', secretRef: 'key' }, { name: 'MODE', value: 'quick' }], resources: { cpu: 1, memory: '2Gi' } }] });
    await expect(startContainerJob('azure', place('nightly'), { ...none, taskCount: 5 }, false)).rejects.toThrow('from its own settings');
    await stopContainerExecution('azure', place('nightly'), 'nightly-2');
    expect(changes()[2].url.pathname).toBe(`${ID}/executions/nightly-2/stop`);
  });
});
