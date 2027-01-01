import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanDefinition, definitionRestoreCommand } from '@/core/backups/formats';
import { backupSubject, strategiesFor, TARGET_CLOUD, targetPlace, targetSchemaFor } from '@/core/backups/types';
import { readSnapshot } from '@/core/cloud/snapshots';
import type { HostTarget } from '@/core/hosts/target';
import { hostOf } from '@/core/hosts/target';
import { forgetAwsKeys } from '@/services/aws/auth';
import { partsOf, s3Upload } from '@/services/aws/s3';
import { forgetAzureTokens } from '@/services/azure/auth';
import type { TargetRecord } from '@/services/backups/destinations';
import { deliver, removeDestination, verifyDestination, verifyProviderFiles } from '@/services/backups/destinations';
import { packageBackup } from '@/services/backups/package';
import { dropSnapshot, snapshotScope, takeSnapshots } from '@/services/cloud/snapshots';
import type * as GcpAuth from '@/services/gcp/auth';
import type { CloudAnswer, CloudCall, FakeCredential } from './helpers/fake-cloud';
import { AZURE, awsCredential, azureCredential, credentialTable, fakeCloud } from './helpers/fake-cloud';

const rows: FakeCredential[] = [];
vi.mock('@/services/db/client', () => ({ prisma: new Proxy({}, { get: (_target, name) => (credentialTable(rows) as Record<string, unknown>)[name as string] }) }));
vi.mock('@/services/auth/crypto', () => ({ decryptSecret: (value: string | null) => value, encryptSecret: (value: string) => value }));
vi.mock('@/services/gcp/auth', async (load) => {
  const real = await load<typeof GcpAuth>();
  return {
    ...real,
    gcpFetch: async (_id: string | null, url: string, init: { method?: string; body?: unknown } = {}) => {
      const response = await fetch(url, { method: init.method ?? 'GET', headers: {}, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
      const text = await response.text();
      if (!response.ok) throw new Error(text);
      return text ? JSON.parse(text) : {};
    },
  };
});

let answer: (call: CloudCall) => CloudAnswer | undefined;
let cloud: ReturnType<typeof fakeCloud>;
let dir = '';

beforeEach(() => {
  rows.splice(0, rows.length, awsCredential('aws'), azureCredential('azure'));
  answer = () => undefined;
  cloud = fakeCloud((call) => (call.url.pathname.endsWith('/oauth2/v2.0/token') ? { json: { access_token: `token for ${call.form.get('scope')}`, expires_in: 3600 } } : answer(call)));
  vi.stubGlobal('fetch', cloud.fetch);
  dir = mkdtempSync(join(tmpdir(), 'cloud-backups-'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetAwsKeys('aws');
  forgetAzureTokens('azure');
  rmSync(dir, { recursive: true, force: true });
});

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const aws = { region: 'eu-central-1', cluster: 'shop', name: '' };
const azure = { subscription: AZURE.subscription, group: 'shop-rg', name: '' };
const order = { resource: 'Orders DB', stamp: '20260105t101500z', policy: 'pol1' };

async function staged() {
  writeFileSync(join(dir, 'orders.dump'), 'rows of the shop');
  return packageBackup(dir, { createdAt: '2026-01-05T10:15:00Z', project: 'shop', resource: 'orders', policy: 'Nightly', strategy: 'postgres-dump', items: [{ name: 'orders' }] }, null);
}

describe('which strategies fit', () => {
  it('lets a cloud copy what it keeps itself, and never offers a Redis sync a managed cache would refuse', () => {
    const fits = (kind: Parameters<typeof backupSubject>[0], config: object) => strategiesFor(backupSubject(kind, config));
    expect(fits('postgres', { host: 'aws_rds', aws: { ...aws, name: 'orders' } })).toEqual(['postgres-dump', 'cloud-snapshot']);
    expect(fits('postgres', { host: 'azure_postgres', azure: { ...azure, name: 'orders' } })).toEqual(['postgres-dump', 'cloud-snapshot']);
    expect(fits('postgres', { host: 'cloud_sql', cloudSql: { project: 'acme-shop', instance: 'orders' } })).toEqual(['postgres-dump', 'cloud-snapshot']);
    expect(fits('redis', { platform: 'aws_elasticache', aws: { ...aws, name: 'cart' } })).toEqual(['cloud-snapshot']);
    expect(fits('redis', { platform: 'azure_redis', azure: { ...azure, name: 'cart' } })).toEqual([]);
    expect(fits('nats', { host: 'aws_ec2', aws: { ...aws, name: 'i-0abc12345678' } })).toEqual(['nats-stream-backup', 'cloud-snapshot']);
    expect(fits('machine', { host: 'azure_vm', azure: { ...azure, name: 'worker-1' } })).toEqual(['cloud-snapshot']);
    expect(fits('worker', { platform: 'aws_lambda', aws: { ...aws, name: 'mailer' } })).toEqual(['platform-config']);
    expect(fits('api', { platform: 'azure_container_app', azure: { ...azure, name: 'web' } })).toEqual(['platform-config']);
    expect(fits('proxy', { engine: 'nginx', host: 'aws_ecs', aws: { ...aws, name: 'edge' } })).toEqual(['platform-config']);
  });
});

describe('definitions of cloud workloads', () => {
  it('saves what the cloud takes back and says how', () => {
    const task = { family: 'web', revision: 4, status: 'ACTIVE', taskDefinitionArn: 'arn:aws:ecs:eu-central-1:123456789012:task-definition/web:4', containerDefinitions: [{ name: 'web', image: 'acme/web:1' }], cpu: '256', memory: '512' };
    const service = cleanDefinition('aws_ecs', { service: { serviceName: 'web' }, taskDefinition: task }) as { taskDefinition: object };
    expect(service.taskDefinition).toEqual({ family: 'web', containerDefinitions: [{ name: 'web', image: 'acme/web:1' }], cpu: '256', memory: '512' });
    const back = definitionRestoreCommand({ type: 'aws_ecs', ...aws, name: 'web' }, 'service.json', false);
    expect(back).toContain('aws ecs update-service --region eu-central-1 --cluster shop --service web');
    const lambda = cleanDefinition('aws_lambda', {
      Configuration: { FunctionName: 'mailer', Runtime: 'nodejs22.x', MemorySize: 512, CodeSha256: 'x', RevisionId: 'r', Environment: { Variables: { MODE: 'live' } }, VpcConfig: { VpcId: 'vpc-1', SubnetIds: ['subnet-1'], SecurityGroupIds: ['sg-1'] }, Layers: [{ Arn: 'arn:layer', CodeSize: 3 }] },
      Tags: {},
    });
    expect(lambda).toEqual({ FunctionName: 'mailer', Runtime: 'nodejs22.x', MemorySize: 512, Environment: { Variables: { MODE: 'live' } }, VpcConfig: { SubnetIds: ['subnet-1'], SecurityGroupIds: ['sg-1'] }, Layers: ['arn:layer'] });
    const app = cleanDefinition('azure_container_app', { id: '/x', location: 'westeurope', systemData: { createdBy: 'wizard' }, properties: { provisioningState: 'Succeeded', latestRevisionName: 'web--1', template: { containers: [] } } });
    expect(app).toEqual({ id: '/x', location: 'westeurope', properties: { template: { containers: [] } } });
    expect(definitionRestoreCommand({ type: 'azure_container_app', ...azure, name: 'web' }, 'container-app.json', false)).toContain('az rest --method put --url');
  });
});

describe('Amazon S3 as a target', () => {
  const target: TargetRecord = { id: 't1', kind: 's3', name: 'Offsite', config: targetSchemaFor('s3').parse({ bucket: 'acme-backups', prefix: 'wizmoni' }), credentialId: 'aws', secret: {} };

  it('finds the region of the bucket, signs every file with its own checksum, checks and removes the set', async () => {
    const stored = new Map<string, string>();
    answer = (call): CloudAnswer | undefined => {
      expect(call.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 .*\/s3\/aws4_request/);
      const key = decodeURIComponent(call.url.pathname.replace(/^\/acme-backups\/?/, ''));
      if (call.method === 'HEAD') return { status: 301, headers: { 'x-amz-bucket-region': 'eu-west-1' } };
      expect(call.url.host).toBe('s3.eu-west-1.amazonaws.com');
      if (call.method === 'PUT') {
        expect(call.headers.get('x-amz-content-sha256')).toBe(sha(call.body));
        expect(call.headers.get('content-length')).toBe(String(Buffer.byteLength(call.body)));
        stored.set(key, call.body);
        return { status: 200, headers: { etag: '"1"' } };
      }
      if (call.method === 'DELETE') {
        stored.delete(key);
        return { status: 204 };
      }
      const all = [...stored].filter(([name]) => name.startsWith(call.url.searchParams.get('prefix') ?? '')).sort(([a], [b]) => (a < b ? -1 : 1));
      const from = Number(call.url.searchParams.get('continuation-token') ?? 0);
      const page = all.slice(from, from + 2);
      return { xml: `<ListBucketResult>${page.map(([name, text]) => `<Contents><Key>${name}</Key><Size>${Buffer.byteLength(text)}</Size></Contents>`).join('')}${from + 2 < all.length ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ''}</ListBucketResult>` };
    };
    const manifest = await staged();
    const delivered = await deliver(target, dir, 'shop/Orders DB/20260105t101500z', manifest);
    expect(delivered).toMatchObject({ location: 's3://acme-backups/wizmoni/shop/Orders DB/20260105t101500z', verified: true, verifyNote: null });
    expect([...stored.keys()].map((name) => name.split('/').pop()).sort()).toEqual(['RESTORE.txt', 'SHA256SUMS', 'manifest.json', 'orders.dump']);
    expect(cloud.calls.filter((call) => call.method === 'PUT').at(-1)!.url.pathname).toMatch(/manifest\.json$/);
    expect(cloud.calls.filter((call) => call.method === 'HEAD')).toHaveLength(1);
    expect(await verifyDestination(target, delivered, manifest)).toBeNull();
    expect(await verifyProviderFiles(target, { ...delivered, files: ['orders.dump', 'gone'] })).toContain('gone is missing');
    stored.set('wizmoni/shop/Orders DB/20260105t101500z/orders.dump', 'cut');
    expect(await verifyDestination(target, delivered, manifest)).toContain('orders.dump has 3 bytes');
    await removeDestination(target, delivered);
    expect(stored.size).toBe(0);
  });

  it('sends a big file in equal parts and never more than S3 takes', () => {
    expect(partsOf('f', 100, 1000, 300, 10)).toEqual([{ path: 'f', start: 0, end: 100 }]);
    expect(partsOf('f', 1001, 1000, 300, 10).map((part) => [part.start, part.end])).toEqual([[0, 300], [300, 600], [600, 900], [900, 1001]]);
    const many = partsOf('f', 100_000, 1000, 300, 10);
    expect(many).toHaveLength(10);
    expect(many.at(-1)!.end).toBe(100_000);
  });

  it('puts the parts of a big file together, and gives up what it sent when one fails', async () => {
    const path = join(dir, 'big.dump');
    writeFileSync(path, 'abcdefghij');
    let broken = false;
    answer = (call): CloudAnswer | undefined => {
      const asked = call.url.searchParams;
      if (call.method === 'HEAD') return { status: 200, headers: { 'x-amz-bucket-region': 'eu-west-1' } };
      if (call.method === 'POST' && asked.has('uploads')) return { xml: '<InitiateMultipartUploadResult><UploadId>up-1</UploadId></InitiateMultipartUploadResult>' };
      if (call.method === 'PUT') return broken && asked.get('partNumber') === '2' ? { status: 403, xml: '<Error><Code>AccessDenied</Code><Message>no s3:PutObject</Message></Error>' } : { status: 200, headers: { etag: `"${asked.get('partNumber')}"` } };
      if (call.method === 'POST') return { xml: '<CompleteMultipartUploadResult><ETag>"all"</ETag></CompleteMultipartUploadResult>' };
      return call.method === 'DELETE' ? { status: 204 } : undefined;
    };
    const cut = (file: string, size: number) => partsOf(file, size, 4, 4, 10);
    expect(await s3Upload('aws', 'acme-parts', 'big.dump', path, cut)).toEqual({ bytes: 10 });
    const parts = cloud.calls.filter((call) => call.method === 'PUT');
    expect(parts.map((call) => [call.url.searchParams.get('partNumber'), call.body, call.headers.get('x-amz-content-sha256') === sha(call.body)])).toEqual([['1', 'abcd', true], ['2', 'efgh', true], ['3', 'ij', true]]);
    expect(cloud.calls.at(-1)!.body).toContain('<Part><PartNumber>2</PartNumber><ETag>"2"</ETag></Part>');
    broken = true;
    await expect(s3Upload('aws', 'acme-parts', 'big.dump', path, cut)).rejects.toThrow('no s3:PutObject');
    expect(cloud.calls.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(cloud.calls.at(-1)!.url.searchParams.get('uploadId')).toBe('up-1');
  });

  it('refuses names that are no bucket, account or container', () => {
    expect(targetSchemaFor('s3').safeParse({ bucket: 'Acme_Backups' }).success).toBe(false);
    expect(targetSchemaFor('azblob').safeParse({ account: 'acme.evil', container: 'backups' }).success).toBe(false);
    expect(targetSchemaFor('azblob').safeParse({ account: 'acmestore', container: 'a--b' }).success).toBe(false);
    expect(targetPlace('azblob', { account: 'acmestore', container: 'backups', prefix: 'wizmoni' })).toBe('acmestore/backups/wizmoni');
    expect(TARGET_CLOUD).toMatchObject({ gcs: 'gcp', s3: 'aws', azblob: 'azure', local: null, sftp: null });
  });
});

describe('Azure Blob Storage as a target', () => {
  it('signs in for storage, sends an MD5 Azure checks, and reads its listing', async () => {
    const target: TargetRecord = { id: 't2', kind: 'azblob', name: 'Offsite', config: targetSchemaFor('azblob').parse({ account: 'acmestore', container: 'backups' }), credentialId: 'azure', secret: {} };
    const stored = new Map<string, string>();
    answer = (call) => {
      expect(call.url.host).toBe('acmestore.blob.core.windows.net');
      expect(call.headers.get('authorization')).toBe('Bearer token for https://storage.azure.com/.default');
      expect(call.headers.get('x-ms-version')).toBeTruthy();
      const key = decodeURIComponent(call.url.pathname.replace(/^\/backups\/?/, ''));
      if (call.method === 'PUT') {
        expect(call.headers.get('x-ms-blob-type')).toBe('BlockBlob');
        expect(call.headers.get('content-md5')).toBe(createHash('md5').update(call.body).digest('base64'));
        stored.set(key, call.body);
        return { status: 201 };
      }
      if (call.method === 'DELETE') return stored.delete(key) ? { status: 202 } : undefined;
      return { xml: `\uFEFF<?xml version="1.0"?><EnumerationResults><Blobs>${[...stored].filter(([name]) => name.startsWith(call.url.searchParams.get('prefix') ?? '')).map(([name, text]) => `<Blob><Name>${name}</Name><Properties><Content-Length>${Buffer.byteLength(text)}</Content-Length></Properties></Blob>`).join('')}</Blobs><NextMarker /></EnumerationResults>` };
    };
    const manifest = await staged();
    const delivered = await deliver(target, dir, 'shop/orders/1', manifest);
    expect(delivered).toMatchObject({ location: 'https://acmestore.blob.core.windows.net/backups/wizmoni/shop/orders/1', verified: true });
    expect(await verifyDestination(target, delivered, manifest)).toBeNull();
    await removeDestination(target, delivered);
    expect(stored.size).toBe(0);
  });

  it('passes on what Azure says when it refuses', async () => {
    const target: TargetRecord = { id: 't2', kind: 'azblob', name: 'Offsite', config: { account: 'acmestore', container: 'backups', prefix: '', encrypt: false }, credentialId: 'azure', secret: {} };
    answer = () => ({ status: 403, xml: '<?xml version="1.0"?><Error><Code>AuthorizationPermissionMismatch</Code><Message>This request is not authorized to perform this operation using this permission.\nRequestId:1</Message></Error>', headers: { 'x-ms-error-code': 'AuthorizationPermissionMismatch' } });
    await expect(deliver(target, dir, 'x', await staged())).rejects.toThrow('AuthorizationPermissionMismatch: This request is not authorized');
  });
});

const xml = (action: string, body: string) => ({ xml: `<${action}Response><${action}Result>${body}</${action}Result></${action}Response>` });
const host = (kind: Parameters<typeof hostOf>[0], config: object): HostTarget => hostOf(kind, config);

describe('snapshots the clouds take', () => {
  it('copies every EBS volume of an EC2 instance at one moment and waits for them', async () => {
    let asked = 0;
    answer = (call) => {
      if (call.action === 'DescribeInstances') return { xml: '<DescribeInstancesResponse><reservationSet><item><instancesSet><item><instanceId>i-0abc12345678</instanceId><placement><availabilityZone>eu-central-1a</availabilityZone></placement><blockDeviceMapping><item><deviceName>/dev/xvda</deviceName><ebs><volumeId>vol-1</volumeId></ebs></item><item><deviceName>/dev/sdf</deviceName><ebs><volumeId>vol-2</volumeId></ebs></item></blockDeviceMapping></item></instancesSet></item></reservationSet></DescribeInstancesResponse>' };
      if (call.action === 'CreateSnapshots') return { xml: '<CreateSnapshotsResponse><snapshotSet><item><snapshotId>snap-1</snapshotId></item><item><snapshotId>snap-2</snapshotId></item></snapshotSet></CreateSnapshotsResponse>' };
      if (call.action === 'DescribeVolumes') return { xml: '<DescribeVolumesResponse><volumeSet><item><volumeId>vol-1</volumeId><size>30</size></item><item><volumeId>vol-2</volumeId><size>200</size></item></volumeSet></DescribeVolumesResponse>' };
      asked += 1;
      return { xml: '<DescribeSnapshotsResponse><snapshotSet><item><snapshotId>snap-1</snapshotId><volumeId>vol-1</volumeId><status>completed</status><fullSnapshotSizeInBytes>1024</fullSnapshotSizeInBytes></item><item><snapshotId>snap-2</snapshotId><volumeId>vol-2</volumeId><status>completed</status></item></snapshotSet></DescribeSnapshotsResponse>' };
    };
    const vm = host('nats', { host: 'aws_ec2', aws: { ...aws, name: 'i-0abc12345678' } });
    const made = await takeSnapshots('aws', vm, order);
    expect(made.map((item) => [item.name, item.bytes, item.location])).toEqual([
      ['/dev/xvda · vol-1', 1024, 'arn:aws:ec2:eu-central-1::snapshot/snap-1'],
      ['/dev/sdf · vol-2', null, 'arn:aws:ec2:eu-central-1::snapshot/snap-2'],
    ]);
    expect(made[1].restoreCommand).toContain('aws ec2 create-volume --region eu-central-1 --availability-zone eu-central-1a --snapshot-id snap-2');
    expect(asked).toBe(1);
    const [create] = cloud.of('CreateSnapshots');
    expect(create.form.get('InstanceSpecification.InstanceId')).toBe('i-0abc12345678');
    expect(create.form.get('TagSpecification.1.Tag.2.Value')).toBe('pol1');
    expect((await snapshotScope('aws', vm)).items).toEqual([{ name: '/dev/xvda · vol-1', bytes: 30 * 1024 ** 3 }, { name: '/dev/sdf · vol-2', bytes: 200 * 1024 ** 3 }]);
  });

  it('copies an RDS instance, and a cluster through its own call', async () => {
    let cluster = false;
    answer = (call) => {
      const id = call.form.get('DBSnapshotIdentifier') ?? call.form.get('DBClusterSnapshotIdentifier');
      switch (call.action) {
        case 'DescribeDBClusters':
          return cluster ? xml(call.action, '<DBClusters><DBCluster><DBClusterIdentifier>orders</DBClusterIdentifier><Engine>aurora-postgresql</Engine></DBCluster></DBClusters>') : { status: 404, xml: '<ErrorResponse><Error><Code>DBClusterNotFoundFault</Code><Message>none</Message></Error></ErrorResponse>' };
        case 'DescribeDBInstances':
          return xml(call.action, '<DBInstances><DBInstance><DBInstanceIdentifier>orders</DBInstanceIdentifier><DBInstanceClass>db.r6g.large</DBInstanceClass><AllocatedStorage>100</AllocatedStorage></DBInstance></DBInstances>');
        case 'DescribeDBSnapshots':
          return xml(call.action, `<DBSnapshots><DBSnapshot><Status>available</Status><DBSnapshotArn>arn:aws:rds:eu-central-1:123456789012:snapshot:${id}</DBSnapshotArn></DBSnapshot></DBSnapshots>`);
        case 'DescribeDBClusterSnapshots':
          return xml(call.action, `<DBClusterSnapshots><DBClusterSnapshot><Status>available</Status><DBClusterSnapshotArn>arn:aws:rds:eu-central-1:123456789012:cluster-snapshot:${id}</DBClusterSnapshotArn></DBClusterSnapshot></DBClusterSnapshots>`);
        default:
          return xml(call.action, '');
      }
    };
    const database = host('postgres', { host: 'aws_rds', aws: { ...aws, name: 'orders' } });
    const [one] = await takeSnapshots('aws', database, order);
    expect(one.location).toBe('arn:aws:rds:eu-central-1:123456789012:snapshot:wizmoni-orders-db-20260105t101500z');
    expect(one.restoreCommand).toContain('--db-snapshot-identifier wizmoni-orders-db-20260105t101500z');
    expect(await snapshotScope('aws', database)).toEqual({ sizes: 'storage', items: [{ name: 'orders', bytes: 100 * 1024 ** 3 }] });
    cluster = true;
    const [whole] = await takeSnapshots('aws', database, order);
    expect(whole.location).toContain(':cluster-snapshot:');
    expect(whole.restoreCommand).toContain('aws rds create-db-instance');
    expect((await snapshotScope('aws', database)).sizes).toBe('none');
    await dropSnapshot('aws', one.location);
    await dropSnapshot('aws', whole.location);
    expect(cloud.of('DeleteDBSnapshot')[0].form.get('DBSnapshotIdentifier')).toBe('wizmoni-orders-db-20260105t101500z');
    expect(cloud.of('DeleteDBClusterSnapshot')).toHaveLength(1);
  });

  it('says so when a snapshot fails instead of waiting for it', async () => {
    answer = (call) => {
      if (call.action === 'DescribeReplicationGroups') return xml(call.action, '<ReplicationGroups><ReplicationGroup><ReplicationGroupId>failing-cart</ReplicationGroupId><Status>available</Status></ReplicationGroup></ReplicationGroups>');
      if (call.action === 'DescribeSnapshots') return xml(call.action, '<Snapshots><Snapshot><SnapshotStatus>failed</SnapshotStatus></Snapshot></Snapshots>');
      return xml(call.action, '');
    };
    await expect(takeSnapshots('aws', host('redis', { platform: 'aws_elasticache', aws: { ...aws, name: 'failing-cart' } }), order)).rejects.toThrow('ended with "failed"');
    expect(cloud.of('CreateSnapshot')[0].form.get('ReplicationGroupId')).toBe('failing-cart');
  });

  it('copies the disks of an Azure machine and a PostgreSQL server', async () => {
    const base = `/subscriptions/${AZURE.subscription}/resourceGroups/shop-rg/providers`;
    answer = (call) => {
      if (call.method === 'PUT' || call.method === 'DELETE') return { status: 202, json: {} };
      if (call.url.pathname.includes('/virtualMachines/')) return { json: { location: 'westeurope', properties: { storageProfile: { osDisk: { name: 'os', diskSizeGB: 32, managedDisk: { id: `${base}/Microsoft.Compute/disks/os` } }, dataDisks: [{ lun: 0, name: 'data', diskSizeGB: 256, managedDisk: { id: `${base}/Microsoft.Compute/disks/data` } }] } } } };
      if (call.url.pathname.includes('/snapshots/')) return { json: { properties: { provisioningState: 'Succeeded', completionPercent: 100 } } };
      if (call.url.pathname.includes('/backups/')) return { json: { properties: { completedTime: '2026-01-05T10:20:00Z' } } };
      return undefined;
    };
    const machine = host('machine', { host: 'azure_vm', azure: { ...azure, name: 'worker-1' } });
    const made = await takeSnapshots('azure', machine, order);
    expect(made.map((item) => item.location)).toEqual([`${base}/Microsoft.Compute/snapshots/wizmoni-orders-db-os-20260105t101500z`, `${base}/Microsoft.Compute/snapshots/wizmoni-orders-db-data-20260105t101500z`]);
    const put = cloud.calls.find((call) => call.method === 'PUT')!;
    expect(put.json).toMatchObject({ location: 'westeurope', properties: { incremental: true, creationData: { createOption: 'Copy', sourceResourceId: `${base}/Microsoft.Compute/disks/os` } } });
    expect((await snapshotScope('azure', machine)).items.map((item) => item.name)).toEqual(['os', 'data']);
    const [server] = await takeSnapshots('azure', host('postgres', { host: 'azure_postgres', azure: { ...azure, name: 'orders' } }), order);
    expect(server.location).toBe(`${base}/Microsoft.DBforPostgreSQL/flexibleServers/orders/backups/wizmoni-20260105t101500z`);
    expect(server.restoreCommand).toContain('--restore-time 2026-01-05T10:20:00Z');
    for (const item of [...made, server]) await dropSnapshot('azure', item.location);
    expect(cloud.calls.filter((call) => call.method === 'DELETE').map((call) => call.url.searchParams.get('api-version'))).toHaveLength(3);
  });

  it('starts a Cloud SQL backup, follows its operation and can delete it', async () => {
    answer = (call) => {
      if (call.method === 'POST') return { json: { name: 'op-1', status: 'PENDING' } };
      if (call.method === 'DELETE') return { json: {} };
      if (call.url.pathname.endsWith('/operations/op-1')) return { json: { status: 'DONE', backupContext: { backupId: '1700000000001' } } };
      if (call.url.pathname.includes('/backupRuns/')) return { json: { maxChargeableBytes: '2048' } };
      return { json: { settings: { dataDiskSizeGb: '50' } } };
    };
    const sql = host('postgres', { host: 'cloud_sql', cloudSql: { project: 'acme-shop', instance: 'orders' } });
    const [made] = await takeSnapshots('gcp', sql, order);
    expect(made).toMatchObject({ bytes: 2048, location: 'projects/acme-shop/instances/orders/backupRuns/1700000000001' });
    expect(made.restoreCommand).toContain('gcloud sql backups restore 1700000000001');
    expect(await snapshotScope('gcp', sql)).toEqual({ sizes: 'storage', items: [{ name: 'orders', bytes: 50 * 1024 ** 3 }] });
    await dropSnapshot('gcp', made.location);
    expect(cloud.calls.at(-1)).toMatchObject({ method: 'DELETE' });
  });

  it('deletes only what is a snapshot by its address', async () => {
    expect(readSnapshot('arn:aws:rds:eu-central-1:123456789012:db:orders')).toBeNull();
    expect(readSnapshot(`/subscriptions/x/resourceGroups/g/providers/Microsoft.Compute/disks/os`)).toBeNull();
    expect(readSnapshot('arn:aws:elasticache:eu-central-1:123456789012:serverlesscachesnapshot:cart-1')).toEqual({ type: 'cache_serverless', region: 'eu-central-1', id: 'cart-1' });
    await expect(dropSnapshot('aws', 'projects/acme-shop/instances/orders')).rejects.toThrow('is not the address of a snapshot');
    expect(cloud.calls).toHaveLength(0);
  });
});
