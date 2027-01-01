import { awsPartition } from '@/core/aws/places';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlNumber, xmlText } from '@/core/aws/xml';
import { AZURE_API, azureId, readAzureId } from '@/core/azure/places';
import { gceName } from '@/core/backups/types';
import { readSnapshot, restoreAzureDisk, restoreAzurePostgres, restoreCache, restoreCloudSql, restoreRds, restoreRdsCluster, restoreServerlessCache, restoreVolume } from '@/core/cloud/snapshots';
import type { HostTarget } from '@/core/hosts/target';
import type { AwsTarget, AzureTarget, CloudSqlTarget } from '@/core/resources/kinds';
import type { AwsPlace } from '@/services/aws/client';
import { awsQuery, namedList } from '@/services/aws/client';
import { ec2Instance } from '@/services/aws/ec2';
import { elasticacheInstance } from '@/services/aws/elasticache';
import { rdsNamed } from '@/services/aws/rds';
import { azureCall, azureChange } from '@/services/azure/client';
import { flexibleServer } from '@/services/azure/postgres';
import { azureVm } from '@/services/azure/vm';
import { gcpFetch } from '@/services/gcp/auth';
import { cloudSql, cloudSqlPath } from '@/services/gcp/cloud-sql';

export interface CloudSnapshot {
  /** What was copied: a disk, a database, a cache. */
  name: string;
  bytes: number | null;
  location: string;
  restoreCommand: string;
}

export interface SnapshotOrder {
  resource: string;
  stamp: string;
  policy: string;
}

const GIB = 1024 ** 3;
const FIRST_MS = 3_000;
const SLOWEST_MS = 20_000;
const DEADLINE_MS = 6 * 60 * 60_000;

/** Ask until the cloud says it is done; a snapshot that fails throws out of `done`. */
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  const deadline = Date.now() + DEADLINE_MS;
  for (let wait = FIRST_MS; ; wait = Math.min(SLOWEST_MS, wait * 1.6)) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > deadline) throw new Error(`${what} did not finish in 6 hours; the cloud may still be working on it.`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

const tagsOf = (order: SnapshotOrder, name: string) => [
  { Key: 'Name', Value: name },
  { Key: 'wizmoni-policy', Value: order.policy },
];

const settled = (state: string, ready: string, what: string): boolean => {
  if (state === ready) return true;
  if (/fail|error/i.test(state)) throw new Error(`${what} ended with "${state}".`);
  return false;
};

function devicesOf(instance: XmlElement): Map<string, string> {
  return new Map(xmlList(instance, 'blockDeviceMapping').map((item) => [xmlText(item, 'ebs', 'volumeId'), xmlText(item, 'deviceName')]));
}

async function ebsSnapshots(place: AwsPlace, target: AwsTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const instance = await ec2Instance(place, target);
  const devices = devicesOf(instance);
  const zone = xmlText(instance, 'placement', 'availabilityZone');
  const name = gceName('wizmoni', order.resource, order.stamp);
  const started = await awsQuery(place, 'ec2', 'CreateSnapshots', {
    InstanceSpecification: { InstanceId: xmlText(instance, 'instanceId') },
    Description: name,
    TagSpecification: [{ ResourceType: 'snapshot', Tag: tagsOf(order, name) }],
  }, 60_000);
  const ids = xmlList(started, 'snapshotSet').map((item) => xmlText(item, 'snapshotId'));
  if (!ids.length) throw new Error('EC2 took no snapshot: the instance has no EBS volumes.');
  const done = await until(
    async () => xmlList(await awsQuery(place, 'ec2', 'DescribeSnapshots', { SnapshotId: ids }), 'snapshotSet'),
    (found) => found.length === ids.length && found.every((item) => settled(xmlText(item, 'status'), 'completed', `The snapshot ${xmlText(item, 'snapshotId')}`)),
    'The EBS snapshots',
  );
  return done.map((item) => {
    const id = xmlText(item, 'snapshotId');
    const volume = xmlText(item, 'volumeId');
    const device = devices.get(volume) ?? '';
    return {
      name: [device, volume].filter(Boolean).join(' · '),
      bytes: xmlNumber(item, 'fullSnapshotSizeInBytes'),
      location: `arn:${awsPartition(place.region)}:ec2:${place.region}::snapshot/${id}`,
      restoreCommand: restoreVolume(place.region, zone, id, device),
    };
  });
}

async function rdsSnapshot(place: AwsPlace, target: AwsTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const { cluster, instances } = await rdsNamed(place, target.name);
  const name = gceName('wizmoni', order.resource, order.stamp);
  const Tags = namedList('Tag', tagsOf(order, name));
  if (cluster) {
    await awsQuery(place, 'rds', 'CreateDBClusterSnapshot', { DBClusterSnapshotIdentifier: name, DBClusterIdentifier: target.name, Tags });
    const done = await until(
      async () => xmlList(await awsQuery(place, 'rds', 'DescribeDBClusterSnapshots', { DBClusterSnapshotIdentifier: name }), 'DBClusterSnapshots')[0],
      (found) => settled(xmlText(found, 'Status'), 'available', 'The cluster snapshot'),
      'The cluster snapshot',
    );
    const instanceClass = xmlText(cluster, 'DBClusterInstanceClass') || xmlText(instances[0], 'DBInstanceClass');
    return [{ name: target.name, bytes: null, location: xmlText(done, 'DBClusterSnapshotArn'), restoreCommand: restoreRdsCluster({ region: place.region, name: target.name, snapshot: name, engine: xmlText(cluster, 'Engine'), instanceClass }) }];
  }
  await awsQuery(place, 'rds', 'CreateDBSnapshot', { DBSnapshotIdentifier: name, DBInstanceIdentifier: target.name, Tags });
  const done = await until(
    async () => xmlList(await awsQuery(place, 'rds', 'DescribeDBSnapshots', { DBSnapshotIdentifier: name }), 'DBSnapshots')[0],
    (found) => settled(xmlText(found, 'Status'), 'available', 'The database snapshot'),
    'The database snapshot',
  );
  return [{ name: target.name, bytes: xmlNumber(done, 'FullSnapshotSizeInBytes'), location: xmlText(done, 'DBSnapshotArn'), restoreCommand: restoreRds(place.region, target.name, name) }];
}

async function cacheSnapshot(place: AwsPlace, target: AwsTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const { kind } = await elasticacheInstance(place.credentialId, target);
  const name = gceName('wizmoni', order.resource, order.stamp);
  const Tags = namedList('Tag', tagsOf(order, name));
  if (kind === 'serverless') {
    const started = await awsQuery(place, 'elasticache', 'CreateServerlessCacheSnapshot', { ServerlessCacheSnapshotName: name, ServerlessCacheName: target.name, Tags });
    const engine = xmlText(started, 'ServerlessCacheSnapshot', 'ServerlessCacheConfiguration', 'Engine') || 'redis';
    const done = await until(
      async () => xmlList(await awsQuery(place, 'elasticache', 'DescribeServerlessCacheSnapshots', { ServerlessCacheSnapshotName: name }), 'ServerlessCacheSnapshots')[0],
      (found) => settled(xmlText(found, 'Status'), 'available', 'The cache snapshot'),
      'The cache snapshot',
    );
    const arn = xmlText(done, 'ARN');
    return [{ name: target.name, bytes: xmlNumber(done, 'BytesUsedForCache'), location: arn, restoreCommand: restoreServerlessCache(place.region, target.name, arn, engine) }];
  }
  await awsQuery(place, 'elasticache', 'CreateSnapshot', { SnapshotName: name, ...(kind === 'group' ? { ReplicationGroupId: target.name } : { CacheClusterId: target.name }), Tags });
  const done = await until(
    async () => xmlList(await awsQuery(place, 'elasticache', 'DescribeSnapshots', { SnapshotName: name }), 'Snapshots')[0],
    (found) => settled(xmlText(found, 'SnapshotStatus'), 'available', 'The cache snapshot'),
    'The cache snapshot',
  );
  return [{ name: target.name, bytes: null, location: xmlText(done, 'ARN'), restoreCommand: restoreCache(place.region, target.name, name) }];
}

interface ManagedDisk {
  name: string;
  id: string;
  gib: number | null;
}

async function azureDisks(credentialId: string | null, target: AzureTarget): Promise<{ location: string; disks: ManagedDisk[] }> {
  const vm = await azureVm(credentialId, target);
  const { osDisk, dataDisks } = vm.properties?.storageProfile ?? {};
  const disks = [osDisk, ...(dataDisks ?? [])].flatMap((disk) => (disk?.managedDisk?.id ? [{ name: disk.name ?? readAzureId(disk.managedDisk.id)?.name ?? '', id: disk.managedDisk.id, gib: disk.diskSizeGB ?? null }] : []));
  return { location: vm.location ?? '', disks };
}

interface AzureSnapshot {
  id?: string;
  properties?: { provisioningState?: string; completionPercent?: number; diskSizeBytes?: number };
}

async function azureDiskSnapshots(credentialId: string | null, target: AzureTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const { location, disks } = await azureDisks(credentialId, target);
  if (!disks.length) throw new Error('The virtual machine has no managed disks to copy.');
  const group = azureId('vm', target).split('/providers/')[0];
  const made = disks.map((disk) => ({ disk, id: `${group}/providers/Microsoft.Compute/snapshots/${gceName('wizmoni', order.resource, disk.name, order.stamp)}` }));
  await Promise.all(
    made.map(({ disk, id }) =>
      azureChange(credentialId, id, { method: 'PUT', version: AZURE_API.disk, body: { location, tags: { 'wizmoni-policy': order.policy }, properties: { incremental: true, creationData: { createOption: 'Copy', sourceResourceId: disk.id } } } }),
    ),
  );
  return Promise.all(
    made.map(async ({ disk, id }) => {
      await until(
        () => azureCall<AzureSnapshot>(credentialId, id, { version: AZURE_API.disk }),
        (found) => settled(found.properties?.provisioningState ?? '', 'Succeeded', `The snapshot of ${disk.name}`) && (found.properties?.completionPercent ?? 100) >= 100,
        `The snapshot of ${disk.name}`,
      );
      return { name: disk.name, bytes: null, location: id, restoreCommand: restoreAzureDisk(target.group, disk.name, id) };
    }),
  );
}

async function azurePostgresBackup(credentialId: string | null, target: AzureTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const id = `${azureId('postgres', target)}/backups/${gceName('wizmoni', order.stamp)}`;
  await azureChange(credentialId, id, { method: 'PUT', version: AZURE_API.postgres });
  const done = await until(
    () => azureCall<{ properties?: { completedTime?: string } }>(credentialId, id, { version: AZURE_API.postgres }).catch((error: { status?: number }) => {
      if (error.status === 404) return {} as { properties?: { completedTime?: string } };
      throw error;
    }),
    (found) => Boolean(found.properties?.completedTime),
    'The backup of the server',
  );
  return [{ name: target.name, bytes: null, location: id, restoreCommand: restoreAzurePostgres(target.group, target.name, done.properties!.completedTime!) }];
}

interface SqlOperation {
  name?: string;
  status?: string;
  error?: { errors?: { code?: string; message?: string }[] };
  backupContext?: { backupId?: string };
}

async function cloudSqlBackup(credentialId: string | null, target: CloudSqlTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  const base = cloudSqlPath(target);
  const started = await gcpFetch<SqlOperation>(credentialId, `${base}/backupRuns`, { method: 'POST', body: { description: gceName('wizmoni', order.resource, order.stamp) }, quotaProject: target.project });
  const operation = `${base.split('/instances/')[0]}/operations/${encodeURIComponent(started.name ?? '')}`;
  const done = await until(
    () => gcpFetch<SqlOperation>(credentialId, operation, { quotaProject: target.project }),
    (found) => found.status === 'DONE',
    'The backup of the instance',
  );
  const [failed] = done.error?.errors ?? [];
  if (failed) throw new Error(failed.message || failed.code || 'Cloud SQL could not take the backup.');
  const id = done.backupContext?.backupId ?? started.backupContext?.backupId;
  if (!id) throw new Error('Cloud SQL finished the backup without saying which one it is.');
  const run = await gcpFetch<{ maxChargeableBytes?: string }>(credentialId, `${base}/backupRuns/${id}`, { quotaProject: target.project }).catch(() => null);
  return [{ name: target.instance, bytes: run?.maxChargeableBytes ? Number(run.maxChargeableBytes) : null, location: `projects/${target.project}/instances/${target.instance}/backupRuns/${id}`, restoreCommand: restoreCloudSql(target.project, target.instance, id) }];
}

const NOT_HERE = 'The cloud this resource runs on takes no snapshot of it.';

/** Let the cloud a resource runs on copy its data, and wait until the copy is whole. */
export function takeSnapshots(credentialId: string | null, host: HostTarget, order: SnapshotOrder): Promise<CloudSnapshot[]> {
  switch (host.type) {
    case 'aws_ec2':
      return ebsSnapshots({ credentialId, region: host.region }, host, order);
    case 'aws_rds':
      return rdsSnapshot({ credentialId, region: host.region }, host, order);
    case 'aws_elasticache':
      return cacheSnapshot({ credentialId, region: host.region }, host, order);
    case 'azure_vm':
      return azureDiskSnapshots(credentialId, host, order);
    case 'azure_postgres':
      return azurePostgresBackup(credentialId, host, order);
    case 'cloud_sql':
      return cloudSqlBackup(credentialId, host, order);
    default:
      throw new Error(NOT_HERE);
  }
}

export async function dropSnapshot(credentialId: string | null, location: string): Promise<void> {
  const found = readSnapshot(location);
  if (!found) throw new Error(`"${location}" is not the address of a snapshot.`);
  switch (found.type) {
    case 'ebs':
      await awsQuery({ credentialId, region: found.region }, 'ec2', 'DeleteSnapshot', { SnapshotId: found.id });
      return;
    case 'rds':
      await awsQuery({ credentialId, region: found.region }, 'rds', 'DeleteDBSnapshot', { DBSnapshotIdentifier: found.id });
      return;
    case 'rds_cluster':
      await awsQuery({ credentialId, region: found.region }, 'rds', 'DeleteDBClusterSnapshot', { DBClusterSnapshotIdentifier: found.id });
      return;
    case 'cache':
      await awsQuery({ credentialId, region: found.region }, 'elasticache', 'DeleteSnapshot', { SnapshotName: found.id });
      return;
    case 'cache_serverless':
      await awsQuery({ credentialId, region: found.region }, 'elasticache', 'DeleteServerlessCacheSnapshot', { ServerlessCacheSnapshotName: found.id });
      return;
    case 'azure_disk':
    case 'azure_postgres':
      await azureChange(credentialId, found.id, { method: 'DELETE', version: found.type === 'azure_disk' ? AZURE_API.disk : AZURE_API.postgres });
      return;
    case 'cloud_sql':
      await gcpFetch(credentialId, `${cloudSqlPath(found)}/backupRuns/${found.id}`, { method: 'DELETE', quotaProject: found.project });
  }
}

export interface SnapshotScope {
  items: { name: string; bytes: number | null }[];
  /** `disks`: the sizes are those of the disks; `storage`: of the storage a database has; `none`: the cloud does not say. */
  sizes: 'disks' | 'storage' | 'none';
}

/** What a snapshot would copy, read without taking one. */
export async function snapshotScope(credentialId: string | null, host: HostTarget): Promise<SnapshotScope> {
  switch (host.type) {
    case 'aws_ec2': {
      const place = { credentialId, region: host.region };
      const devices = devicesOf(await ec2Instance(place, host));
      const ids = [...devices.keys()].filter(Boolean);
      const volumes = ids.length ? xmlList(await awsQuery(place, 'ec2', 'DescribeVolumes', { VolumeId: ids }), 'volumeSet') : [];
      return { sizes: 'disks', items: volumes.map((volume) => ({ name: [devices.get(xmlText(volume, 'volumeId')), xmlText(volume, 'volumeId')].filter(Boolean).join(' · '), bytes: (xmlNumber(volume, 'size') ?? 0) * GIB || null })) };
    }
    case 'aws_rds': {
      const { cluster, instances } = await rdsNamed({ credentialId, region: host.region }, host.name);
      const gib = cluster && xmlText(cluster, 'Engine').startsWith('aurora') ? null : xmlNumber(cluster ?? instances[0], 'AllocatedStorage');
      return { sizes: gib === null ? 'none' : 'storage', items: [{ name: host.name, bytes: gib === null ? null : gib * GIB }] };
    }
    case 'aws_elasticache':
      await elasticacheInstance(credentialId, host);
      return { sizes: 'none', items: [{ name: host.name, bytes: null }] };
    case 'azure_vm': {
      const { disks } = await azureDisks(credentialId, host);
      return { sizes: 'disks', items: disks.map((disk) => ({ name: disk.name, bytes: disk.gib === null ? null : disk.gib * GIB })) };
    }
    case 'azure_postgres': {
      const gib = (await flexibleServer(credentialId, host)).properties?.storage?.storageSizeGB ?? null;
      return { sizes: gib === null ? 'none' : 'storage', items: [{ name: host.name, bytes: gib === null ? null : gib * GIB }] };
    }
    case 'cloud_sql': {
      const gib = Number((await cloudSql(credentialId, host)).settings?.dataDiskSizeGb);
      return { sizes: gib > 0 ? 'storage' : 'none', items: [{ name: host.instance, bytes: gib > 0 ? gib * GIB : null }] };
    }
    default:
      throw new Error(NOT_HERE);
  }
}
