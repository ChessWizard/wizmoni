import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { arnName, awsConsole, awsDomain, awsHome, readArn } from '@/core/aws/places';
import { parseXml, xmlList, xmlNumber, xmlText, xmlTexts, xmlTrue } from '@/core/aws/xml';
import { awsConnectionSchema } from '@/core/providers/registry';
import { awsDefaultKeys, awsKeysFor, forgetAwsKeys } from '@/services/aws/auth';
import { awsForm, awsIdentity, awsJson, awsPages, awsQuery, awsRest, eksToken, namedList } from '@/services/aws/client';
import { awsUrl } from '@/services/aws/send';
import { presignAws, signAws } from '@/services/aws/sign';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { awsCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;
const place = { credentialId: 'aws', region: '' };

beforeEach(() => {
  rows.splice(0, rows.length, awsCredential('aws'));
  answer = () => undefined;
  cloud = fakeCloud((call) => answer(call));
  vi.stubGlobal('fetch', cloud.fetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const id of ['aws', 'role', 'default']) forgetAwsKeys(id);
});

const DOC = { accessKeyId: ['AKIAIOSFODNN7', 'EXAMPLE'].join(''), secretAccessKey: ['wJalrXUtnFEMI/K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/'), sessionToken: null };
const SUITE = { accessKeyId: ['AKID', 'EXAMPLE'].join(''), secretAccessKey: ['wJalrXUtnFEMI/K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('+'), sessionToken: null };

describe('signing', () => {
  it('signs the published examples of Signature Version 4 the way AWS does', () => {
    const at = new Date('2015-08-30T12:36:00Z');
    const plain = signAws({ method: 'GET', url: new URL('https://example.amazonaws.com/'), headers: {}, service: 'service', region: 'us-east-1', keys: SUITE, at });
    expect(plain.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
    const users = signAws({ method: 'GET', url: new URL('https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08'), headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' }, service: 'iam', region: 'us-east-1', keys: SUITE, at });
    expect(users.authorization).toContain('SignedHeaders=content-type;host;x-amz-date, Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  });

  it('signs a download from S3, as a request and as an address of its own', () => {
    const at = new Date('2013-05-24T00:00:00Z');
    const url = new URL('https://examplebucket.s3.amazonaws.com/test.txt');
    const got = signAws({ method: 'GET', url, headers: { range: 'bytes=0-9' }, service: 's3', region: 'us-east-1', keys: DOC, at });
    expect(got.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
    const link = new URL(presignAws({ method: 'GET', url, headers: {}, service: 's3', region: 'us-east-1', keys: DOC, at, expiresSec: 86_400 }));
    expect(link.searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  });

  it('carries the session token of a role in the headers, signed with the rest', () => {
    const signed = signAws({ method: 'POST', url: new URL('https://ecs.eu-central-1.amazonaws.com/'), headers: {}, body: '{}', service: 'ecs', region: 'eu-central-1', keys: { ...SUITE, sessionToken: 'session' } });
    expect(signed['x-amz-security-token']).toBe('session');
    expect(signed.authorization).toContain('SignedHeaders=host;x-amz-date;x-amz-security-token,');
  });
});

describe('addresses and names', () => {
  it('builds an address only from a real region, so a stored value cannot point it elsewhere', () => {
    expect(awsUrl({ host: 'ecs', region: 'eu-central-1' }).href).toBe('https://ecs.eu-central-1.amazonaws.com/');
    expect(awsUrl({ host: 'sts', region: 'cn-north-1' }).hostname).toBe('sts.cn-north-1.amazonaws.com.cn');
    expect(awsUrl({ host: 'iam', region: 'us-east-1', global: true, query: { a: 'x y', b: undefined } }).href).toBe('https://iam.amazonaws.com/?a=x%20y');
    for (const region of ['', 'evil.example/', 'eu-central-1.evil.example', 'eu-central-1#', '../eu-central-1']) expect(() => awsUrl({ host: 'ecs', region }), region).toThrow('is not an AWS region');
  });

  it('knows the home region of each partition and reads ARNs', () => {
    expect([awsHome('eu-central-1'), awsHome('cn-northwest-1'), awsHome('us-gov-east-1')]).toEqual(['us-east-1', 'cn-north-1', 'us-gov-west-1']);
    expect(awsDomain('eu-west-1')).toBe('amazonaws.com');
    expect(readArn('arn:aws:ecs:eu-central-1:123456789012:service/shop/api')).toEqual({ service: 'ecs', region: 'eu-central-1', account: '123456789012', resource: 'service/shop/api' });
    expect(readArn('shop')).toBeNull();
    expect([arnName('arn:aws:ecs:eu-central-1:123456789012:cluster/shop'), arnName('shop'), arnName(null)]).toEqual(['shop', 'shop', '']);
    expect(awsConsole('eu-central-1', 'ecs/v2')).toBe('https://eu-central-1.console.aws.amazon.com/ecs/v2');
  });

  it('accepts a connection only with a key, a region and a role that look like ones', () => {
    const base = { source: 'key' as const, accessKeyId: awsCredential('x').meta.aws as never, region: 'eu-central-1' };
    const good = { ...base, accessKeyId: (awsCredential('x').meta.aws as { accessKeyId: string }).accessKeyId };
    expect(awsConnectionSchema.safeParse(good).success).toBe(true);
    const issue = (value: object) => awsConnectionSchema.safeParse(value).error?.issues[0]?.message;
    expect(issue({ ...good, accessKeyId: 'nope' })).toBe('connection.error.awsKey');
    expect(issue({ ...good, region: 'frankfurt' })).toBe('connection.error.awsRegion');
    expect(issue({ ...good, roleArn: 'admin' })).toBe('connection.error.awsRole');
    expect(awsConnectionSchema.safeParse({ source: 'environment', region: 'eu-west-1', roleArn: 'arn:aws:iam::123456789012:role/ops/monitoring' }).success).toBe(true);
  });
});

describe('answers in XML', () => {
  const xml = parseXml(`<?xml version="1.0"?>
    <DescribeInstancesResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"><requestId>r</requestId>
      <reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><ebsOptimized>true</ebsOptimized><tagSet/></item><item><instanceId>i-2</instanceId><tagSet><item><key>Name</key><value>shop &amp; api &#x41;</value></item></tagSet></item></instancesSet></item></reservationSet>
      <empty/><one><member>a</member></one><many><member>a</member><member>b</member></many><note><![CDATA[<b>]]></note></DescribeInstancesResponse>`);
  const root = xml.DescribeInstancesResponse;

  it('reads lists of none, one and many the same way', () => {
    const instances = xmlList(root, 'reservationSet').flatMap((item) => xmlList(item, 'instancesSet'));
    expect(instances.map((item) => xmlText(item, 'instanceId'))).toEqual(['i-1', 'i-2']);
    expect(xmlTrue(instances[0], 'ebsOptimized')).toBe(true);
    expect(instances.map((item) => xmlList(item, 'tagSet').map((tag) => xmlText(tag, 'value')))).toEqual([[], ['shop & api A']]);
    expect([xmlTexts(root, 'empty'), xmlTexts(root, 'one'), xmlTexts(root, 'many'), xmlTexts(root, 'missing')]).toEqual([[], ['a'], ['a', 'b'], []]);
    expect(xmlText(root, 'note')).toBe('<b>');
    expect(xmlNumber(root, 'requestId')).toBeNull();
  });

  it('refuses what is cut off instead of reading half of it', () => {
    expect(() => parseXml('<a><b>1</b>')).toThrow('not well-formed');
    expect(() => parseXml('<a></b>')).toThrow('not well-formed');
  });
});

describe('calls', () => {
  it('names the operation, signs for the region of the connection and reads the JSON answer', async () => {
    answer = (call) => (call.action === 'ListClusters' ? { json: { clusterArns: ['arn:aws:ecs:eu-central-1:1:cluster/shop'] } } : undefined);
    expect(await awsJson(place, 'ecs', 'ListClusters', { maxResults: 5 })).toEqual({ clusterArns: ['arn:aws:ecs:eu-central-1:1:cluster/shop'] });
    const [call] = cloud.calls;
    expect(call.url.href).toBe('https://ecs.eu-central-1.amazonaws.com/');
    expect(call.headers.get('x-amz-target')).toBe('AmazonEC2ContainerServiceV20141113.ListClusters');
    expect(call.headers.get('authorization')).toContain('/eu-central-1/ecs/aws4_request');
    expect(call.headers.get('host')).toBeNull();
    expect(call.json).toEqual({ maxResults: 5 });
  });

  it('writes lists the way each Query service wants them', () => {
    expect(awsForm('ec2', 'DescribeInstances', { Filter: [{ Name: 'tag:Name', Value: ['a', 'b'] }], MaxResults: 5, Missing: undefined }).toString()).toBe('Action=DescribeInstances&Version=2016-11-15&Filter.1.Name=tag%3AName&Filter.1.Value.1=a&Filter.1.Value.2=b&MaxResults=5');
    expect([...awsForm('elb', 'DescribeTargetGroups', { TargetGroupArns: ['a', 'b'] }).keys()]).toEqual(['Action', 'Version', 'TargetGroupArns.member.1', 'TargetGroupArns.member.2']);
    expect([...awsForm('rds', 'CreateDBSnapshot', { Tags: namedList('Tag', [{ Key: 'a', Value: 'b' }]) }).keys()]).toEqual(['Action', 'Version', 'Tags.Tag.1.Key', 'Tags.Tag.1.Value']);
  });

  it('unwraps the result of a Query answer, asks IAM at its one address, and says who is signed in', async () => {
    answer = (call) => (call.action === 'GetCallerIdentity' ? { xml: '<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/w</Arn><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>' } : { xml: '<ListUsersResponse><ListUsersResult><Users/></ListUsersResult></ListUsersResponse>' });
    expect(await awsIdentity(place)).toEqual({ account: '123456789012', arn: 'arn:aws:iam::123456789012:user/w' });
    expect(xmlList(await awsQuery(place, 'iam', 'ListUsers'), 'Users')).toEqual([]);
    expect(cloud.calls[1].url.hostname).toBe('iam.amazonaws.com');
    expect(cloud.calls[1].headers.get('authorization')).toContain('/us-east-1/iam/aws4_request');
  });

  it('gives an error its own name, whichever way the service writes it', async () => {
    const said = async (given: CloudAnswer) => {
      answer = () => given;
      return awsRest(place, { host: 'lambda', path: '/2015-03-31/functions/x' }).then(
        () => 'no error',
        (error: Error) => error.message,
      );
    };
    expect(await said({ status: 404, json: { Message: 'Function not found' }, headers: { 'x-amzn-errortype': 'ResourceNotFoundException:http://internal' } })).toBe('ResourceNotFoundException: Function not found');
    expect(await said({ status: 400, json: { __type: 'com.amazon.coral#AccessDeniedException', message: 'not allowed' } })).toBe('AccessDeniedException: not allowed');
    expect(await said({ status: 403, xml: '<ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>The security token is invalid</Message></Error></ErrorResponse>' })).toBe('InvalidClientTokenId: The security token is invalid');
    expect(await said({ status: 403, xml: '<Response><Errors><Error><Code>UnauthorizedOperation</Code><Message>No.</Message></Error></Errors></Response>' })).toBe('UnauthorizedOperation: No.');
    expect(await said({ status: 403, xml: '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>' })).toBe('AccessDenied: Access Denied');
  });

  it('tries again when it is asked to slow down, and never repeats a change that failed', async () => {
    let turn = 0;
    answer = () => ((turn += 1) < 2 ? { status: 400, json: { __type: 'ThrottlingException', message: 'slow down' } } : { json: { ok: true } });
    expect(await awsJson(place, 'ecs', 'ListServices')).toEqual({ ok: true });
    expect(cloud.calls).toHaveLength(2);
    answer = () => ({ status: 500, json: { __type: 'ServerException', message: 'broken' } });
    await expect(awsJson(place, 'ecs', 'UpdateService')).rejects.toThrow('ServerException: broken');
    expect(cloud.calls).toHaveLength(3);
  });

  it('follows a listing to its end and stops at the most it was asked for', async () => {
    const read = (token?: string) => Promise.resolve({ items: [Number(token ?? 0), Number(token ?? 0) + 1], next: Number(token ?? 0) < 6 ? String(Number(token ?? 0) + 2) : null });
    expect(await awsPages(read, (page) => page.items, (page) => page.next)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(await awsPages(read, (page) => page.items, (page) => page.next, 3)).toEqual([0, 1, 2]);
  });
});

const assumed = (id: string, action: string): CloudAnswer => ({ xml: `<${action}Response><${action}Result><Credentials><AccessKeyId>${id}</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>${new Date(Date.now() + 3_600_000).toISOString()}</Expiration></Credentials></${action}Result></${action}Response>` });

describe('sources of keys', () => {
  it('takes a role on with the stored key, keeps it for its hour and asks with its token', async () => {
    rows.push(awsCredential('role', { roleArn: 'arn:aws:iam::123456789012:role/monitoring', externalId: 'shop-1' }));
    answer = (call) => (call.action === 'AssumeRole' ? assumed('ASIAROLE', 'AssumeRole') : { json: {} });
    const at = { credentialId: 'role', region: '' };
    await Promise.all([awsJson(at, 'ecs', 'ListClusters'), awsJson(at, 'ecs', 'ListClusters')]);
    await awsJson(at, 'ecs', 'ListClusters');
    expect(cloud.of('AssumeRole')).toHaveLength(1);
    const [role] = cloud.of('AssumeRole');
    expect([role.form.get('RoleArn'), role.form.get('ExternalId'), role.form.get('DurationSeconds')]).toEqual(['arn:aws:iam::123456789012:role/monitoring', 'shop-1', '3600']);
    expect(role.form.get('RoleSessionName')).toMatch(/^monitoring-[0-9a-f]{8}$/);
    expect(cloud.of('ListClusters').every((call) => call.headers.get('x-amz-security-token') === 't')).toBe(true);
  });

  it('looks for the keys of the environment in the order the AWS tools do', async () => {
    expect(await awsDefaultKeys('eu-central-1', { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b' } as never)).toMatchObject({ accessKeyId: 'a', sessionToken: null });
    answer = (call) => {
      if (call.url.pathname === '/v2/credentials/x') return { json: { AccessKeyId: 'ASIATASK', SecretAccessKey: 's', Token: 't', Expiration: '2030-01-01T00:00:00Z' } };
      if (call.url.pathname === '/latest/api/token') return { text: 'imds' };
      if (call.url.pathname.endsWith('/security-credentials/')) return { text: 'web-role' };
      if (call.url.pathname.endsWith('/security-credentials/web-role')) return { json: { AccessKeyId: 'ASIAVM', SecretAccessKey: 's', Token: 't' } };
      return undefined;
    };
    expect((await awsDefaultKeys('eu-central-1', { AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/x' } as never)).accessKeyId).toBe('ASIATASK');
    await expect(awsDefaultKeys('eu-central-1', { AWS_CONTAINER_CREDENTIALS_FULL_URI: 'http://evil.example/x' } as never)).rejects.toThrow('not one of its own');
    expect((await awsDefaultKeys('eu-central-1', {} as never)).accessKeyId).toBe('ASIAVM');
    expect(cloud.calls.at(-1)?.headers.get('x-aws-ec2-metadata-token')).toBe('imds');
  });

  it('says plainly when there is nothing to sign in with', async () => {
    cloud.fetch.mockRejectedValue(new Error('unreachable'));
    await expect(awsKeysFor({ source: 'environment', region: 'eu-central-1' }, null)).rejects.toThrow('No AWS credential was found here');
    await expect(awsKeysFor({ source: 'key', accessKeyId: 'AKIAX', region: 'eu-central-1' }, null)).rejects.toThrow('cannot be read');
    await expect(awsJson({ credentialId: null, region: 'eu-central-1' }, 'ecs', 'ListClusters')).rejects.toThrow('No AWS credential is attached.');
  });

  it('makes a login token for an EKS cluster that names the cluster in its signature', async () => {
    const token = await eksToken({ credentialId: 'aws', region: 'eu-west-1' }, 'shop');
    expect(token.startsWith('k8s-aws-v1.')).toBe(true);
    const url = new URL(Buffer.from(token.slice('k8s-aws-v1.'.length), 'base64url').toString('utf8'));
    expect(url.hostname).toBe('sts.eu-west-1.amazonaws.com');
    expect([url.searchParams.get('Action'), url.searchParams.get('X-Amz-SignedHeaders'), url.searchParams.get('X-Amz-Expires')]).toEqual(['GetCallerIdentity', 'host;x-k8s-aws-id', '60']);
    expect(cloud.calls).toHaveLength(0);
  });
});
