import { shareFromPct } from '@/core/aws/ecs';
import type { DatabaseUsage } from '@/core/aws/rds';
import { instanceTypeOf, NO_DATABASE_USAGE, rdsDatabase, rdsInstance } from '@/core/aws/rds';
import type { XmlElement } from '@/core/aws/xml';
import { xmlList, xmlText, xmlTrue } from '@/core/aws/xml';
import { databasePlatform } from '@/core/postgres/managed';
import type { AwsTarget } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { cachedFor } from '@/services/platforms/cached';
import type { AwsPlace } from './client';
import { awsQuery, inRegion, namedList } from './client';
import { instanceSize } from './ec2';
import { placeOf } from './ecs';
import type { AwsMetric } from './metrics';
import { AWS_METRICS_TTL_MS, awsLatest } from './metrics';
import { AwsError } from './send';

const MEMBERS_MEASURED = 5;
const NO_SIZE = { cores: null, memory: null };

export interface RdsFound {
  instances: XmlElement[];
  cluster: XmlElement | null;
}

const missing = (error: unknown): boolean => error instanceof AwsError && /NotFound/.test(error.code);

async function clusterNamed(place: AwsPlace, name: string): Promise<XmlElement | null> {
  try {
    return xmlList(await awsQuery(place, 'rds', 'DescribeDBClusters', { DBClusterIdentifier: name }), 'DBClusters')[0] ?? null;
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

const writer = (cluster: XmlElement): string => xmlText(xmlList(cluster, 'DBClusterMembers').find((member) => xmlTrue(member, 'IsClusterWriter')), 'DBInstanceIdentifier');

/** A database instance by its name, or a cluster with its members, the writer first. */
export async function rdsNamed(place: AwsPlace, name: string): Promise<RdsFound> {
  const cluster = await clusterNamed(place, name);
  if (cluster) {
    const found = xmlList(await awsQuery(place, 'rds', 'DescribeDBInstances', { Filters: namedList('Filter', [{ Name: 'db-cluster-id', Values: namedList('Value', [name]) }]) }), 'DBInstances');
    const first = writer(cluster);
    return { cluster, instances: found.sort((a, b) => Number(xmlText(b, 'DBInstanceIdentifier') === first) - Number(xmlText(a, 'DBInstanceIdentifier') === first)) };
  }
  try {
    return { cluster: null, instances: xmlList(await awsQuery(place, 'rds', 'DescribeDBInstances', { DBInstanceIdentifier: name }), 'DBInstances') };
  } catch (error) {
    if (missing(error)) throw new Error(`There is no RDS database instance or cluster "${name}"${inRegion(place)}.`, { cause: error });
    throw error;
  }
}

const rds = (name: string, dims: Record<string, string>): AwsMetric => ({ namespace: 'AWS/RDS', name, stat: 'Average', dims });

async function usageOf(place: AwsPlace, instance: XmlElement, cluster: string | null): Promise<DatabaseUsage> {
  const dims = { DBInstanceIdentifier: xmlText(instance, 'DBInstanceIdentifier') };
  const aurora = xmlText(instance, 'Engine').startsWith('aurora');
  const serverless = xmlText(instance, 'DBInstanceClass') === 'db.serverless';
  const metrics: Partial<Record<keyof DatabaseUsage, AwsMetric>> = {
    cpu: rds('CPUUtilization', dims),
    freeMemory: rds('FreeableMemory', dims),
    ...(aurora ? {} : { freeStorage: rds('FreeStorageSpace', dims) }),
    ...(aurora && cluster ? { volumeUsed: rds('VolumeBytesUsed', { DBClusterIdentifier: cluster }) } : {}),
    ...(serverless ? { capacity: rds('ServerlessDatabaseCapacity', dims) } : {}),
  };
  const found = { ...NO_DATABASE_USAGE, ...(await awsLatest(place, metrics as Record<keyof DatabaseUsage, AwsMetric>, { minutes: 16 })) };
  return { ...found, cpu: shareFromPct(found.cpu) };
}

export async function rdsInfo(credentialId: string | null, target: AwsTarget): Promise<PlatformInfo> {
  const place = placeOf(credentialId, target);
  const { instances, cluster } = await rdsNamed(place, target.name);
  if (!instances.length) throw new Error(`The RDS cluster "${target.name}" has no instance.`);
  const read = await Promise.all(
    instances.map(async (instance, index) => {
      const name = xmlText(instance, 'DBInstanceIdentifier');
      const type = instanceTypeOf(xmlText(instance, 'DBInstanceClass'));
      const [size, usage] = await Promise.all([
        type ? instanceSize(place, type).catch(() => NO_SIZE) : NO_SIZE,
        index < MEMBERS_MEASURED ? cachedFor(`aws:usage:rds:${credentialId}:${place.region}:${name}`, AWS_METRICS_TTL_MS, () => usageOf(place, instance, cluster ? target.name : null)).catch(() => NO_DATABASE_USAGE) : NO_DATABASE_USAGE,
      ]);
      return { instance, usage, row: rdsInstance(instance, size, usage, cluster ? (index === 0 ? 'writer' : 'reader') : '') };
    }),
  );
  return databasePlatform(rdsDatabase(read[0].instance, read[0].usage, cluster), read.map((item) => item.row));
}
