import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EcsTaskDefinition } from '@/core/aws/ecs';
import type { LambdaConfiguration } from '@/core/aws/lambda';
import type { AppRevision, ContainerApp } from '@/core/azure/container-apps';
import type { DeployPlan } from '@/core/revisions/template';
import { CURRENT_TEMPLATE } from '@/core/revisions/template';
import { forgetAwsKeys } from '@/services/aws/auth';
import type { LambdaAlias } from '@/services/aws/lambda';
import { forgetAzureTokens } from '@/services/azure/auth';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudRevisionHost } from '@/services/revisions/clouds';
import { cloudRevisions, compareCloud, deployCloud, rollCloud, splitCloud } from '@/services/revisions/clouds';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const NOW = new Date('2026-12-30T10:00:00Z');
let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;
const plan = (over: Partial<DeployPlan> = {}): DeployPlan => ({ source: CURRENT_TEMPLATE, traffic: 'latest', ...over });
const changes = () => cloud.calls.filter((call) => !isAzureToken(call) && call.method !== 'GET' && !/^(?:Describe|List)/.test(call.action));

beforeEach(() => {
  forgetReads();
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isAzureToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call, decodeURIComponent(call.url.pathname))));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

describe('the revisions of an ECS service', () => {
  const host: CloudRevisionHost = { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' };
  const arn = (revision: number) => `arn:aws:ecs:eu-central-1:123456789012:task-definition/api:${revision}`;
  const definition = (revision: number, image: string, value: string): EcsTaskDefinition => ({
    taskDefinitionArn: arn(revision),
    family: 'api',
    revision,
    status: 'ACTIVE',
    cpu: '512',
    memory: '1024',
    requiresCompatibilities: ['FARGATE'],
    registeredAt: NOW.getTime() / 1000 - 1_000 * (10 - revision),
    containerDefinitions: [{ name: 'api', image, essential: true, environment: [{ name: 'MODE', value }], secrets: [{ name: 'KEY', valueFrom: 'arn:aws:ssm:eu-central-1:123456789012:parameter/key' }] }],
  });
  let definitions: Map<number, EcsTaskDefinition>;

  beforeEach(() => {
    definitions = new Map([[7, definition(7, 'acme/api:1.4', 'full')], [6, definition(6, 'acme/api:1.3', 'full')], [5, { ...definition(5, 'acme/api:1.2', 'quick'), status: 'INACTIVE' }]]);
    answer = ({ action, json }) => {
      if (action === 'DescribeServices') return { json: { services: [{ serviceName: 'api', status: 'ACTIVE', launchType: 'FARGATE', taskDefinition: arn(7), deployments: [{ status: 'PRIMARY', taskDefinition: arn(7), rolloutState: 'IN_PROGRESS', runningCount: 1, desiredCount: 3 }, { status: 'ACTIVE', taskDefinition: arn(5), rolloutState: 'COMPLETED', runningCount: 3, desiredCount: 0 }] }] } };
      if (action === 'ListTaskDefinitions') return { json: { taskDefinitionArns: [arn(7), arn(6)] } };
      if (action === 'DescribeTaskDefinition') return { json: { taskDefinition: definitions.get(Number(String(json.taskDefinition).split(':').pop())), tags: [] } };
      if (action === 'RegisterTaskDefinition') {
        definitions.set(8, { ...(json as EcsTaskDefinition), taskDefinitionArn: arn(8), revision: 8, status: 'ACTIVE' });
        return { json: { taskDefinition: definitions.get(8) } };
      }
      return action === 'UpdateService' ? { json: { service: { deployments: [{ id: 'ecs-svc/9', status: 'PRIMARY' }] } } } : undefined;
    };
  });

  it('are its task definitions, with the share of the tasks each still runs', async () => {
    const view = await cloudRevisions('aws', host);
    expect(view).toMatchObject({ error: null, kind: 'service', latestReady: 'api:7', resourceName: 'api' });
    expect(view.rows.map((row) => [row.name, row.sharePct, row.ready, row.current, row.image])).toEqual([['api:7', 25, null, true, 'acme/api:1.4'], ['api:6', 0, null, false, 'acme/api:1.3'], ['api:5', 75, true, false, 'acme/api:1.2']]);
  });

  it('get a new one with other settings, and a trial registers nothing', async () => {
    const wanted = plan({ image: 'acme/api:1.5', env: [{ name: 'MODE', value: 'quick' }, { name: 'KEY', remove: true }], cpu: '1', memory: '2Gi' });
    const trial = await deployCloud('aws', host, wanted, true, NOW);
    expect(trial).toMatchObject({ previousImage: 'acme/api:1.4', newRevision: null });
    expect(trial.changes.map((change) => change.after)).toEqual(expect.arrayContaining(['acme/api:1.5', 'value (changed)', '1', '2Gi']));
    expect(changes()).toHaveLength(0);
    expect(await deployCloud('aws', host, wanted, false, NOW)).toMatchObject({ newRevision: 'api:8' });
    const [registered, updated] = changes();
    expect(registered.json).toMatchObject({ family: 'api', cpu: '1024', memory: '2048', containerDefinitions: [{ name: 'api', image: 'acme/api:1.5', environment: [{ name: 'MODE', value: 'quick' }], secrets: [] }] });
    expect(registered.json).not.toHaveProperty('taskDefinitionArn');
    expect(updated.json).toMatchObject({ cluster: 'shop', service: 'api', taskDefinition: arn(8) });
  });

  it('can start from an earlier one, go back to one, and be compared', async () => {
    await deployCloud('aws', host, plan({ source: 'api:6' }), false, NOW);
    expect(changes()[0].json).toMatchObject({ containerDefinitions: [{ image: 'acme/api:1.3' }] });
    expect(await rollCloud('aws', host, 'undo', 'api:6', false)).toMatchObject({ taskDefinition: arn(6), previous: arn(7) });
    await expect(rollCloud('aws', host, 'undo', 'api:5', false)).rejects.toThrow('was deregistered');
    expect(await compareCloud('aws', host, 'api:6')).toEqual([expect.objectContaining({ before: 'acme/api:1.3', after: 'acme/api:1.4' })]);
    expect(await rollCloud('aws', host, 'restart', null, false)).toEqual({ deployment: 'ecs-svc/9' });
    await expect(splitCloud('aws', host, [{ revision: 'api:6', percent: 100 }], true)).rejects.toThrow('revisions.error.ecsSplit');
  });

  it('say why they cannot be read', async () => {
    answer = () => ({ status: 400, json: { __type: 'AccessDeniedException', message: 'not authorized to perform: ecs:DescribeServices' } });
    expect(await cloudRevisions('aws', host)).toMatchObject({ rows: [], error: expect.stringContaining('ecs:DescribeServices') });
  });
});

describe('the versions of a Lambda function', () => {
  const host = (name: string): CloudRevisionHost => ({ type: 'aws_lambda', region: 'eu-central-1', cluster: '', name });
  const version = (Version: string, over: LambdaConfiguration = {}): LambdaConfiguration => ({ FunctionName: 'orders', Version, PackageType: 'Image', State: 'Active', LastUpdateStatus: 'Successful', MemorySize: 512, Timeout: 30, LastModified: '2026-12-29T10:00:00.000+0000', Environment: { Variables: { MODE: 'full' } }, RevisionId: `rev-${Version}`, ...over });
  let alias: LambdaAlias;

  beforeEach(() => {
    alias = { Name: 'live', FunctionVersion: '12', RoutingConfig: { AdditionalVersionWeights: { '13': 0.1 } }, RevisionId: 'alias-1' };
    answer = (call, path) => {
      const base = '/2015-03-31/functions/orders';
      if (path === `${base}/versions`) return call.method === 'POST' ? { json: version('14') } : { json: { Versions: [version('$LATEST'), version('11'), version('12'), version('13', { LastUpdateStatus: 'Failed' })] } };
      if (path === `${base}/aliases`) return { json: { Aliases: [alias] } };
      if (path === `${base}/aliases/live`) return { json: { ...alias, ...call.json } };
      if (path === `${base}/code` || path === `${base}/configuration`) return { json: version('$LATEST') };
      if (path === base) return { json: { Configuration: version(call.url.searchParams.get('Qualifier') ?? '$LATEST'), Code: { ImageUri: `123456789012.dkr.ecr.eu-central-1.amazonaws.com/orders:${call.url.searchParams.get('Qualifier') === '11' ? 'old' : 'now'}` } } };
      return undefined;
    };
  });

  it('are shown with the share their alias gives them', async () => {
    const view = await cloudRevisions('aws', host('orders:live'));
    expect(view).toMatchObject({ error: null, kind: 'function', latestReady: '12', note: null, abilities: { split: true, deploy: true, undo: true } });
    expect(view.rows.map((row) => [row.name, row.sharePct, row.ready, row.current, row.tags])).toEqual([['$LATEST', 0, true, false, []], ['13', 10, false, false, ['live']], ['12', 90, true, true, ['live']], ['11', 0, true, false, []]]);
    expect(await cloudRevisions('aws', host('orders'))).toMatchObject({ note: 'revisions.note.lambdaAlias', abilities: { split: false, undo: false }, latestReady: '$LATEST' });
  });

  it('share the calls between two at most', async () => {
    expect(await splitCloud('aws', host('orders:live'), [{ revision: '13', percent: 25 }, { revision: '12', percent: 75 }, { revision: '11', percent: 0 }], false)).toMatchObject({ field: 'RoutingConfig', previous: { version: '12', others: [{ version: '13', share: 0.1 }] } });
    expect(changes()[0].json).toEqual({ FunctionVersion: '12', RoutingConfig: { AdditionalVersionWeights: { '13': 0.25 } }, RevisionId: 'alias-1' });
    await expect(splitCloud('aws', host('orders:live'), ['11', '12', '13'].map((revision) => ({ revision, percent: 33 })), false)).rejects.toThrow('revisions.error.twoVersions');
    await expect(splitCloud('aws', host('orders:live'), [{ revision: '$LATEST', percent: 50 }, { revision: '12', percent: 50 }], false)).rejects.toThrow('revisions.error.latestSplit');
    await expect(splitCloud('aws', host('orders'), [{ revision: '12', percent: 100 }], true)).rejects.toThrow('revisions.note.lambdaAlias');
  });

  it('go back through the alias, and are compared', async () => {
    expect(await rollCloud('aws', host('orders:live'), 'undo', '11', true)).toMatchObject({ alias: 'live', revision: '11' });
    expect(changes()).toHaveLength(0);
    await rollCloud('aws', host('orders:live'), 'undo', '11', false);
    expect(changes()[0].json).toMatchObject({ FunctionVersion: '11', RoutingConfig: { AdditionalVersionWeights: {} } });
    expect(await compareCloud('aws', host('orders:live'), '11')).toEqual([expect.objectContaining({ before: expect.stringContaining(':old'), after: expect.stringContaining(':now') })]);
    await expect(rollCloud('aws', host('orders:live'), 'restart', null, true)).rejects.toThrow('nothing to restart');
  });

  it('get a new one: settings, image, version and alias, one after another', async () => {
    const wanted = plan({ image: 'acme/orders:2', env: [{ name: 'MODE', value: 'quick' }] });
    expect(await deployCloud('aws', host('orders:live'), wanted, true, NOW)).toMatchObject({ newRevision: null, previousImage: expect.stringContaining('orders:now') });
    expect(changes().map((call) => [call.url.pathname.split('/').pop(), call.json.DryRun])).toEqual([['code', true]]);
    const before = changes().length;
    expect(await deployCloud('aws', host('orders:live'), wanted, false, NOW)).toMatchObject({ newRevision: '14' });
    expect(changes().slice(before).map((call) => `${call.method} ${call.url.pathname.split('/functions/orders/')[1]}`)).toEqual(['PUT configuration', 'PUT code', 'POST versions', 'PUT aliases/live']);
    expect(changes()[before].json).toMatchObject({ Environment: { Variables: { MODE: 'quick' } }, RevisionId: 'rev-$LATEST' });
  });
});

describe('the revisions of a container app', () => {
  const host: CloudRevisionHost = { type: 'azure_container_app', subscription: AZURE.subscription, group: 'shop', name: 'api' };
  const ID = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/Microsoft.App/containerApps/api`;
  const template = (image: string) => ({ containers: [{ name: 'api', image, env: [{ name: 'MODE', value: 'full' }], resources: { cpu: 0.5, memory: '1Gi' } }], scale: { minReplicas: 1, maxReplicas: 5 } });
  let app: ContainerApp;
  let revisions: AppRevision[];

  beforeEach(() => {
    app = { name: 'api', properties: { latestRevisionName: 'api--v7', latestReadyRevisionName: 'api--v7', configuration: { activeRevisionsMode: 'Multiple', ingress: { fqdn: 'api.example.com', traffic: [{ latestRevision: true, weight: 90 }, { revisionName: 'api--v6', weight: 10, label: 'old' }] } }, template: { ...template('acme/api:1.4'), revisionSuffix: 'v7' } } };
    revisions = [
      { name: 'api--v5', properties: { active: false, createdTime: '2026-12-20T10:00:00Z', template: template('acme/api:1.2') } },
      { name: 'api--v7', properties: { active: true, createdTime: '2026-12-28T10:00:00Z', replicas: 2, trafficWeight: 90, healthState: 'Healthy', template: template('acme/api:1.4') } },
      { name: 'api--v6', properties: { active: true, createdTime: '2026-12-25T10:00:00Z', replicas: 1, trafficWeight: 10, runningState: 'Degraded', template: template('acme/api:1.3') } },
    ];
    answer = (call, path) => {
      if (path === ID) return call.method === 'GET' ? { json: app } : { status: 202, json: {} };
      if (path === `${ID}/revisions`) return { json: { value: call.url.searchParams.has('$filter') ? revisions.filter((item) => item.properties!.active) : revisions } };
      return call.method === 'POST' ? { status: 200, json: {} } : undefined;
    };
  });

  it('are shown newest first, with their share and label', async () => {
    const view = await cloudRevisions('azure', host);
    expect(view).toMatchObject({ error: null, latestReady: 'api--v7', abilities: { split: true } });
    expect(view.rows.map((row) => [row.name, row.sharePct, row.ready, row.current, row.tags, row.image])).toEqual([['api--v7', 90, true, true, [], 'acme/api:1.4'], ['api--v6', 10, false, false, ['old'], 'acme/api:1.3'], ['api--v5', 0, null, false, [], 'acme/api:1.2']]);
  });

  it('share the requests, and a label stays where it was', async () => {
    const found = await splitCloud('azure', host, [{ revision: 'api--v7', percent: 100 }, { revision: 'api--v6', percent: 0 }], true);
    expect(found).toMatchObject({ field: 'ingress.traffic', previous: [{ latestRevision: true, weight: 90 }, { revisionName: 'api--v6', weight: 10, label: 'old' }] });
    expect(changes()).toHaveLength(0);
    await splitCloud('azure', host, [{ revision: 'api--v7', percent: 100 }], false);
    expect(changes()[0].json).toEqual({ properties: { configuration: { ingress: { traffic: [{ revisionName: 'api--v7', weight: 100 }, { revisionName: 'api--v6', weight: 0, label: 'old' }] } } } });
    app.properties!.configuration!.activeRevisionsMode = 'Single';
    await expect(splitCloud('azure', host, [{ revision: 'api--v7', percent: 100 }], true)).rejects.toThrow('revisions.note.singleRevision');
  });

  it('go back by the requests where several may run, and by a new copy where only one does', async () => {
    await rollCloud('azure', host, 'undo', 'api--v5', false);
    expect(changes().map((call) => `${call.method} ${call.url.pathname.replace(ID, '')}`)).toEqual(['POST /revisions/api--v5/activate', 'PATCH ']);
    expect(changes()[1].json).toEqual({ properties: { configuration: { ingress: { traffic: [{ revisionName: 'api--v5', weight: 100 }] } } } });
    app.properties!.configuration!.activeRevisionsMode = 'Single';
    await rollCloud('azure', host, 'undo', 'api--v6', false);
    expect(changes()[2].json).toMatchObject({ properties: { template: { revisionSuffix: expect.stringMatching(/^back-/), containers: [{ image: 'acme/api:1.3' }] } } });
    await expect(rollCloud('azure', host, 'undo', 'api--v1', true)).rejects.toThrow('is not in the history');
    expect(await rollCloud('azure', host, 'restart', null, false)).toEqual({ revisions: ['api--v7', 'api--v6'] });
  });

  it('get a new one that takes no requests until it is told to', async () => {
    const outcome = await deployCloud('azure', host, plan({ image: 'acme/api:1.5', traffic: 'none', revisionSuffix: 'v8', minInstances: 2, env: [{ name: 'MODE', value: 'quick' }] }), false, NOW);
    expect(outcome).toMatchObject({ newRevision: 'api--v8', previousImage: 'acme/api:1.4' });
    expect(changes()[0].json).toMatchObject({ properties: { template: { revisionSuffix: 'v8', containers: [{ image: 'acme/api:1.5', env: [{ name: 'MODE', value: 'quick' }] }], scale: { minReplicas: 2, maxReplicas: 5 } }, configuration: { ingress: { traffic: [{ revisionName: 'api--v7', weight: 90 }, { revisionName: 'api--v6', weight: 10, label: 'old' }] } } } });
    await deployCloud('azure', host, plan({ image: 'acme/api:1.5' }), false, NOW);
    expect(changes()[1].json).toMatchObject({ properties: { configuration: { ingress: { traffic: [{ latestRevision: true, weight: 100 }] } } } });
    expect(await compareCloud('azure', host, 'api--v6')).toEqual([expect.objectContaining({ before: 'acme/api:1.3', after: 'acme/api:1.4' })]);
  });
});

describe('the slots of an app of App Service', () => {
  const host: CloudRevisionHost = { type: 'azure_app_service', subscription: AZURE.subscription, group: 'shop', name: 'shop' };
  const ID = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/Microsoft.Web/sites/shop`;
  let image: string;

  beforeEach(() => {
    image = 'DOCKER|acme/shop:1.4';
    const site = (name: string, defaultHostName: string) => ({ name, properties: { state: 'Running', defaultHostName, lastModifiedTimeUtc: '2026-12-28T09:00:00' } });
    answer = (call, path) => {
      if (call.method !== 'GET') return { status: 202, json: {} };
      if (path === ID) return { json: site('shop', 'shop.azurewebsites.net') };
      if (path === `${ID}/slots`) return { json: { value: [site('shop/staging', 'shop-staging.azurewebsites.net')] } };
      if (path === `${ID}/slots/staging`) return { json: site('shop/staging', 'shop-staging.azurewebsites.net') };
      if (path === `${ID}/config/web`) return { json: { properties: { linuxFxVersion: image, experiments: { rampUpRules: [{ name: 'staging', actionHostName: 'shop-staging.azurewebsites.net', reroutePercentage: 10 }] } } } };
      return path === `${ID}/slots/staging/config/web` ? { json: { properties: { linuxFxVersion: 'DOCKER|acme/shop:1.5' } } } : undefined;
    };
  });

  it('are shown with the part of the requests that tries them', async () => {
    const view = await cloudRevisions('azure', host);
    expect(view).toMatchObject({ error: null, kind: 'slots', latestReady: 'production', abilities: { split: true, deploy: true, restart: true } });
    expect(view.rows.map((row) => [row.name, row.sharePct, row.current, row.image])).toEqual([['production', 90, true, 'acme/shop:1.4'], ['staging', 10, false, 'acme/shop:1.5']]);
  });

  it('take requests, are swapped, and get an image', async () => {
    await splitCloud('azure', host, [{ revision: 'production', percent: 70 }, { revision: 'staging', percent: 30 }], false);
    expect(changes()[0].json).toEqual({ properties: { experiments: { rampUpRules: [{ name: 'staging', actionHostName: 'shop-staging.azurewebsites.net', reroutePercentage: 30 }] } } });
    await expect(splitCloud('azure', host, [{ revision: 'qa', percent: 30 }], true)).rejects.toThrow('no deployment slot "qa"');
    expect(await rollCloud('azure', host, 'undo', 'staging', false)).toEqual({ slot: 'shop/staging', swappedWith: 'production' });
    expect(changes()[1]).toMatchObject({ method: 'POST', json: { targetSlot: 'staging', preserveVnet: true } });
    expect(await deployCloud('azure', host, plan({ image: 'acme/shop:1.6' }), false, NOW)).toMatchObject({ previousImage: 'acme/shop:1.4', changes: [{ after: 'DOCKER|acme/shop:1.6' }] });
    expect(changes()[2]).toMatchObject({ method: 'PATCH', json: { properties: { linuxFxVersion: 'DOCKER|acme/shop:1.6' } } });
    image = 'NODE|24-lts';
    await expect(deployCloud('azure', host, plan({ image: 'acme/shop:1.6' }), true, NOW)).rejects.toThrow('revisions.error.siteImage');
  });
});
