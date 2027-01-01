import type { CloudSqlInstance, CloudSqlUsage } from '@/core/gcp/cloud-sql';
import { cloudSqlDatabase, cloudSqlInstance, NO_CLOUD_SQL_USAGE } from '@/core/gcp/cloud-sql';
import type { MonitoringSeriesList } from '@/core/metrics/monitoring-series';
import { maxNewest } from '@/core/metrics/monitoring-series';
import { databasePlatform } from '@/core/postgres/managed';
import type { CloudSqlTarget } from '@/core/resources/kinds';
import type { PlatformInfo } from '@/core/workers/derive';
import { cachedFor } from '@/services/platforms/cached';
import { gcpFetch } from './auth';
import { GCP_METRICS_TTL_MS } from './machine';
import { query } from './monitoring';

const BASE = 'https://sqladmin.googleapis.com/v1';

export const cloudSqlPath = (target: CloudSqlTarget): string => `${BASE}/projects/${encodeURIComponent(target.project)}/instances/${encodeURIComponent(target.instance)}`;

export function cloudSql(credentialId: string | null, target: CloudSqlTarget): Promise<CloudSqlInstance> {
  return gcpFetch<CloudSqlInstance>(credentialId, cloudSqlPath(target), { quotaProject: target.project });
}

const METRICS: Record<keyof CloudSqlUsage, string> = {
  cpu: 'cpu/utilization',
  cores: 'cpu/reserved_cores',
  memoryUsed: 'memory/usage',
  memory: 'memory/quota',
  diskUsed: 'disk/bytes_used',
  disk: 'disk/quota',
};

async function usageOf(credentialId: string | null, target: CloudSqlTarget): Promise<CloudSqlUsage> {
  const where = `resource.type="cloudsql_database" AND resource.labels.database_id="${target.project}:${target.instance}"`;
  const read = async (name: keyof CloudSqlUsage) => maxNewest(await query<MonitoringSeriesList>(credentialId, target.project, `metric.type="cloudsql.googleapis.com/database/${METRICS[name]}" AND ${where}`, 'ALIGN_MEAN'));
  const cpu = await read('cpu');
  const rest = await Promise.all((['cores', 'memoryUsed', 'memory', 'diskUsed', 'disk'] as const).map(async (name) => [name, await read(name).catch(() => null)] as const));
  return { ...NO_CLOUD_SQL_USAGE, cpu, ...Object.fromEntries(rest) };
}

export async function cloudSqlInfo(credentialId: string | null, target: CloudSqlTarget): Promise<PlatformInfo> {
  const [instance, usage] = await Promise.all([cloudSql(credentialId, target), cachedFor(`gcp:usage:sql:${credentialId}:${target.project}:${target.instance}`, GCP_METRICS_TTL_MS, () => usageOf(credentialId, target)).catch(() => NO_CLOUD_SQL_USAGE)]);
  return databasePlatform(cloudSqlDatabase(instance, usage), [cloudSqlInstance(instance, usage)]);
}
