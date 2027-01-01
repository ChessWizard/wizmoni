import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudWatchConsoleUrl, containerLogs, streamSource, wordsPattern } from '@/core/aws/logs';
import type { AwsHost } from '@/core/hosts/target';
import { newestBackwards } from '@/core/logs/backwards';
import type { LogQuery } from '@/core/logs/query';
import { forgetAwsKeys } from '@/services/aws/auth';
import { awsLogs, ecsTaskLogs } from '@/services/aws/logs';
import { forgetReads } from '@/services/platforms/cached';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { awsCredential, awsXml, awsXmlError, credentialTable, ec2Xml, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

const MINUTE = 60_000;
const TO = Date.parse('2026-12-30T10:00:00Z');
const query = (over: Partial<LogQuery> = {}): LogQuery => ({ from: TO - 60 * MINUTE, to: TO, level: 'all', text: '', limit: 100, source: '', ...over });
const host = (type: AwsHost['type'], name: string): AwsHost => ({ type, region: 'eu-central-1', cluster: 'shop', name });

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;

beforeEach(() => {
  forgetReads();
  rows.splice(0, rows.length, awsCredential('aws'));
  answer = () => undefined;
  cloud = fakeCloud((call) => answer(call));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
});

interface Line {
  at: number;
  message: string;
  stream: string;
}

/** Answers `FilterLogEvents` the way CloudWatch does: from old to new, a page at a time. */
function filterEvents(call: CloudCall, lines: readonly Line[], perPage = 1_000): CloudAnswer {
  const { startTime, endTime, nextToken, logStreamNamePrefix, logStreamNames, filterPattern } = call.json as { startTime: number; endTime: number; nextToken?: string; logStreamNamePrefix?: string; logStreamNames?: string[]; filterPattern?: string };
  const words = [...(filterPattern ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const found = lines
    .filter((line) => line.at >= startTime && line.at <= endTime && (!logStreamNamePrefix || line.stream.startsWith(logStreamNamePrefix)) && (!logStreamNames || logStreamNames.includes(line.stream)))
    .filter((line) => !words.length || words.some((word) => line.message.includes(word)))
    .sort((a, b) => a.at - b.at);
  const start = Number(nextToken ?? 0);
  return { json: { events: found.slice(start, start + perPage).map((line) => ({ logStreamName: line.stream, timestamp: line.at, message: line.message })), ...(start + perPage < found.length ? { nextToken: String(start + perPage) } : {}) } };
}

describe('words and places of CloudWatch', () => {
  it('looks for a word in the ways people write it', () => {
    expect(wordsPattern('  ')).toBeUndefined();
    expect(wordsPattern('Timeout')).toBe('?"Timeout" ?"timeout" ?"TIMEOUT"');
    expect(wordsPattern('42')).toBe('"42"');
    expect(wordsPattern('say "hi"')).toContain('"say \\"hi\\""');
  });

  it('names a line by its task or by the version of the function', () => {
    expect(streamSource('web/api/0a1b2c3d4e5f60718293a4b5c6d7e8f9', { prefix: 'web/api/' })).toBe('0a1b2c3d4e5f');
    expect(streamSource('2026/12/30/[7]9a8b7c', {})).toBe('7');
    expect(containerLogs({ name: 'api', logConfiguration: { logDriver: 'awsfirelens', options: {} } }, 'eu-central-1')).toBeNull();
    expect(cloudWatchConsoleUrl({ region: 'eu-central-1', group: '/ecs/shop' }, undefined, 1, 2)).toBe('https://eu-central-1.console.aws.amazon.com/cloudwatch/home?region=eu-central-1#logsV2:log-groups/log-group/$252Fecs$252Fshop/log-events$3Fstart$3D1$26end$3D2');
  });
});

describe('reading from the end of a window', () => {
  const lines = Array.from({ length: 600 }, (_, index) => index * 1_000);
  const slices = (perPage: number) => async (from: number, to: number, budget: { pages: number }) => {
    const found = lines.filter((at) => at >= from && at <= to);
    const events: number[] = [];
    for (let start = 0; start < Math.max(1, found.length); start += perPage) {
      if (budget.pages <= 0) return { events, complete: false };
      budget.pages -= 1;
      events.push(...found.slice(start, start + perPage));
    }
    return { events, complete: true };
  };

  it('gives the newest lines, whole, and nothing twice', async () => {
    const found = await newestBackwards(slices(1_000), { from: 0, to: 600_000 }, 50, 30);
    expect(Math.max(...found.events)).toBe(599_000);
    expect(new Set(found.events).size).toBe(found.events.length);
    expect([...found.events].sort((a, b) => b - a).slice(0, 50)).toEqual(lines.slice(-50).reverse());
    expect(await newestBackwards(slices(1_000), { from: 0, to: 600_000 }, 5_000, 30)).toMatchObject({ complete: true, events: { length: 600 } });
  });

  it('stops when it has asked often enough and says so', async () => {
    expect(await newestBackwards(slices(5), { from: 0, to: 600_000 }, 500, 4)).toMatchObject({ complete: false });
  });
});

describe('logs of ECS', () => {
  const one = '0a1b2c3d4e5f60718293a4b5c6d7e8f9';
  const lines: Line[] = [
    { at: TO - 50 * MINUTE, stream: `web/api/${one}`, message: '{"level":"error","message":"Payment refused","order":42}' },
    { at: TO - 2 * MINUTE, stream: `web/api/${one}`, message: 'GET /health 200' },
    { at: TO - MINUTE, stream: `web/other/${one}`, message: 'not this container' },
  ];
  let logConfiguration: Record<string, unknown> | undefined;

  beforeEach(() => {
    logConfiguration = { logDriver: 'awslogs', options: { 'awslogs-group': '/ecs/shop', 'awslogs-region': 'eu-west-1', 'awslogs-stream-prefix': 'web' } };
    answer = (call) => {
      if (call.action === 'DescribeServices') return { json: { services: [{ serviceName: 'api', status: 'ACTIVE', taskDefinition: 'api:7' }] } };
      if (call.action === 'DescribeTaskDefinition') return { json: { taskDefinition: { family: 'api', containerDefinitions: [{ name: 'api', logConfiguration }] } } };
      if (call.action === 'FilterLogEvents') return filterEvents(call, lines);
      return undefined;
    };
  });

  it('reads the group its containers write to, in the region they write to', async () => {
    const found = await awsLogs('aws', host('aws_ecs', 'api'), query());
    expect(found.entries.sort((a, b) => a.at - b.at).map((entry) => [entry.level, entry.text, entry.source])).toEqual([['error', 'Payment refused', '0a1b2c3d4e5f'], ['info', 'GET /health 200', '0a1b2c3d4e5f']]);
    expect(found).toMatchObject({ truncated: false, origin: 'cloudwatch' });
    expect(found.consoleUrl).toContain('https://eu-west-1.console.aws.amazon.com/');
    expect(cloud.of('FilterLogEvents')[0].url.hostname).toBe('logs.eu-west-1.amazonaws.com');
    expect((await awsLogs('aws', host('aws_ecs', 'api'), query({ text: 'payment' }))).entries).toHaveLength(1);
    expect((await awsLogs('aws', host('aws_ecs', 'api'), query({ level: 'error' }))).entries.map((entry) => entry.fields!.jsonPayload)).toEqual([{ level: 'error', message: 'Payment refused', order: 42 }]);
  });

  it('reads the lines of one run alone', async () => {
    const found = await ecsTaskLogs({ credentialId: 'aws', region: 'eu-central-1' }, 'api:7', `arn:aws:ecs:eu-central-1:123456789012:task/shop/${one}`, 'api', query());
    expect(cloud.of('FilterLogEvents')[0].json.logStreamNames).toEqual([`web/api/${one}`]);
    expect(found).toHaveLength(2);
  });

  it('says when the lines do not go to CloudWatch, and takes a group nobody wrote to as empty', async () => {
    logConfiguration = { logDriver: 'awsfirelens', options: {} };
    await expect(awsLogs('aws', host('aws_ecs', 'api'), query())).rejects.toThrow('logs.note.ecsDriver');
    logConfiguration = undefined;
    forgetReads();
    await expect(awsLogs('aws', host('aws_ecs', 'api'), query())).rejects.toThrow('logs.note.ecsNone');
    logConfiguration = { logDriver: 'awslogs', options: { 'awslogs-group': '/ecs/new' } };
    forgetReads();
    const before = answer;
    answer = (call) => (call.action === 'FilterLogEvents' ? { status: 400, json: { __type: 'ResourceNotFoundException', message: 'The specified log group does not exist.' } } : before(call));
    expect((await awsLogs('aws', host('aws_ecs', 'api'), query())).entries).toEqual([]);
  });
});

describe('logs of everything else at AWS', () => {
  it('reads a function from the group it is set up with and knows its own error lines', async () => {
    answer = (call) => {
      if (call.url.hostname.startsWith('lambda.')) return { json: { Configuration: { FunctionName: 'orders', LoggingConfig: { LogGroup: '/shop/orders' } } } };
      return filterEvents(call, [{ at: TO - 3_000, stream: '2026/12/30/[12]9a', message: 'START RequestId: 1 Version: 12\n' }, { at: TO - 2_000, stream: '2026/12/30/[12]9a', message: '2026-12-30T09:59:58.000Z 1 Task timed out after 3.00 seconds\n' }]);
    };
    const { entries } = await awsLogs('aws', host('aws_lambda', 'orders:live'), query());
    expect(cloud.of('FilterLogEvents')[0].json.logGroupName).toBe('/shop/orders');
    expect(entries.map((entry) => [entry.level, entry.source])).toEqual([['debug', '12'], ['error', '12']]);
  });

  it('reads a machine from the CloudWatch agent, or else from its console', async () => {
    let groups = ['/var/log/syslog', '/aws/lambda/orders'];
    const id = 'i-0a1b2c3d4e5f60718';
    answer = (call) => {
      if (call.action === 'DescribeInstances') return ec2Xml(call.action, `<reservationSet><item><instancesSet><item><instanceId>${id}</instanceId></item></instancesSet></item></reservationSet>`);
      if (call.action === 'DescribeLogGroups') return { json: { logGroups: groups.map((logGroupName) => ({ logGroupName })) } };
      if (call.action === 'DescribeLogStreams') return { json: { logStreams: [{ logStreamName: id }] } };
      if (call.action === 'GetConsoleOutput') return ec2Xml(call.action, `<timestamp>2026-12-30T09:30:00Z</timestamp><output>${Buffer.from('[    0.0] Linux version 6.12\n[    9.1] Out of memory: Killed process 812 (node)\n').toString('base64')}</output>`);
      return filterEvents(call, [{ at: TO - 1_000, stream: id, message: 'Dec 30 09:59:59 db-1 sshd[1]: Accepted publickey' }]);
    };
    const found = await awsLogs('aws', host('aws_ec2', id), query());
    expect([found.origin, found.entries.length, found.entries[0].source]).toEqual(['cloudwatch', 1, id]);
    expect(cloud.of('DescribeLogStreams')).toHaveLength(1);
    groups = [];
    forgetReads();
    const console = await awsLogs('aws', host('aws_ec2', id), query());
    expect([console.origin, console.entries.map((entry) => entry.at)]).toEqual(['ec2', [Date.parse('2026-12-30T09:30:00Z'), Date.parse('2026-12-30T09:30:00Z')]]);
    expect(console.entries[1].text).toContain('Out of memory');
  });

  it('reads the newest files of a database and puts a statement with its error', async () => {
    const text = ['2026-12-30 09:55:00 UTC:10.0.1.7(52144):shop@shop:[1234]:ERROR:  relation "orders" does not exist at character 15', '2026-12-30 09:55:00 UTC:10.0.1.7(52144):shop@shop:[1234]:STATEMENT:  SELECT * FROM orders', '2026-12-30 09:56:00 UTC::@:[88]:LOG:  checkpoint complete'].join('\n');
    answer = ({ action, form }) => {
      if (action === 'DescribeDBClusters') return awsXmlError('DBClusterNotFoundFault', 'no');
      if (action === 'DescribeDBInstances') return awsXml(action, '<DBInstances><DBInstance><DBInstanceIdentifier>orders</DBInstanceIdentifier></DBInstance></DBInstances>');
      if (action === 'DescribeDBLogFiles') return awsXml(action, '<DescribeDBLogFiles><DescribeDBLogFilesDetails><LogFileName>error/postgresql.log.2026-12-30-09</LogFileName><LastWritten>1</LastWritten></DescribeDBLogFilesDetails></DescribeDBLogFiles>');
      if (action === 'DownloadDBLogFilePortion' && form.get('LogFileName') === 'error/postgresql.log.2026-12-30-09') return awsXml(action, `<LogFileData>${text.replace(/"/g, '&quot;')}</LogFileData><AdditionalDataPending>false</AdditionalDataPending>`);
      return undefined;
    };
    const { entries, origin, truncated } = await awsLogs('aws', host('aws_rds', 'orders'), query());
    expect([origin, truncated]).toEqual(['rds', false]);
    expect(entries.map((entry) => [entry.at, entry.level, entry.text])).toEqual([
      [Date.parse('2026-12-30T09:55:00Z'), 'error', 'relation "orders" does not exist at character 15\nSTATEMENT: SELECT * FROM orders'],
      [Date.parse('2026-12-30T09:56:00Z'), 'info', 'checkpoint complete'],
    ]);
  });

  it('reads the slow log of a cache where it is delivered to CloudWatch', async () => {
    let deliveries = '<LogDeliveryConfigurations><LogDeliveryConfiguration><LogType>slow-log</LogType><DestinationDetails><CloudWatchLogsDetails><LogGroup>/shop/redis</LogGroup></CloudWatchLogsDetails></DestinationDetails></LogDeliveryConfiguration></LogDeliveryConfigurations>';
    answer = (call) => (call.action === 'DescribeReplicationGroups' ? awsXml(call.action, `<ReplicationGroups><ReplicationGroup>${deliveries}</ReplicationGroup></ReplicationGroups>`) : filterEvents(call, [{ at: TO - 1_000, stream: 'shop-001', message: '{"CacheClusterId":"shop-001","Command":"KEYS * (1 more arguments)"}' }]));
    expect((await awsLogs('aws', host('aws_elasticache', 'shop'), query())).entries.map((entry) => entry.source)).toEqual(['shop-001']);
    deliveries = '';
    forgetReads();
    await expect(awsLogs('aws', host('aws_elasticache', 'shop'), query())).rejects.toThrow('logs.note.cacheNone');
  });
});
