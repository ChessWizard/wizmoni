import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiConfig } from '@/core/resources/kinds';
import { apiConfigSchema } from '@/core/resources/kinds';
import { apiTraffic } from '@/services/apis/traffic';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, awsXml, azureCredential, azureMonitor, cloudWatch, credentialTable, fakeCloud, isAzureToken } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const NOW = Date.parse('2026-12-30T10:00:30Z');
let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  forgetReads();
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (isAzureToken(call) ? { json: { access_token: 'token', expires_in: 3600 } } : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

describe('requests of an ECS service', () => {
  const config: ApiConfig = apiConfigSchema.parse({ platform: 'aws_ecs', aws: { region: 'eu-central-1', cluster: 'shop', name: 'api' } });
  const group = 'arn:aws:elasticloadbalancing:eu-central-1:123456789012:targetgroup/shop-api/73e2d6bc24d8a067';
  const balancer = 'arn:aws:elasticloadbalancing:eu-central-1:123456789012:loadbalancer/app/shop/50dc6c495c0c9188';
  let groups: number;
  let type: string;
  let balanced: boolean;
  let values: Record<string, number | number[]>;

  beforeEach(() => {
    groups = 1;
    type = 'application';
    balanced = true;
    values = { HTTPCode_Target_2XX_Count: [100, 600], HTTPCode_Target_4XX_Count: 30, HTTPCode_Target_5XX_Count: 6, HTTPCode_ELB_5XX_Count: 12, TargetConnectionErrorCount: 3 };
    answer = (call) => {
      const { action } = call;
      if (action === 'DescribeServices') return { json: { services: [{ serviceName: 'api', status: 'ACTIVE', loadBalancers: balanced ? [{ targetGroupArn: group, containerName: 'api', containerPort: 8080 }] : [] }] } };
      if (action === 'DescribeTargetGroups') return awsXml(action, `<TargetGroups>${`<member><TargetGroupArn>${group}</TargetGroupArn><LoadBalancerArns><member>${balancer}</member></LoadBalancerArns></member>`.repeat(call.form.has('LoadBalancerArn') ? groups : 1)}</TargetGroups>`);
      if (action === 'DescribeLoadBalancers') return awsXml(action, `<LoadBalancers><member><DNSName>shop.eu-central-1.elb.amazonaws.com</DNSName><Type>${type}</Type></member></LoadBalancers>`);
      if (action === 'DescribeListeners') return awsXml(action, '<Listeners></Listeners>');
      return cloudWatch(call, (name, dims, stat) => {
        if (name === 'TargetResponseTime') return ({ p50: 0.05, p95: 0.25, p99: 0.9, Average: 0.08 } as Record<string, number>)[stat];
        if (name === 'HTTPCode_ELB_5XX_Count' && dims.TargetGroup) return 999;
        return dims.LoadBalancer === 'app/shop/50dc6c495c0c9188' ? values[name] : undefined;
      });
    };
  });

  it('are counted by the load balancer in front of it, with the errors it gave itself', async () => {
    const { traffic, error } = await apiTraffic('r1', config, 'aws');
    expect(error).toBeNull();
    expect(traffic).toMatchObject({ source: 'load_balancer', byClass: { '2xx': 10, '3xx': 0, '4xx': 0.5, '5xx': 0.3 }, latency: { p50: 50, p95: 250, p99: 900, mean: 80 } });
    expect(traffic!.requestRate).toBeCloseTo(10.8, 9);
  });

  it('count only its own failed connections when others share the balancer', async () => {
    groups = 3;
    expect((await apiTraffic('r1', config, 'aws')).traffic!.byClass['5xx']).toBeCloseTo(9 / 60, 9);
  });

  it('are not known without a balancer that speaks HTTP, and that is no error', async () => {
    type = 'network';
    expect(await apiTraffic('r1', config, 'aws')).toEqual({ traffic: null, error: null });
    forgetReads();
    balanced = false;
    expect(await apiTraffic('r1', config, 'aws')).toEqual({ traffic: null, error: null });
  });

  it('are asked for once in two minutes, for each read costs', async () => {
    await apiTraffic('r1', config, 'aws');
    vi.setSystemTime(NOW + 60_000);
    await apiTraffic('r1', config, 'aws');
    expect(cloud.of('GetMetricData')).toHaveLength(1);
    vi.setSystemTime(NOW + 130_000);
    await apiTraffic('r1', config, 'aws');
    expect(cloud.of('GetMetricData')).toHaveLength(2);
  });
});

describe('calls of a Lambda function', () => {
  it('count a failed and a throttled one as a server error', async () => {
    const config: ApiConfig = apiConfigSchema.parse({ platform: 'aws_lambda', aws: { region: 'eu-central-1', name: 'orders:live' } });
    answer = (call) => cloudWatch(call, (name, dims, stat) => (dims.Resource === 'orders:live' ? { Invocations: 120, Errors: 6, Throttles: 12, Duration: stat === 'p95' ? 800 : 200 }[name] : undefined));
    const { traffic } = await apiTraffic('r1', config, 'aws');
    expect(traffic).toMatchObject({ source: 'lambda', byClass: { '2xx': 1.9, '3xx': 0, '4xx': 0, '5xx': 0.3 }, latency: { p95: 800, mean: 200 } });
  });

  it('say why they cannot be read', async () => {
    const config: ApiConfig = apiConfigSchema.parse({ platform: 'aws_lambda', aws: { region: 'eu-central-1', name: 'orders' } });
    answer = () => ({ status: 400, json: { __type: 'AccessDeniedException', message: 'User is not authorized to perform: cloudwatch:GetMetricData' } });
    expect(await apiTraffic('r1', config, 'aws')).toEqual({ traffic: null, error: expect.stringContaining('cloudwatch:GetMetricData') });
  });
});

describe('requests of Azure', () => {
  const azure = { subscription: AZURE.subscription, group: 'shop', name: 'api' };

  it('are counted by Container Apps per class of answer, with only an average latency', async () => {
    const config: ApiConfig = apiConfigSchema.parse({ platform: 'azure_container_app', azure });
    answer = (call) => azureMonitor(call, (name) => (name === 'Requests' ? { '2xx': [60, 600], '5xx': [6, 0] } : [120, 0]));
    const { traffic } = await apiTraffic('r1', config, 'azure');
    expect(traffic).toMatchObject({ source: 'container_app', requestRate: 10, byClass: { '2xx': 10, '3xx': 0, '4xx': 0, '5xx': 0 }, latency: { p50: null, p95: null, p99: null, mean: 120 } });
  });

  it('are counted by App Service in seconds, for a slot in the slot', async () => {
    const config: ApiConfig = apiConfigSchema.parse({ platform: 'azure_app_service', azure: { ...azure, name: 'shop/staging' } });
    answer = (call) => (call.url.pathname.includes('/sites/shop/slots/staging/') ? azureMonitor(call, (name) => ({ Http2xx: 300, Http3xx: 60, Http4xx: 12, Http5xx: 6, HttpResponseTime: 0.35 })[name]) : undefined);
    const { traffic } = await apiTraffic('r1', config, 'azure');
    expect(traffic).toMatchObject({ source: 'app_service', byClass: { '2xx': 5, '3xx': 1, '4xx': 0.2, '5xx': 0.1 }, latency: { p95: null, mean: 350 } });
  });

  it('are zero, not unknown, in a minute in which nobody asked', async () => {
    const config: ApiConfig = apiConfigSchema.parse({ platform: 'azure_app_service', azure: { ...azure, name: 'shop' } });
    answer = (call) => azureMonitor(call, () => 0);
    expect((await apiTraffic('r1', config, 'azure')).traffic).toMatchObject({ requestRate: 0, latency: { mean: null } });
  });
});

it('asks nothing for a platform that counts no requests', async () => {
  const config: ApiConfig = apiConfigSchema.parse({ platform: 'docker', docker: { composeService: 'api' } });
  expect(await apiTraffic('r1', config, null)).toEqual({ traffic: null, error: null });
  expect(cloud.calls).toHaveLength(0);
});
