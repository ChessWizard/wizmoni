import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EcsTaskDefinition } from '@/core/aws/ecs';
import { AWS_TARGET_DEFAULT } from '@/core/resources/kinds';
import { forgetAwsKeys } from '@/services/aws/auth';
import { restartEcs, runEcsRevision, releaseEcs, setEcsCount, setEcsSize, withImage } from '@/services/aws/ecs';
import { ecsRun, ecsSchedules, runEcsTask, setEcsSchedulePaused, stopEcsTask } from '@/services/aws/ecs-tasks';
import { lambdaVersions, pointLambdaAlias, setLambdaMemory, waitForLambda } from '@/services/aws/lambda';
import { forgetReads } from '@/services/platforms/cached';
import type { PlatformTarget } from '@/services/platforms/workers';
import { platformInfo } from '@/services/platforms/workers';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { awsCredential, cloudWatch, credentialTable, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const ACCOUNT = 'arn:aws:ecs:eu-central-1:123456789012';
const GROUP = 'arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/shop-api/73e2d6bc24d8a067';
const BALANCER = 'arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/shop/50dc6c495c0c9188';
const NOW = Date.parse('2026-12-30T10:00:00Z');
const seconds = (ago: number) => NOW / 1000 - ago;
const target = { region: '', cluster: 'shop', name: 'api' };
const config = (over: Partial<PlatformTarget>): PlatformTarget => ({ platform: 'aws_ecs', cloudRun: { project: '', region: '', name: '' }, aws: { ...AWS_TARGET_DEFAULT, ...target }, kubernetes: {} as never, docker: {} as never, ...over });

const definition = (revision: number, over: Partial<EcsTaskDefinition> = {}): EcsTaskDefinition => ({
  taskDefinitionArn: `${ACCOUNT}:task-definition/api:${revision}`,
  family: 'api',
  revision,
  status: 'ACTIVE',
  cpu: '512',
  memory: '1024',
  networkMode: 'awsvpc',
  requiresCompatibilities: ['FARGATE'],
  registeredAt: seconds(9_000),
  containerDefinitions: [
    { name: 'log-router', image: 'fluent-bit:3', essential: true, memoryReservation: 64 },
    { name: 'api', image: 'acme/api:1.4', essential: true, memory: 1024, portMappings: [{ containerPort: 8080, protocol: 'tcp' }] },
  ],
  ...over,
} as EcsTaskDefinition);

interface Cloud {
  service: Record<string, unknown>;
  running: Record<string, unknown>[];
  stopped: Record<string, unknown>[];
  definitions: Map<string, EcsTaskDefinition>;
  limits: { MinCapacity: number; MaxCapacity: number } | null;
  insights: string[];
  extra: (call: CloudCall) => CloudAnswer | undefined;
}
let state: Cloud;
let cloud: ReturnType<typeof fakeCloud>;

const task = (id: string, over: Record<string, unknown> = {}) => ({
  taskArn: `${ACCOUNT}:task/shop/${id}`,
  taskDefinitionArn: `${ACCOUNT}:task-definition/api:7`,
  group: 'service:api',
  lastStatus: 'RUNNING',
  healthStatus: 'HEALTHY',
  launchType: 'FARGATE',
  availabilityZone: 'eu-central-1a',
  cpu: '512',
  memory: '1024',
  createdAt: seconds(3_700),
  startedAt: seconds(3_600),
  attachments: [{ type: 'ElasticNetworkInterface', details: [{ name: 'subnetId', value: 'subnet-1' }, { name: 'networkInterfaceId', value: 'eni-1' }, { name: 'privateIPv4Address', value: '10.0.1.7' }] }],
  containers: [{ name: 'log-router', image: 'fluent-bit:3', lastStatus: 'RUNNING' }, { name: 'api', image: 'acme/api:1.4', lastStatus: 'RUNNING' }],
  ...over,
});
const one = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
const two = '1a1b2c3d4e5f60718293a4b5c6d7e8f9';

function answer(call: CloudCall): CloudAnswer | undefined {
  const own = state.extra(call);
  if (own) return own;
  const { action, json } = call;
  if (action === 'DescribeServices') return { json: { services: (json.services as string[]).includes('api') ? [state.service] : [], failures: [] } };
  if (action === 'ListTasks') return { json: { taskArns: (json.desiredStatus === 'STOPPED' ? state.stopped : state.running).map((item) => item.taskArn) } };
  if (action === 'DescribeTasks') return { json: { tasks: [...state.running, ...state.stopped].filter((item) => (json.tasks as string[]).some((arn) => String(item.taskArn).endsWith(arn))) } };
  if (action === 'DescribeTaskDefinition') {
    const found = state.definitions.get(String(json.taskDefinition).split('/').pop()!);
    return found ? { json: { taskDefinition: found, tags: [{ key: 'team', value: 'shop' }] } } : { status: 400, json: { __type: 'ClientException', message: 'Unable to describe task definition.' } };
  }
  if (action === 'RegisterTaskDefinition') {
    const made = { ...(json as EcsTaskDefinition), taskDefinitionArn: `${ACCOUNT}:task-definition/api:8`, revision: 8, status: 'ACTIVE' } as EcsTaskDefinition;
    state.definitions.set('api:8', made);
    return { json: { taskDefinition: made } };
  }
  if (action === 'UpdateService') return { json: { service: { ...state.service, deployments: [{ id: 'ecs-svc/2', status: 'PRIMARY' }] } } };
  if (action === 'DescribeScalableTargets') return { json: { ScalableTargets: state.limits ? [state.limits] : [] } };
  if (action === 'RegisterScalableTarget') return { json: {} };
  if (action === 'ListMetrics') return { json: { Metrics: state.insights.map((TaskId) => ({ Dimensions: [{ Name: 'ClusterName', Value: 'shop' }, { Name: 'ServiceName', Value: 'api' }, { Name: 'TaskId', Value: TaskId }] })) } };
  if (action === 'DescribeTargetGroups') return { xml: `<DescribeTargetGroupsResponse><DescribeTargetGroupsResult><TargetGroups><member><TargetGroupArn>${GROUP}</TargetGroupArn><LoadBalancerArns><member>${BALANCER}</member></LoadBalancerArns></member></TargetGroups></DescribeTargetGroupsResult></DescribeTargetGroupsResponse>` };
  if (action === 'DescribeLoadBalancers') return { xml: `<DescribeLoadBalancersResponse><DescribeLoadBalancersResult><LoadBalancers><member><LoadBalancerArn>${BALANCER}</LoadBalancerArn><DNSName>shop-1.eu-central-1.elb.amazonaws.com</DNSName><Type>application</Type><Scheme>internet-facing</Scheme></member></LoadBalancers></DescribeLoadBalancersResult></DescribeLoadBalancersResponse>` };
  if (action === 'DescribeListeners') return { xml: '<DescribeListenersResponse><DescribeListenersResult><Listeners><member><Port>80</Port><Protocol>HTTP</Protocol></member><member><Port>443</Port><Protocol>HTTPS</Protocol></member></Listeners></DescribeListenersResult></DescribeListenersResponse>' };
  return cloudWatch(call, (name, dims) => {
    if (dims.TaskId) return dims.TaskId === one ? (name === 'TaskCpuUtilization' ? 80 : 90) : 20;
    return name === 'CPUUtilization' ? [30, 42] : name === 'MemoryUtilization' ? 55 : undefined;
  });
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, awsCredential('aws'));
  state = {
    service: {
      serviceName: 'api',
      serviceArn: `${ACCOUNT}:service/shop/api`,
      clusterArn: `${ACCOUNT}:cluster/shop`,
      status: 'ACTIVE',
      desiredCount: 2,
      runningCount: 2,
      pendingCount: 0,
      launchType: 'FARGATE',
      taskDefinition: `${ACCOUNT}:task-definition/api:7`,
      loadBalancers: [{ targetGroupArn: GROUP, containerName: 'api', containerPort: 8080 }],
      deployments: [{ id: 'ecs-svc/1', status: 'PRIMARY', rolloutState: 'COMPLETED' }],
      events: [{ id: 'e1', createdAt: seconds(60), message: '(service api) has reached a steady state.' }],
    },
    running: [task(one), task(two)],
    stopped: [],
    definitions: new Map([['api:7', definition(7)], ['api:6', definition(6)], ['api', definition(7)]]),
    limits: null,
    insights: [],
    extra: () => undefined,
  };
  cloud = fakeCloud(answer);
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
});

describe('a service of ECS', () => {
  it('shows its tasks, size, usage and address', async () => {
    const info = await platformInfo(config({}), 'aws', {});
    expect(info.error ?? null).toBeNull();
    expect(info).toMatchObject({ reachable: true, instances: 2, minInstances: 2, maxInstances: 2, scalingMode: 'MANUAL', cpuUtilization: 0.42, memoryUtilization: 0.55, revision: 'api:7', image: 'acme/api:1.4', url: 'https://shop-1.eu-central-1.elb.amazonaws.com', ready: true, note: null });
    expect(info.instanceList).toHaveLength(2);
    expect(info.instanceList![0]).toMatchObject({ id: one, name: one.slice(0, 12), state: 'running', cpuLimit: 0.5, memoryLimit: 1024 ** 3, image: 'acme/api:1.4', address: '10.0.1.7', node: 'FARGATE · eu-central-1a', startedAt: NOW - 3_600_000, cpuShare: null });
  });

  it('shows what each task uses where Container Insights measures them', async () => {
    state.insights = [one];
    const info = await platformInfo(config({}), 'aws', {});
    expect(info.instanceList!.map((item) => [item.cpuShare, item.memoryShare, item.cores])).toEqual([[0.8, 0.9, 0.4], [0.2, 0.2, 0.1]]);
    expect(info.cpuUtilization).toBe(0.42);
  });

  it('says why tasks are missing', async () => {
    Object.assign(state.service, { desiredCount: 3 });
    const broken = { lastStatus: 'STOPPED', stopCode: 'EssentialContainerExited', stoppedReason: 'Essential container in task exited', stoppedAt: seconds(120), containers: [{ name: 'api', exitCode: 137, reason: 'OutOfMemoryError: Container killed due to memory usage' }] };
    state.stopped = [task('9a1b2c3d4e5f60718293a4b5c6d7e8f9', broken), task('8a1b2c3d4e5f60718293a4b5c6d7e8f9', { ...broken, stoppedAt: seconds(90_000) }), task('7a1b2c3d4e5f60718293a4b5c6d7e8f9', { lastStatus: 'STOPPED', stopCode: 'ServiceSchedulerInitiated', stoppedAt: seconds(60) })];
    const info = await platformInfo(config({}), 'aws', {});
    expect(info).toMatchObject({ instances: 2, ready: false, note: { code: 'partly', detail: '2/3' } });
    expect(info.instanceList!.filter((item) => item.state === 'failed').map((item) => [item.id.slice(0, 2), item.oom, item.exitCode, item.detail])).toEqual([['9a', true, 137, 'OutOfMemoryError: Container killed due to memory usage — Essential container in task exited']]);
  });

  it('tells a missing service apart from one that was scaled to nothing', async () => {
    expect((await platformInfo(config({ aws: { ...target, name: 'gone' } }), 'aws', {})).error).toContain('There is no ECS service "gone" in the cluster "shop".');
    Object.assign(state.service, { desiredCount: 0, runningCount: 0 });
    state.running = [];
    forgetReads();
    expect(await platformInfo(config({}), 'aws', {})).toMatchObject({ instances: 0, ready: null, note: { code: 'zero' } });
  });
});

describe('changing a service of ECS', () => {
  it('sets the number of tasks and moves the limits of automatic scaling along', async () => {
    expect(await setEcsCount('aws', target, 5)).toEqual({ field: 'desiredCount', previous: 2 });
    expect(cloud.of('UpdateService').at(-1)!.json).toMatchObject({ cluster: 'shop', service: 'api', desiredCount: 5 });
    expect(cloud.of('RegisterScalableTarget')).toHaveLength(0);
    state.limits = { MinCapacity: 2, MaxCapacity: 10 };
    expect(await setEcsCount('aws', target, 1)).toMatchObject({ scaling: { previous: { min: 2, max: 10 }, now: { min: 1, max: 10 } } });
    expect(cloud.of('RegisterScalableTarget').at(-1)!.json).toMatchObject({ ResourceId: 'service/shop/api', ScalableDimension: 'ecs:service:DesiredCount', MinCapacity: 1, MaxCapacity: 10 });
  });

  it('does nothing when the service already keeps that many', async () => {
    expect(await setEcsCount('aws', target, 2)).toEqual({ field: 'desiredCount', previous: 2, unchanged: true });
    expect(cloud.of('UpdateService')).toHaveLength(0);
    state.limits = { MinCapacity: 3, MaxCapacity: 10 };
    expect((await setEcsCount('aws', target, 2)).unchanged).toBeUndefined();
    expect(cloud.of('RegisterScalableTarget').at(-1)!.json).toMatchObject({ MinCapacity: 2, MaxCapacity: 10 });
  });

  it('registers no new revision when Fargate would give the size the task already has', async () => {
    expect(await setEcsSize('aws', target, { cpu: '500m', memory: '700Mi' })).toEqual({ field: 'taskDefinition', previous: { cpu: '512', memory: '1024' }, now: { cpu: '512', memory: '1024' }, revision: 'api:7', unchanged: true });
    expect(cloud.of('RegisterTaskDefinition')).toHaveLength(0);
    expect(cloud.of('UpdateService')).toHaveLength(0);
  });

  it('gives it another size through a new revision that Fargate offers', async () => {
    const done = await setEcsSize('aws', target, { cpu: '1', memory: '1536Mi' });
    expect(done).toEqual({ field: 'taskDefinition', previous: { cpu: '512', memory: '1024' }, now: { cpu: '1024', memory: '2048' }, revision: 'api:8' });
    const registered = cloud.of('RegisterTaskDefinition')[0].json as EcsTaskDefinition & { tags: unknown };
    expect(registered).toMatchObject({ family: 'api', cpu: '1024', memory: '2048', tags: [{ key: 'team', value: 'shop' }] });
    expect(['taskDefinitionArn', 'revision', 'status', 'registeredAt'].filter((field) => field in registered)).toEqual([]);
    expect(registered.containerDefinitions!.map((item) => [item.name, item.memory ?? item.memoryReservation])).toEqual([['log-router', 64], ['api', 2048]]);
    expect(cloud.of('UpdateService').at(-1)!.json).toMatchObject({ service: 'api', taskDefinition: `${ACCOUNT}:task-definition/api:8` });
  });

  it('rolls out an image, goes back to a revision and restarts', async () => {
    const release = await releaseEcs('aws', target, (old) => withImage(old, 'api', 'acme/api:1.5'));
    expect(release).toEqual({ taskDefinition: `${ACCOUNT}:task-definition/api:8`, previous: `${ACCOUNT}:task-definition/api:7` });
    expect((cloud.of('RegisterTaskDefinition')[0].json as EcsTaskDefinition).containerDefinitions!.map((item) => item.image)).toEqual(['fluent-bit:3', 'acme/api:1.5']);
    expect(await runEcsRevision('aws', target, 'api:6')).toMatchObject({ taskDefinition: `${ACCOUNT}:task-definition/api:6` });
    state.definitions.set('api:5', definition(5, { status: 'INACTIVE' }));
    await expect(runEcsRevision('aws', target, 'api:5')).rejects.toThrow('was deregistered');
    expect(await restartEcs('aws', target)).toEqual({ deployment: 'ecs-svc/2' });
    expect(cloud.of('UpdateService').at(-1)!.json).toMatchObject({ forceNewDeployment: true });
  });
});

describe('a job of ECS', () => {
  const job = { region: '', cluster: 'shop', name: 'report' };
  const report = definition(3, { family: 'report', taskDefinitionArn: `${ACCOUNT}:task-definition/report:3`, containerDefinitions: [{ name: 'report', image: 'acme/report:2', essential: true }] as never });
  const CLUSTER = `${ACCOUNT}:cluster/shop`;
  const network = { awsvpcConfiguration: { Subnets: ['subnet-1'], SecurityGroups: ['sg-1'], AssignPublicIp: 'DISABLED' } };
  const run = (id: string, over: Record<string, unknown>) => task(id, { taskDefinitionArn: `${ACCOUNT}:task-definition/report:3`, group: 'family:report', containers: [{ name: 'report', exitCode: 0 }], ...over });

  beforeEach(() => {
    state.definitions.set('report', report);
    state.running = [];
    state.stopped = [run(one, { lastStatus: 'STOPPED', stopCode: 'EssentialContainerExited', createdAt: seconds(600), stoppedAt: seconds(500), containers: [{ name: 'report', exitCode: 2 }] }), run(two, { lastStatus: 'STOPPED', stopCode: 'EssentialContainerExited', createdAt: seconds(4_000), stoppedAt: seconds(3_900) }), task('6a1b2c3d4e5f60718293a4b5c6d7e8f9', { taskDefinitionArn: `${ACCOUNT}:task-definition/report:3`, group: 'service:report' })];
    state.extra = ({ action, url, method, json }) => {
      if (action === 'DescribeClusters') return { json: { clusters: [{ clusterArn: CLUSTER }] } };
      if (action === 'ListRuleNamesByTarget') return { json: { RuleNames: ['nightly', 'other'] } };
      if (action === 'ListTargetsByRule') return { json: { Targets: [{ Arn: CLUSTER, EcsParameters: { TaskDefinitionArn: `${ACCOUNT}:task-definition/${json.Rule === 'nightly' ? 'report' : 'cleanup'}`, LaunchType: 'FARGATE', NetworkConfiguration: network } }] } };
      if (action === 'DescribeRule') return { json: { Name: 'nightly', ScheduleExpression: 'cron(0 3 * * ? *)', State: 'ENABLED' } };
      if (action === 'DisableRule' || action === 'EnableRule') return { json: {} };
      if (action === 'RunTask') return { json: { tasks: [{ taskArn: `${ACCOUNT}:task/shop/${two}` }], failures: [] } };
      if (action === 'StopTask') return { json: { task: {} } };
      if (url.hostname.startsWith('scheduler.')) {
        if (url.pathname === '/schedules') return { json: { Schedules: [{ Name: 'weekly', GroupName: 'reports', Target: { Arn: CLUSTER } }, { Name: 'mail', GroupName: 'default', Target: { Arn: 'arn:aws:lambda:eu-central-1:123456789012:function:mail' } }] } };
        if (method === 'PUT') return { json: { ScheduleArn: 'arn' } };
        return { json: { Name: 'weekly', GroupName: 'reports', Arn: 'arn', CreationDate: 1, LastModificationDate: 2, ScheduleExpression: 'cron(0 6 ? * MON *)', ScheduleExpressionTimezone: 'Europe/Istanbul', State: 'DISABLED', FlexibleTimeWindow: { Mode: 'OFF' }, Target: { Arn: CLUSTER, RoleArn: 'arn:aws:iam::123456789012:role/run', EcsParameters: { TaskDefinitionArn: `${ACCOUNT}:task-definition/report:2`, NetworkConfiguration: network } } } };
      }
      return undefined;
    };
  });

  it('tells how the last run ended and leaves tasks of a service out', async () => {
    const info = await platformInfo(config({ platform: 'aws_ecs_task', aws: job }), 'aws', {});
    expect(info.error ?? null).toBeNull();
    expect(info).toMatchObject({ scalingMode: 'JOB', ready: false, revision: 'report:3', image: 'acme/report:2', job: { lastFinished: one, lastState: 'failed', latest: one } });
  });

  it('knows both kinds of schedules and pauses each the way it wants', async () => {
    const found = await ecsSchedules('aws', job);
    expect(found.map((item) => [item.id, item.schedule, item.timeZone, item.paused])).toEqual([['rule:nightly', 'cron(0 3 * * ? *)', 'UTC', false], ['schedule:reports/weekly', 'cron(0 6 ? * MON *)', 'Europe/Istanbul', true]]);
    expect(await setEcsSchedulePaused('aws', job, 'rule:nightly', true, true)).toEqual({ previous: false });
    expect(cloud.of('DisableRule')).toHaveLength(0);
    await setEcsSchedulePaused('aws', job, 'rule:nightly', true, false);
    expect(cloud.of('DisableRule')[0].json).toEqual({ Name: 'nightly' });
    await setEcsSchedulePaused('aws', job, 'schedule:reports/weekly', false, false);
    const put = cloud.calls.find((call) => call.method === 'PUT' && call.url.hostname.startsWith('scheduler.'))!;
    expect(put.url.pathname).toBe('/schedules/weekly');
    expect(put.json).toMatchObject({ State: 'ENABLED', GroupName: 'reports', ScheduleExpression: 'cron(0 6 ? * MON *)', FlexibleTimeWindow: { Mode: 'OFF' } });
    expect(['Arn', 'CreationDate', 'LastModificationDate', 'Name'].filter((field) => field in put.json)).toEqual([]);
    await expect(setEcsSchedulePaused('aws', job, 'rule:other', true, false)).rejects.toThrow('does not start this task');
  });

  it('starts one the way its schedule does and stops only what still runs', async () => {
    const overrides = { args: ['--month', '12'], env: [{ name: 'DRY', value: '1' }], taskCount: null, timeoutSeconds: null };
    expect(await runEcsTask('aws', job, overrides, 'wizard@example.com', true)).toBeNull();
    expect(cloud.of('RunTask')).toHaveLength(0);
    expect(await runEcsTask('aws', job, overrides, 'wizard@example.com', false)).toBe(two);
    expect(cloud.of('RunTask')[0].json).toMatchObject({ cluster: 'shop', taskDefinition: `${ACCOUNT}:task-definition/report:3`, count: 1, startedBy: 'wizard-example-com', launchType: 'FARGATE', networkConfiguration: { awsvpcConfiguration: { subnets: ['subnet-1'], securityGroups: ['sg-1'], assignPublicIp: 'DISABLED' } }, overrides: { containerOverrides: [{ name: 'report', command: ['--month', '12'], environment: [{ name: 'DRY', value: '1' }] }] } });
    await expect(stopEcsTask('aws', job, one, 'wizard', false)).rejects.toThrow('has not finished');
    state.running = [run('5a1b2c3d4e5f60718293a4b5c6d7e8f9', {})];
    await stopEcsTask('aws', job, '5a1b2c3d4e5f60718293a4b5c6d7e8f9', 'wizard', false);
    expect(cloud.of('StopTask')[0].json).toMatchObject({ cluster: 'shop', reason: 'Stopped by wizard' });
    await expect(ecsRun('aws', { ...job, name: 'cleanup' }, one)).rejects.toThrow('no longer knows');
  });
});

describe('a function of Lambda', () => {
  const orders = { region: '', cluster: '', name: 'orders:live' };
  let settings: Record<string, unknown>;

  beforeEach(() => {
    settings = { FunctionName: 'orders', FunctionArn: 'arn:aws:lambda:eu-central-1:123456789012:function:orders:live', Runtime: 'nodejs24.x', MemorySize: 1769, Version: '12', State: 'Active', LastUpdateStatus: 'Successful', RevisionId: 'r1' };
    state.extra = (call) => {
      const { url, method } = call;
      if (!url.hostname.startsWith('lambda.')) return cloudWatch(call, (name, dims) => (name === 'ConcurrentExecutions' && dims.Resource === 'orders:live' ? 3 : undefined));
      if (url.pathname.endsWith('/provisioned-concurrency')) return { json: { ProvisionedConcurrencyConfigs: [{ FunctionArn: 'arn:aws:lambda:eu-central-1:123456789012:function:orders:live', RequestedProvisionedConcurrentExecutions: 2 }, { FunctionArn: 'arn:aws:lambda:eu-central-1:123456789012:function:orders:beta', RequestedProvisionedConcurrentExecutions: 5 }] } };
      if (url.pathname.endsWith('/urls')) return { json: { FunctionUrlConfigs: [{ FunctionArn: 'arn:aws:lambda:eu-central-1:123456789012:function:orders', FunctionUrl: 'https://one.lambda-url.eu-central-1.on.aws/' }, { FunctionArn: 'arn:aws:lambda:eu-central-1:123456789012:function:orders:live', FunctionUrl: 'https://two.lambda-url.eu-central-1.on.aws/' }] } };
      if (url.pathname.endsWith('/versions')) return { json: url.searchParams.get('Marker') ? { Versions: [{ Version: '12' }] } : { Versions: [{ Version: '$LATEST' }, { Version: '11' }], NextMarker: 'more' } };
      if (url.pathname.endsWith('/aliases/live') && method === 'PUT') return { json: { Name: 'live', FunctionVersion: '11' } };
      if (url.pathname.endsWith('/configuration')) return { json: settings };
      if (url.pathname.endsWith('/functions/orders')) return { json: { Configuration: settings, Code: {}, Concurrency: { ReservedConcurrentExecutions: 50 } } };
      return undefined;
    };
  });

  it('shows its runs at once, its size and its own address', async () => {
    const info = await platformInfo(config({ platform: 'aws_lambda', aws: orders }), 'aws', {});
    expect(info.error ?? null).toBeNull();
    expect(info).toMatchObject({ instances: 3, minInstances: 2, maxInstances: 50, revision: '12', image: 'nodejs24.x', memoryLimit: '1769Mi', url: 'https://two.lambda-url.eu-central-1.on.aws/', ready: true, note: null });
    expect(Number(info.cpuLimit)).toBe(1);
    expect(cloud.calls.find((call) => call.url.pathname.endsWith('/functions/orders'))!.url.searchParams.get('Qualifier')).toBe('live');
    Object.assign(settings, { State: 'Failed', StateReason: 'The image could not be pulled.' });
    expect(await platformInfo(config({ platform: 'aws_lambda', aws: orders }), 'aws', {})).toMatchObject({ ready: false, note: { code: 'stopped', detail: 'The image could not be pulled.' } });
  });

  it('takes a memory size within the limits only', async () => {
    expect(await setLambdaMemory('aws', orders, { memory: '2Gi' })).toEqual({ field: 'MemorySize', previous: { memory: '1769' }, now: { memory: '2048' } });
    expect(cloud.calls.find((call) => call.method === 'PUT')!.json).toEqual({ MemorySize: 2048, RevisionId: 'r1' });
    await expect(setLambdaMemory('aws', orders, { memory: '64Mi' })).rejects.toThrow('between 128 and 10240 MB');
    expect(await setLambdaMemory('aws', orders, { memory: '1769Mi' })).toMatchObject({ now: { memory: '1769' }, unchanged: true });
  });

  it('lists the newest version first, moves an alias and waits for a change', async () => {
    const place = { credentialId: 'aws', region: '' };
    expect((await lambdaVersions(place, 'orders')).map((item) => item.Version)).toEqual(['12', '11', '$LATEST']);
    await pointLambdaAlias(place, 'orders', { Name: 'live', RevisionId: 'a1' }, '11', { version: '12', share: 0.1 });
    expect(cloud.calls.at(-1)!.json).toEqual({ FunctionVersion: '11', RoutingConfig: { AdditionalVersionWeights: { 12: 0.1 } }, RevisionId: 'a1' });
    Object.assign(settings, { LastUpdateStatus: 'Failed', LastUpdateStatusReason: 'No such image.' });
    await expect(waitForLambda(place, 'orders')).rejects.toThrow('No such image.');
  });
});
