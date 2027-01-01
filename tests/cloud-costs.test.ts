import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { XmlElement } from '@/core/aws/xml';
import { parseXml, xmlList } from '@/core/aws/xml';
import type { BillingLine } from '@/core/costs/billing';
import type { ExplorerAsk } from '@/core/costs/clouds';
import { COST_SOURCE_SCHEMAS, explorerLines, explorerQuery, managementLines, managementQuery, usageRegion, withDetail } from '@/core/costs/clouds';
import { awsIdle, azureIdle, stoppedSince } from '@/core/costs/idle-clouds';
import { owns } from '@/core/costs/match';
import { billedFor } from '@/core/costs/savings';
import type { HostTarget } from '@/core/hosts/target';
import { forgetAwsKeys } from '@/services/aws/auth';
import { forgetAzureTokens } from '@/services/azure/auth';
import { explorerCosts, managementCosts } from '@/services/costs/clouds';
import { testCloudCosts } from '@/services/costs/sync';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

process.env.AUTH_SECRET ??= 'test-secret-test-secret';

const rows: FakeCredential[] = [];
const stored = vi.hoisted(() => ({ lines: [] as Record<string, unknown>[], asked: [] as unknown[] }));
vi.mock('@/services/db/client', () => ({
  prisma: new Proxy(
    {},
    {
      get: (_target, name) =>
        name === 'costLine'
          ? {
              findMany: async (query: unknown) => {
                stored.asked.push(query);
                return stored.lines;
              },
            }
          : (credentialTable(rows) as Record<string, unknown>)[name as string],
    },
  ),
}));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

const ACCOUNT = '123456789012';
const identity: CloudAnswer = { xml: `<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::${ACCOUNT}:user/reader</Arn><UserId>U</UserId><Account>${ACCOUNT}</Account></GetCallerIdentityResult></GetCallerIdentityResponse>` };

beforeEach(() => {
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'));
  stored.lines = [];
  stored.asked = [];
  answer = () => undefined;
  cloud = fakeCloud((call) => (call.url.pathname.endsWith('/oauth2/v2.0/token') ? { json: { access_token: 'token', expires_in: 3600 } } : call.action === 'GetCallerIdentity' ? identity : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
  forgetReads();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
});

const line = (over: Partial<BillingLine> = {}): BillingLine => ({ day: '2026-12-20', account: ACCOUNT, service: 'Amazon EC2', sku: 'EUC1-BoxUsage:t3.micro', resourceName: '', globalName: 'service/Amazon EC2', region: 'eu-central-1', currency: 'USD', cost: 10, credits: 0, usage: null, unit: null, ...over });
const group = (service: string, key: string, cost: string, usage = '0', unit = 'N/A') => ({ Keys: [service, key], Metrics: { UnblendedCost: { Amount: cost, Unit: 'USD' }, UsageQuantity: { Amount: usage, Unit: unit } } });
const page = (day: string, ...Groups: ReturnType<typeof group>[]) => ({ ResultsByTime: [{ TimePeriod: { Start: day, End: day }, Groups }] });
const ask = (over: Partial<ExplorerAsk> = {}): ExplorerAsk => ({ from: '2026-12-01', toExclusive: '2026-12-21', account: '', by: 'usage', tag: '', amortized: false, ...over });

describe('the settings of a bill', () => {
  it('accepts what each cloud calls an account and refuses the rest', () => {
    const base = { name: 'Bill', credentialId: 'c1' };
    expect(COST_SOURCE_SCHEMAS['aws-cost-explorer'].parse(base)).toMatchObject({ accounts: [], detail: 'service', amortized: false, backfillDays: 90, enabled: true });
    expect(COST_SOURCE_SCHEMAS['aws-cost-explorer'].safeParse({ ...base, accounts: ['1234'] }).error?.issues[0].message).toBe('costs.error.account');
    expect(COST_SOURCE_SCHEMAS['aws-cost-explorer'].safeParse({ ...base, detail: 'tag' }).error?.issues[0]).toMatchObject({ message: 'costs.error.tag', path: ['tag'] });
    expect(COST_SOURCE_SCHEMAS['aws-cost-explorer'].safeParse({ ...base, detail: 'tag', tag: 'team' }).success).toBe(true);
    expect(COST_SOURCE_SCHEMAS['azure-cost-management'].parse({ ...base, subscriptions: [AZURE.subscription] }).subscriptions).toEqual([AZURE.subscription]);
    expect(COST_SOURCE_SCHEMAS['azure-cost-management'].safeParse({ ...base, subscriptions: ['production'] }).error?.issues[0].message).toBe('costs.error.subscription');
  });
});

describe('Cost Explorer', () => {
  it('reads the region of a usage type and leaves out what has none', () => {
    expect(['EUC1-BoxUsage:t3.micro', 'EU-DataTransfer-Out-Bytes', 'USE1-Lambda-GB-Second', 'APS3-Requests', 'BoxUsage:t3.micro', 'Global-Requests', 'EUW3-USE1-AWS-Out-Bytes'].map(usageRegion)).toEqual(['eu-central-1', 'eu-west-1', 'us-east-1', 'ap-south-1', '', '', 'eu-west-3']);
  });

  it('asks for costs without credits, for credits alone, for one account and by a tag', () => {
    const credits = { Dimensions: { Key: 'RECORD_TYPE', Values: ['Credit', 'Refund'] } };
    expect(explorerQuery(ask())).toEqual({ TimePeriod: { Start: '2026-12-01', End: '2026-12-21' }, Granularity: 'DAILY', Metrics: ['UnblendedCost', 'UsageQuantity'], GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }, { Type: 'DIMENSION', Key: 'USAGE_TYPE' }], Filter: { Not: credits } });
    expect(explorerQuery(ask({ account: ACCOUNT, credits: true, amortized: true, by: 'tag', tag: 'team' }))).toMatchObject({ Metrics: ['AmortizedCost', 'UsageQuantity'], GroupBy: [{ Key: 'SERVICE' }, { Type: 'TAG', Key: 'team' }], Filter: { And: [{ Dimensions: { Key: 'LINKED_ACCOUNT', Values: [ACCOUNT] } }, credits] } });
  });

  it('turns every kind of split into lines', () => {
    const usage = explorerLines([page('2026-12-19', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '1.5', '24', 'Hrs'), group('Amazon EC2', 'EUC1-Requests', '0'), group('Tax', 'NoUsageType', '0.3'))], ask(), ACCOUNT);
    expect(usage).toEqual([line({ day: '2026-12-19', cost: 1.5, usage: 24, unit: 'Hrs' }), line({ day: '2026-12-19', service: 'Tax', sku: 'NoUsageType', globalName: 'service/Tax', region: '', cost: 0.3 })]);
    const credits = explorerLines([page('2026-12-19', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '-0.5'))], ask({ credits: true }), ACCOUNT);
    expect(credits[0]).toMatchObject({ cost: 0, credits: -0.5 });
    const queue = `arn:aws:rds:eu-central-1:${ACCOUNT}:db:shop`;
    const detail = explorerLines([page('2026-12-19', group('Amazon RDS', queue, '2'), group('Amazon RDS', 'NoResourceId', '9'), group('Amazon EC2', 'i-0123456789abcdef0', '3'))], ask({ by: 'resource' }), ACCOUNT);
    expect(detail.map(({ resourceName, globalName, region, cost }) => [resourceName, globalName, region, cost])).toEqual([['shop', queue, 'eu-central-1', 2], ['i-0123456789abcdef0', 'i-0123456789abcdef0', '', 3]]);
    const tagged = explorerLines([page('2026-12-19', group('Amazon ECS', 'team$checkout', '4'), group('Amazon ECS', 'team$', '1'))], ask({ by: 'tag', tag: 'team' }), ACCOUNT);
    expect(tagged.map(({ resourceName, globalName, cost }) => [resourceName, globalName, cost])).toEqual([['checkout', 'tag/team/checkout', 4]]);
  });

  it('puts the finer lines in the place of the coarse ones and keeps the sum of the bill', () => {
    const bill = [line({ cost: 6 }), line({ cost: 4, sku: 'EUC1-EBS:VolumeUsage.gp3' }), line({ service: 'Amazon S3', globalName: 'service/Amazon S3', cost: 2 }), line({ cost: 0, credits: -1 })];
    const detail = [line({ cost: 3, resourceName: 'i-1', globalName: 'i-1' }), line({ cost: 5, resourceName: 'i-2', globalName: 'i-2' })];
    const all = withDetail(bill, detail);
    const sum = (lines: BillingLine[]) => lines.reduce((total, item) => total + item.cost + item.credits, 0);
    expect(sum(all)).toBeCloseTo(sum(bill), 9);
    expect(all.map((item) => [item.globalName, item.cost])).toEqual([['service/Amazon S3', 2], ['service/Amazon EC2', 0], ['i-1', 3], ['i-2', 5], ['service/Amazon EC2', 2]]);
    expect(withDetail([line({ cost: 8 })], detail)).toEqual(detail);
    expect(withDetail(bill, [])).toEqual(bill);
  });

  const config = { accounts: [], detail: 'service' as const, tag: '', amortized: false, backfillDays: 90 };

  it('reads the whole bill with two requests and says whose it is', async () => {
    answer = (call) => {
      if (call.action !== 'GetCostAndUsage') return undefined;
      const credits = !('Not' in (call.json.Filter as object));
      if (credits) return { json: page('2026-12-19', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '-1')) };
      return { json: call.json.NextPageToken ? page('2026-12-20', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '3', '24', 'Hrs')) : { ...page('2026-12-19', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '2', '24', 'Hrs')), NextPageToken: 'more' } };
    };
    const { lines, warning } = await explorerCosts({ id: 's1', credentialId: 'aws' }, config, { from: '2026-12-19', to: '2026-12-20' }, '2026-12-20');
    expect(warning).toBeNull();
    expect(lines.map(({ day, account, cost, credits }) => [day, account, cost, credits])).toEqual([['2026-12-19', ACCOUNT, 2, 0], ['2026-12-20', ACCOUNT, 3, 0], ['2026-12-19', ACCOUNT, 0, -1]]);
    const calls = cloud.of('GetCostAndUsage');
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((call) => call.url.host))).toEqual(new Set(['ce.us-east-1.amazonaws.com']));
    expect(calls[0].json.TimePeriod).toEqual({ Start: '2026-12-19', End: '2026-12-21' });
  });

  it('keeps the costs per resource of days AWS no longer splits', async () => {
    answer = (call) => {
      if (call.action === 'GetCostAndUsageWithResources') return { json: page('2026-12-20', group('Amazon EC2', 'i-0123456789abcdef0', '3')) };
      if (call.action !== 'GetCostAndUsage') return undefined;
      return { json: 'Not' in (call.json.Filter as object) ? { ResultsByTime: [...page('2026-11-20', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '7')).ResultsByTime, ...page('2026-12-20', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '5')).ResultsByTime] } : { ResultsByTime: [] } };
    };
    stored.lines = [{ ...line({ cost: 6, sku: '', resourceName: 'i-0123456789abcdef0', globalName: 'i-0123456789abcdef0' }), day: new Date('2026-11-20T00:00:00Z') }, { ...line({ account: '999999999999', globalName: 'i-other' }), day: new Date('2026-11-20T00:00:00Z') }];
    const { lines } = await explorerCosts({ id: 's1', credentialId: 'aws' }, { ...config, detail: 'resource' }, { from: '2026-11-01', to: '2026-12-21' }, '2026-12-21');
    expect(cloud.of('GetCostAndUsageWithResources')[0].json.TimePeriod).toEqual({ Start: '2026-12-08', End: '2026-12-22' });
    expect(stored.asked).toEqual([{ where: { sourceId: 's1', day: { gte: new Date('2026-11-01T00:00:00Z'), lt: new Date('2026-12-08T00:00:00Z') }, NOT: { globalName: { startsWith: 'service/' } } } }]);
    expect(lines.map(({ day, globalName, cost }) => [day, globalName, cost])).toEqual([['2026-12-20', 'i-0123456789abcdef0', 3], ['2026-11-20', 'i-0123456789abcdef0', 6], ['2026-11-20', 'service/Amazon EC2', 1], ['2026-12-20', 'service/Amazon EC2', 2]]);
  });

  it('keeps the bill when only the finer split is refused', async () => {
    answer = (call) => {
      if (call.action === 'GetCostAndUsageWithResources') return { status: 400, json: { __type: 'DataUnavailableException', message: 'Resource level data is not enabled.' } };
      return call.action === 'GetCostAndUsage' ? { json: 'Not' in (call.json.Filter as object) ? page('2026-12-19', group('Amazon EC2', 'EUC1-BoxUsage:t3.micro', '2')) : { ResultsByTime: [] } } : undefined;
    };
    const read = await testCloudCosts('aws-cost-explorer', 'aws', { ...config, detail: 'resource' }, Date.parse('2026-12-21T10:00:00Z'));
    expect(read).toMatchObject({ day: '2026-12-19', total: 2, currency: 'USD' });
    expect(read.warning).toMatch(/Resource level data is not enabled/);
  });
});

describe('Cost Management', () => {
  const columns = ['Cost', 'UsageDate', 'ResourceId', 'ServiceName', 'Meter', 'ResourceLocation', 'Currency'].map((name) => ({ name }));
  const vm = `/subscriptions/${AZURE.subscription}/resourcegroups/shop/providers/microsoft.compute/virtualmachines/web`;

  it('asks for four groups, or for the two that are documented', () => {
    const full = managementQuery('2026-12-01', '2026-12-10', false, true);
    expect(full).toMatchObject({ type: 'ActualCost', timeframe: 'Custom', timePeriod: { from: '2026-12-01T00:00:00Z', to: '2026-12-10T23:59:59Z' } });
    expect((full.dataset as { grouping: { name: string }[] }).grouping.map((item) => item.name)).toEqual(['ResourceId', 'ServiceName', 'Meter', 'ResourceLocation']);
    expect(managementQuery('a', 'b', true, false)).toMatchObject({ type: 'AmortizedCost', dataset: { grouping: [{ name: 'ResourceId' }, { name: 'ServiceName' }] } });
  });

  it('reads the columns by name, whatever their order', () => {
    const table = { properties: { columns, rows: [[1.25, 20261219, vm, 'Virtual Machines', 'B1s', 'EU West', 'EUR'], [0.5, 20261219, '', 'Bandwidth', 'Unassigned', 'Unassigned', 'EUR'], [0, 20261219, vm, 'Storage', 'x', 'x', 'EUR']] } };
    expect(managementLines([table], AZURE.subscription)).toEqual([
      { day: '2026-12-19', account: AZURE.subscription, service: 'Virtual Machines', sku: 'B1s', resourceName: 'web', globalName: vm, region: 'EU West', currency: 'EUR', cost: 1.25, credits: 0, usage: null, unit: null },
      { day: '2026-12-19', account: AZURE.subscription, service: 'Bandwidth', sku: '', resourceName: '', globalName: 'service/Bandwidth', region: '', currency: 'EUR', cost: 0.5, credits: 0, usage: null, unit: null },
    ]);
    const turned = { properties: { columns: [...columns].reverse(), rows: [['EUR', 'EU West', 'B1s', 'Virtual Machines', vm, '2026-12-19T00:00:00', 1.25]] } };
    expect(managementLines([turned], AZURE.subscription)[0]).toMatchObject({ day: '2026-12-19', cost: 1.25, sku: 'B1s' });
    expect(managementLines([{ properties: { columns: [], rows: [[1]] } }], AZURE.subscription)).toEqual([]);
  });

  it('reads month by month, follows pages, falls back to two groups and waits as long as Azure asks', async () => {
    vi.useFakeTimers();
    let busy = true;
    answer = (call) => {
      if (!call.url.pathname.endsWith('/Microsoft.CostManagement/query')) return undefined;
      if (busy) {
        busy = false;
        return { status: 429, headers: { 'x-ms-ratelimit-microsoft.costmanagement-entity-retry-after': '12' }, json: { error: { code: '429', message: 'Too many requests' } } };
      }
      const grouping = (call.json.dataset as { grouping: unknown[] }).grouping;
      if (grouping.length > 2) return { status: 400, json: { error: { code: 'BadRequest', message: 'Invalid query definition: a dataset can have at most 2 group by clauses.' } } };
      const first = !call.url.searchParams.has('$skiptoken');
      return { json: { properties: { columns, rows: [[first ? 1 : 2, 20261219, vm, 'Virtual Machines', '', '', 'EUR']], nextLink: first ? `https://management.azure.com${call.url.pathname}?api-version=2024-08-01&$skiptoken=x` : null } } };
    };
    const started = Date.now();
    const reading = managementCosts('azure', { subscriptions: [], amortized: false, backfillDays: 90 }, { from: '2026-11-01', to: '2026-12-10' });
    await vi.runAllTimersAsync();
    const { lines } = await reading;
    expect(Date.now() - started).toBeGreaterThanOrEqual(12_000);
    expect(lines.map((item) => item.cost)).toEqual([1, 2, 1, 2]);
    const asked = cloud.calls.filter((call) => call.method === 'POST' && call.url.pathname.endsWith('/query')).map((call) => [(call.json.timePeriod as { from: string }).from.slice(0, 10), (call.json.dataset as { grouping: unknown[] }).grouping.length]);
    expect(asked).toEqual([['2026-11-01', 4], ['2026-11-01', 4], ['2026-11-01', 2], ['2026-11-01', 2], ['2026-12-02', 2], ['2026-12-02', 2]]);
  });

  it('asks for a subscription when neither the source nor the connection names one', async () => {
    rows.splice(0, rows.length, azureCredential('azure', { subscription: '' }));
    await expect(managementCosts('azure', { subscriptions: [], amortized: false, backfillDays: 90 }, { from: '2026-12-01', to: '2026-12-02' })).rejects.toThrow(/subscription/);
  });
});

describe('which resource a line belongs to', () => {
  const aws = { region: 'eu-central-1', cluster: '', container: '' };
  const host = (type: string, name: string, over: object = {}) => ({ type, ...aws, name, ...over }) as unknown as HostTarget;
  const billed = (globalName: string, over: object = {}) => ({ service: '', account: ACCOUNT, resourceName: '', region: '', globalName, ...over });
  const arn = (service: string, resource: string, region = 'eu-central-1') => `arn:aws:${service}:${region}:${ACCOUNT}:${resource}`;

  it('knows the names AWS bills under', () => {
    expect(owns(host('aws_ec2', 'i-0123456789abcdef0'), billed('i-0123456789abcdef0'))).toBe(true);
    expect(owns(host('aws_ec2', 'i-0123456789abcdef0'), billed('i-0fffffffffffffff0'))).toBe(false);
    expect(owns(host('aws_lambda', 'resize:live'), billed(arn('lambda', 'function:resize')))).toBe(true);
    expect(owns(host('aws_ecs', 'api', { cluster: 'shop' }), billed(arn('ecs', 'service/shop/api')))).toBe(true);
    expect(owns(host('aws_ecs', 'api', { cluster: 'other' }), billed(arn('ecs', 'service/shop/api')))).toBe(false);
    expect(owns(host('aws_ecs', 'api', { cluster: 'shop' }), billed('tag/aws:ecs:serviceName/api', { resourceName: 'api' }))).toBe(true);
    expect(owns(host('aws_rds', 'shop'), billed(arn('rds', 'db:shop')))).toBe(true);
    expect(owns(host('aws_rds', 'shop'), billed(arn('rds', 'db:shop', 'us-east-1')))).toBe(false);
    for (const name of ['cluster:cache', 'cluster:cache-001', 'cluster:cache-0001-002', 'replicationgroup:cache', 'serverlesscache:cache']) expect(owns(host('aws_elasticache', 'cache'), billed(arn('elasticache', name)))).toBe(true);
    expect(owns(host('aws_elasticache', 'cache'), billed(arn('elasticache', 'cluster:cache-staging')))).toBe(false);
    expect(owns(host('aws_rds', 'shop'), billed('service/Amazon RDS'))).toBe(false);
  });

  it('compares the ids of Azure without regard to capitals', () => {
    const azure = (type: string, name: string) => ({ type, subscription: AZURE.subscription, group: 'Shop', name, slot: '', container: '' }) as unknown as HostTarget;
    const id = (provider: string, name: string) => `/subscriptions/${AZURE.subscription}/resourcegroups/shop/providers/${provider}/${name}`;
    expect(owns(azure('azure_vm', 'Web'), billed(id('microsoft.compute/virtualmachines', 'web')))).toBe(true);
    expect(owns(azure('azure_vm', 'web'), billed(id('microsoft.compute/disks', 'web')))).toBe(false);
    expect(owns(azure('azure_container_app', 'api'), billed(id('microsoft.app/containerapps', 'api')))).toBe(true);
    expect(owns(azure('azure_redis', 'cache'), billed(id('microsoft.cache/redis', 'cache')))).toBe(true);
    expect(owns(azure('azure_redis', 'cache'), billed(id('microsoft.cache/redisenterprise', 'cache')))).toBe(true);
    expect(owns(azure('azure_postgres', 'db'), billed('service/Azure Database for PostgreSQL'))).toBe(false);
  });
});

describe('what keeps billing without being used', () => {
  const now = Date.parse('2026-12-30T00:00:00Z');
  const set = (tag: string, body: string): XmlElement[] => xmlList(parseXml(`<r><${tag}>${body}</${tag}></r>`), 'r', tag);

  it('reads since when an instance is stopped', () => {
    expect(stoppedSince('User initiated (2026-01-05 10:00:00 GMT)')).toBe(Date.parse('2026-01-05T10:00:00Z'));
    expect(stoppedSince('Server.SpotInstanceTermination')).toBeNull();
  });

  it('finds unattached volumes, unused addresses and stopped instances in AWS', () => {
    const volume = (id: string, status: string, created: string) => `<item><volumeId>${id}</volumeId><size>50</size><status>${status}</status><availabilityZone>eu-central-1a</availabilityZone><volumeType>gp3</volumeType><createTime>${created}</createTime></item>`;
    const items = awsIdle(
      {
        account: ACCOUNT,
        region: 'eu-central-1',
        volumes: set('v', volume('vol-1', 'available', '2026-01-01T00:00:00Z') + volume('vol-2', 'in-use', '2026-01-01T00:00:00Z') + volume('vol-3', 'available', '2026-12-29T00:00:00Z')),
        addresses: set('a', '<item><publicIp>203.0.113.7</publicIp><allocationId>eipalloc-1</allocationId></item><item><publicIp>203.0.113.8</publicIp><allocationId>eipalloc-2</allocationId><associationId>eipassoc-2</associationId></item>'),
        instances: set('i', '<item><instanceId>i-1</instanceId><instanceType>t3.micro</instanceType><instanceState><name>stopped</name></instanceState><reason>User initiated (2026-10-01 10:00:00 GMT)</reason><placement><availabilityZone>eu-central-1a</availabilityZone></placement><tagSet><item><key>Name</key><value>old web</value></item></tagSet><blockDeviceMapping><item><ebs><volumeId>vol-2</volumeId></ebs></item></blockDeviceMapping></item><item><instanceId>i-2</instanceId><instanceState><name>stopped</name></instanceState><reason>User initiated (2026-12-29 10:00:00 GMT)</reason></item><item><instanceId>i-3</instanceId><instanceState><name>running</name></instanceState></item>'),
      },
      now,
      7,
    );
    expect(items.map(({ kind, name, key, idleSince }) => [kind, name, key, idleSince])).toEqual([
      ['idle-disk', 'vol-1', 'aws:eu-central-1:vol-1', null],
      ['idle-address', 'eipalloc-1', 'aws:eu-central-1:eipalloc-1', null],
      ['stopped-vm', 'old web', 'aws:eu-central-1:i-1', Date.parse('2026-10-01T10:00:00Z')],
    ]);
    expect(items[2].detail).toMatchObject({ cloud: 'aws', id: 'i-1', machineType: 't3.micro', diskGb: 50, disks: ['vol-2'] });
    expect(String(items[2].detail.url)).toContain('InstanceDetails:instanceId=i-1');
    const costs = (globalName: string) => ({ day: '2026-12-20', account: ACCOUNT, service: 'Amazon EC2', resourceName: '', globalName, resourceId: null, currency: 'USD', cost: 1, credits: 0 });
    expect(billedFor(items[0], costs(`arn:aws:ec2:eu-central-1:${ACCOUNT}:volume/vol-1`))).toBe(true);
    expect(billedFor(items[2], costs('vol-2'))).toBe(true);
    expect(billedFor(items[2], costs('vol-9'))).toBe(false);
  });

  it('finds the same in Azure and tells a stopped machine from a deallocated one', () => {
    const id = (provider: string, name: string) => `/subscriptions/${AZURE.subscription}/resourceGroups/shop/providers/${provider}/${name}`;
    const disk = (name: string, properties: object, over: object = {}) => ({ id: id('Microsoft.Compute/disks', name), name, location: 'westeurope', sku: { name: 'Premium_LRS' }, properties, ...over });
    const vm = (name: string) => ({ id: id('Microsoft.Compute/virtualMachines', name), name, location: 'westeurope', properties: { hardwareProfile: { vmSize: 'Standard_B1s' }, storageProfile: { osDisk: { managedDisk: { id: id('Microsoft.Compute/disks', `${name}-os`) } } } } });
    const state = (name: string, code: string, time: string) => ({ id: id('Microsoft.Compute/virtualMachines', name.toUpperCase()), properties: { instanceView: { statuses: [{ code: 'ProvisioningState/succeeded' }, { code: `PowerState/${code}`, time }] } } });
    const items = azureIdle(
      {
        cloud: 'public',
        account: AZURE.subscription,
        disks: [disk('old', { diskState: 'Unattached', diskSizeGB: 128, LastOwnershipUpdateTime: '2026-11-01T00:00:00Z' }), disk('fresh', { diskState: 'Unattached', LastOwnershipUpdateTime: '2026-12-29T00:00:00Z' }), disk('web-os', { diskState: 'Reserved', diskSizeGB: 30 }, { managedBy: 'x' })],
        addresses: [{ id: id('Microsoft.Network/publicIPAddresses', 'free'), name: 'free', location: 'westeurope', sku: { name: 'Standard' }, properties: { ipAddress: '203.0.113.9' } }, { id: id('Microsoft.Network/publicIPAddresses', 'nat'), properties: { natGateway: { id: 'x' } } }, { id: id('Microsoft.Network/publicIPAddresses', 'used'), properties: { ipConfiguration: { id: 'x' } } }],
        machines: [vm('web'), vm('job'), vm('api')],
        states: [state('web', 'stopped', '2026-11-01T00:00:00Z'), state('job', 'deallocated', '2026-12-29T00:00:00Z'), state('api', 'running', '2026-11-01T00:00:00Z')],
      },
      now,
      7,
    );
    expect(items.map(({ kind, name, detail }) => [kind, name, detail.status ?? detail.sizeGb ?? detail.address])).toEqual([['idle-disk', 'old', 128], ['idle-address', 'free', '203.0.113.9'], ['stopped-vm', 'web', 'stopped']]);
    expect(items[2].detail).toMatchObject({ diskGb: 30, disks: ['web-os'], machineType: 'Standard_B1s' });
    expect(String(items[0].detail.url)).toMatch(/^https:\/\/portal\.azure\.com/);
  });
});
