import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trailChange } from '@/core/cloud/activity';
import type { HostTarget } from '@/core/hosts/target';
import { maskEnv } from '@/core/hosts/mask';
import { convertible } from '@/core/resources/convert';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { hostActivity } from '@/services/cloud/activity';
import { describeCloud } from '@/services/cloud/describe';
import { completePlace } from '@/services/credentials/places';
import { changeExecution, executionLogs, executionsOf, executionTasks, runJob, setSchedulePaused } from '@/services/executions/read';
import type { Reachable } from '@/services/hosts/access';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud, googleCredential, isAzureToken, isGoogleToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const NOW = Date.parse('2026-12-30T10:00:00Z');
const GROUP = `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers`;
let answer: (call: CloudCall, path: string) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'), googleCredential('google'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isAzureToken(call) || isGoogleToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call, decodeURIComponent(call.url.pathname))));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

describe('a place completed by its connection', () => {
  const app = { platform: 'azure_container_app', azure: { subscription: '', group: 'shop', name: 'api' } };

  it('gets the region or the subscription the form left empty', async () => {
    expect(await completePlace('api', { platform: 'aws_ecs', aws: { region: '', cluster: 'shop', name: 'api' } }, 'aws', 'p1')).toMatchObject({ aws: { region: 'eu-central-1', cluster: 'shop' } });
    expect(await completePlace('api', { platform: 'aws_ecs', aws: { region: 'us-east-1', name: 'api' } }, 'aws', 'p1')).toMatchObject({ aws: { region: 'us-east-1' } });
    expect(await completePlace('api', app, 'azure', 'p1')).toMatchObject({ azure: { subscription: AZURE.subscription, group: 'shop' } });
  });

  it('is refused when nothing can reach it, and left alone when it runs elsewhere', async () => {
    await expect(completePlace('api', app, null, 'p1')).rejects.toThrow('resource.error.noConnection');
    await expect(completePlace('api', app, 'aws', 'p1')).rejects.toThrow('resource.error.noConnection');
    await expect(completePlace('api', app, 'azure', 'p2')).rejects.toThrow('resource.error.noConnection');
    rows.splice(0, rows.length, azureCredential('azure', { subscription: null }));
    await expect(completePlace('api', app, 'azure', 'p1')).rejects.toThrow('resource.error.azurePlace');
    const docker = { platform: 'docker', docker: { composeService: 'api' } };
    expect(await completePlace('worker', docker, null, 'p1')).toBe(docker);
  });
});

describe('a resource that turns out to be of another kind', () => {
  it('keeps the place it runs on in the cloud', () => {
    const api = { platform: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop', name: 'edge' }, health: { target: 'https://shop.example.com/health' } };
    expect(convertible('api', api, 'proxy')).toMatchObject({ host: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop', name: 'edge' }, sites: [{ url: 'https://shop.example.com/health' }] });
    expect(convertible('api', { ...api, platform: 'azure_container_app', azure: { subscription: AZURE.subscription, group: 'shop', name: 'id' } }, 'zitadel')).toMatchObject({ host: 'azure_container_app', url: 'https://shop.example.com', azure: { name: 'id' } });
    expect(convertible('worker', { platform: 'aws_ecs_task', aws: { region: 'eu-central-1', cluster: 'shop', name: 'nightly' } }, 'api')).toMatchObject({ platform: 'none' });
  });
});

describe('who changed the place of a resource', () => {
  const range = { from: NOW - 3_600_000, to: NOW };
  const record = (over: object) => JSON.stringify({ userIdentity: { type: 'AssumedRole', arn: 'arn:aws:sts::123456789012:assumed-role/deploy/wizard' }, sourceIPAddress: '198.51.100.7', ...over });

  it('is found in CloudTrail by name, and for ECS by the text of its events', async () => {
    const events = [
      { EventId: 'e1', EventName: 'UpdateService', EventSource: 'ecs.amazonaws.com', EventTime: NOW / 1000 - 60, ReadOnly: 'false', CloudTrailEvent: record({ requestParameters: { service: 'api' } }) },
      { EventId: 'e2', EventName: 'UpdateService', EventSource: 'ecs.amazonaws.com', EventTime: NOW / 1000 - 120, ReadOnly: 'false', CloudTrailEvent: record({ requestParameters: { service: 'web' } }) },
      { EventId: 'e3', EventName: 'DescribeServices', EventSource: 'ecs.amazonaws.com', EventTime: NOW / 1000 - 30, ReadOnly: 'true', CloudTrailEvent: record({ requestParameters: { services: ['api'] } }) },
    ];
    answer = ({ action, json }) => (action === 'LookupEvents' ? { json: json.NextToken ? { Events: events.slice(2) } : { Events: events.slice(0, 2), NextToken: 'more' } } : undefined);
    const found = await hostActivity('aws', { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' }, range);
    expect(found).toEqual([{ id: 'e1', at: NOW - 60_000, who: 'deploy/wizard', what: 'ecs:UpdateService', target: '', from: '198.51.100.7', ok: true, detail: '' }]);
    expect(cloud.of('LookupEvents')[0].json).toMatchObject({ LookupAttributes: [{ AttributeKey: 'EventSource', AttributeValue: 'ecs.amazonaws.com' }], StartTime: range.from / 1000, EndTime: range.to / 1000 });
    await hostActivity('aws', { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'orders:live' }, range);
    expect(cloud.of('LookupEvents').at(-1)!.json).toMatchObject({ LookupAttributes: [{ AttributeKey: 'ResourceName', AttributeValue: 'orders' }] });
  });

  it('names root and tells what was refused', () => {
    expect(trailChange({ EventId: 'e', EventName: 'DeleteBucket', EventSource: 's3.amazonaws.com', EventTime: 1, Resources: [{ ResourceName: 'arn:aws:s3:::acme' }], CloudTrailEvent: record({ userIdentity: { type: 'Root', arn: 'arn:aws:iam::123456789012:root' }, errorCode: 'AccessDenied', errorMessage: 'no' }) })).toMatchObject({ who: 'root', what: 's3:DeleteBucket', target: 'acme', ok: false, detail: 'AccessDenied: no' });
  });

  it('is found in the activity log of Azure, one line per operation', async () => {
    const line = (status: string, at: string) => ({ eventDataId: `${status}-1`, operationId: 'op-1', eventTimestamp: at, caller: 'wizard@example.com', operationName: { value: 'Microsoft.App/containerApps/write' }, resourceId: `${GROUP}/Microsoft.App/containerApps/api`, status: { value: status }, httpRequest: { clientIpAddress: '198.51.100.7' }, properties: { statusMessage: 'quota' } });
    answer = (_call, path) => (path.endsWith('/eventtypes/management/values') ? { json: { value: [line('Failed', '2026-12-30T09:59:00Z'), line('Started', '2026-12-30T09:58:00Z')] } } : undefined);
    const host: HostTarget = { type: 'azure_container_app', subscription: AZURE.subscription, group: 'shop', name: 'api' };
    expect(await hostActivity('azure', host, range)).toEqual([{ id: 'Failed-1', at: Date.parse('2026-12-30T09:59:00Z'), who: 'wizard@example.com', what: 'Microsoft.App/containerApps/write', target: 'api', from: '198.51.100.7', ok: false, detail: 'quota' }]);
    expect(cloud.calls.at(-1)!.url.searchParams.get('$filter')).toContain(`resourceUri eq '${GROUP}/Microsoft.App/containerApps/api'`);
  });

  it('is found in the audit logs of Google Cloud, and nowhere without a cloud', async () => {
    const line = (over: object) => ({ insertId: Math.random().toString(), timestamp: '2026-12-30T09:59:00Z', operation: { id: 'op-1' }, protoPayload: { methodName: 'google.cloud.run.v2.Services.UpdateService', resourceName: 'projects/acme-shop/locations/europe-west4/services/api', authenticationInfo: { principalEmail: 'wizard@example.com' }, ...over } });
    answer = ({ url }) => (url.hostname === 'logging.googleapis.com' ? { json: { entries: [line({ status: { code: 7, message: 'denied' } }), line({ requestMetadata: { callerIp: '198.51.100.7' } })] } } : undefined);
    expect(await hostActivity('google', { type: 'cloud_run_service', project: 'acme-shop', region: 'europe-west4', name: 'api' }, range)).toMatchObject([{ who: 'wizard@example.com', target: 'api', from: '198.51.100.7', ok: false, detail: 'denied' }]);
    await expect(hostActivity(null, { type: 'none' }, range)).rejects.toThrow('does not run on a cloud');
  });
});

describe('what a cloud says about a resource', () => {
  it('is shown without the values of its variables', async () => {
    const arn = 'arn:aws:ecs:eu-central-1:123456789012:task-definition/api:7';
    answer = ({ action }, path) => {
      if (action === 'DescribeServices') return { json: { services: [{ serviceName: 'api', status: 'ACTIVE', taskDefinition: arn, events: [{ message: 'steady' }] }] } };
      if (action === 'DescribeTaskDefinition') return { json: { taskDefinition: { taskDefinitionArn: arn, family: 'api', containerDefinitions: [{ name: 'api', image: 'acme/api:1', environment: [{ name: 'KEY', value: 'hush' }], secrets: [{ name: 'TOKEN', valueFrom: 'arn:aws:ssm:eu-central-1:1:parameter/token' }] }] } } };
      return path.endsWith('/functions/orders') ? { json: { Configuration: { FunctionName: 'orders', Environment: { Variables: { KEY: 'hush' } } }, Code: { Location: 'https://signed.example/hush' } } } : undefined;
    };
    const service = maskEnv(await describeCloud('aws', { type: 'aws_ecs', region: 'eu-central-1', cluster: 'shop', name: 'api' }));
    expect(service).toMatchObject({ service: { serviceName: 'api' }, taskDefinition: { containerDefinitions: [{ environment: [{ name: 'KEY', value: '•••' }], secrets: [{ valueFrom: 'arn:aws:ssm:eu-central-1:1:parameter/token' }] }] } });
    const shown = maskEnv(await describeCloud('aws', { type: 'aws_lambda', region: 'eu-central-1', cluster: '', name: 'orders' }));
    expect(shown).toMatchObject({ Configuration: { Environment: { Variables: { KEY: '•••' } } } });
    expect(JSON.stringify([service, shown])).not.toContain('hush');
    await expect(describeCloud(null, { type: 'docker' } as HostTarget)).rejects.toThrow('can describe');
  });
});

describe('runs of a job in the clouds', () => {
  const target = (host: HostTarget, credentialId: string): Reachable => ({ id: 'r1', name: 'nightly', kind: 'worker', config: {}, secret: {}, credentialId, host, docker: null, kube: null, platformSecret: {}, product: null, resource: {} as never });
  const job = target({ type: 'azure_container_job', subscription: AZURE.subscription, group: 'shop', name: 'nightly' }, 'azure');
  const task = target({ type: 'aws_ecs_task', region: 'eu-central-1', cluster: 'shop', name: 'report' }, 'aws');
  const JOB = `${GROUP}/Microsoft.App/jobs/nightly`;
  const ENVIRONMENT = `${GROUP}/Microsoft.App/managedEnvironments/shop`;

  it('are listed, read and stopped in Azure Container Apps', async () => {
    answer = (call, path) => {
      if (path === JOB) return { json: { name: 'nightly', properties: { environmentId: ENVIRONMENT, configuration: { triggerType: 'Schedule', replicaTimeout: 900, replicaRetryLimit: 1, scheduleTriggerConfig: { cronExpression: '0 3 * * *', parallelism: 2, replicaCompletionCount: 2 } }, template: { containers: [{ name: 'main', image: 'acme/nightly:2', env: [{ name: 'KEY', value: 'hush' }] }] } } } };
      if (path === `${JOB}/executions`) return { json: { value: [{ name: 'nightly-2', properties: { status: 'Running', startTime: '2026-12-30T09:30:00Z' } }, { name: 'nightly-1', properties: { status: 'Failed', startTime: '2026-12-29T03:00:00Z', endTime: '2026-12-29T03:05:00Z' } }] } };
      if (path === `${JOB}/start`) return { json: { name: 'nightly-3' } };
      if (path === `${JOB}/executions/nightly-2/stop`) return { status: 202, json: {} };
      if (path === ENVIRONMENT) return { json: { properties: { appLogsConfiguration: { logAnalyticsConfiguration: { customerId: 'c-1' } } } } };
      return call.url.hostname === 'api.loganalytics.azure.com' ? { json: { tables: [{ name: 'PrimaryResult', columns: ['at', 'text', 'source', 'stream', 'container', 'revision', 'level'].map((name) => ({ name })), rows: [['2026-12-29T03:04:00Z', 'boom', 'nightly-1-x', 'stderr', 'main', '', ''], ['2026-12-29T03:01:00Z', 'started', 'nightly-1-x', 'stdout', 'main', '', '']] }] } } : undefined;
    };
    const view = await executionsOf(job);
    expect(view).toMatchObject({ platform: 'azure_job', error: null, job: { image: 'acme/nightly:2', taskCount: 2, parallelism: 2, timeoutSeconds: 900, envNames: ['KEY'] }, schedules: [{ schedule: '0 3 * * *' }] });
    expect(view.rows.map((row) => [row.name, row.state])).toEqual([['nightly-2', 'running'], ['nightly-1', 'failed']]);
    expect(JSON.stringify(view)).not.toContain('hush');
    expect((await executionLogs(job, 'nightly-1', null)).map((line) => line.text)).toEqual(['started', 'boom']);
    expect(cloud.calls.at(-1)!.json.timespan).toBe('2026-12-29T02:59:00.000Z/2026-12-29T03:10:00.000Z');
    expect(await runJob(job, { args: [], env: [], taskCount: null, timeoutSeconds: null }, false, NOW)).toEqual({ execution: 'nightly-3', operation: null });
    await changeExecution(job, 'cancel', 'nightly-2', 'wizard', true);
    expect(cloud.calls.some((call) => call.url.pathname.endsWith('/stop'))).toBe(false);
    await changeExecution(job, 'cancel', 'nightly-2', 'wizard', false);
    expect(cloud.calls.at(-1)!.url.pathname).toMatch(/\/nightly-2\/stop$/);
    await expect(changeExecution(job, 'delete', 'nightly-1', 'wizard', false)).rejects.toThrow('lets nobody delete it');
    await expect(setSchedulePaused(job, 'nightly', true, true)).rejects.toThrow('has no pause');
  });

  it('are the tasks of a family in ECS, with their containers', async () => {
    const id = 'a'.repeat(32);
    const definition = 'arn:aws:ecs:eu-central-1:123456789012:task-definition/report:3';
    answer = ({ action, json, url: { hostname } }) => {
      if (action === 'DescribeTaskDefinition') return { json: { taskDefinition: { taskDefinitionArn: definition, family: 'report', containerDefinitions: [{ name: 'main', image: 'acme/report:2', essential: true, command: ['run'] }] } } };
      if (action === 'ListTasks') return { json: { taskArns: json.desiredStatus === 'STOPPED' ? [`arn:aws:ecs:eu-central-1:123456789012:task/shop/${id}`] : [] } };
      if (action === 'DescribeTasks') return { json: { tasks: [{ taskArn: `arn:aws:ecs:eu-central-1:123456789012:task/shop/${id}`, taskDefinitionArn: definition, group: 'family:report', lastStatus: 'STOPPED', startedBy: 'chronos-schedule/weekly', createdAt: NOW / 1000 - 600, startedAt: NOW / 1000 - 590, stoppedAt: NOW / 1000 - 300, containers: [{ name: 'main', exitCode: 2, lastStatus: 'STOPPED' }] }] } };
      if (action === 'DescribeClusters') return { json: { clusters: [{ clusterArn: 'arn:aws:ecs:eu-central-1:123456789012:cluster/shop' }] } };
      return hostname.startsWith('scheduler.') || action === 'ListRuleNamesByTarget' ? { status: 400, json: { __type: 'AccessDeniedException', message: 'not authorized to perform: events:ListRuleNamesByTarget' } } : undefined;
    };
    const view = await executionsOf(task);
    expect(view).toMatchObject({ platform: 'aws_ecs', error: null, job: { image: 'acme/report:2', args: ['run'] }, schedules: [], scheduleError: expect.stringContaining('AccessDenied') });
    expect(view.rows).toMatchObject([{ name: id, state: 'failed', trigger: 'schedule', message: 'main: exit 2' }]);
    expect(await executionTasks(task, id)).toMatchObject([{ name: 'main', state: 'failed', exitCode: 2 }]);
  });
});
