import { readArn } from '../aws/places';
import { shellQuote } from '../backups/formats';

/** A snapshot by the address its cloud knows it under; which one says how it is removed. */
export type SnapshotRef =
  | { type: 'ebs' | 'rds' | 'rds_cluster' | 'cache' | 'cache_serverless'; region: string; id: string }
  | { type: 'azure_disk' | 'azure_postgres'; id: string }
  | { type: 'cloud_sql'; project: string; instance: string; id: string };

const ARN_KINDS: readonly (readonly [service: string, prefix: string, type: Extract<SnapshotRef, { region: string }>['type']])[] = [
  ['ec2', 'snapshot/', 'ebs'],
  ['rds', 'snapshot:', 'rds'],
  ['rds', 'cluster-snapshot:', 'rds_cluster'],
  ['elasticache', 'snapshot:', 'cache'],
  ['elasticache', 'serverlesscachesnapshot:', 'cache_serverless'],
];

export function readSnapshot(location: string): SnapshotRef | null {
  const arn = readArn(location);
  if (arn) {
    const kind = ARN_KINDS.find(([service, prefix]) => arn.service === service && arn.resource.startsWith(prefix));
    return kind ? { type: kind[2], region: arn.region, id: arn.resource.slice(kind[1].length) } : null;
  }
  if (/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.Compute\/snapshots\/[^/]+$/i.test(location)) return { type: 'azure_disk', id: location };
  if (/^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.DBforPostgreSQL\/flexibleServers\/[^/]+\/backups\/[^/]+$/i.test(location)) return { type: 'azure_postgres', id: location };
  const sql = /^projects\/([^/]+)\/instances\/([^/]+)\/backupRuns\/(\d+)$/.exec(location);
  return sql ? { type: 'cloud_sql', project: sql[1], instance: sql[2], id: sql[3] } : null;
}

const lines = (...all: string[]): string => all.join('\n');
const q = shellQuote;

export const restoreVolume = (region: string, zone: string, snapshot: string, device: string): string =>
  lines(`# Makes a disk from the snapshot; attach it to an instance in the same zone${device ? ` (it was ${device})` : ''}.`, `aws ec2 create-volume --region ${q(region)} --availability-zone ${q(zone)} --snapshot-id ${q(snapshot)}`);

export const restoreRds = (region: string, name: string, snapshot: string): string => `aws rds restore-db-instance-from-db-snapshot --region ${q(region)} --db-instance-identifier ${q(`${name}-restored`)} --db-snapshot-identifier ${q(snapshot)}`;

export const restoreRdsCluster = (input: { region: string; name: string; snapshot: string; engine: string; instanceClass: string }): string => {
  const { region, name, snapshot, engine, instanceClass } = input;
  const cluster = q(`${name}-restored`);
  const restore = `aws rds restore-db-cluster-from-snapshot --region ${q(region)} --db-cluster-identifier ${cluster} --snapshot-identifier ${q(snapshot)} --engine ${q(engine)}`;
  if (!engine.startsWith('aurora')) return instanceClass ? `${restore} --db-cluster-instance-class ${q(instanceClass)}` : restore;
  return lines(restore, '# The cluster holds the data; an instance in it answers the queries.', `aws rds create-db-instance --region ${q(region)} --db-instance-identifier ${q(`${name}-restored-1`)} --db-cluster-identifier ${cluster} --engine ${q(engine)} --db-instance-class ${q(instanceClass || 'db.r6g.large')}`);
};

export const restoreCache = (region: string, name: string, snapshot: string): string => `aws elasticache create-replication-group --region ${q(region)} --replication-group-id ${q(`${name}-restored`.slice(0, 40))} --replication-group-description restored --snapshot-name ${q(snapshot)}`;

export const restoreServerlessCache = (region: string, name: string, arn: string, engine: string): string => `aws elasticache create-serverless-cache --region ${q(region)} --serverless-cache-name ${q(`${name}-restored`.slice(0, 40))} --engine ${q(engine)} --snapshot-arns-to-restore ${q(arn)}`;

export const restoreAzureDisk = (group: string, disk: string, snapshot: string): string => lines('# Makes a disk from the snapshot; attach it to a machine or swap the OS disk with it.', `az disk create --resource-group ${q(group)} --name ${q(`${disk}-restored`)} --source ${q(snapshot)}`);

export const restoreAzurePostgres = (group: string, server: string, at: string): string => lines('# Makes a new server as it was when the backup was complete.', `az postgres flexible-server restore --resource-group ${q(group)} --name ${q(`${server}-restored`)} --source-server ${q(server)} --restore-time ${q(at)}`);

export const restoreCloudSql = (project: string, instance: string, id: string): string => lines('# This replaces all data in the instance named after --restore-instance.', `gcloud sql backups restore ${q(id)} --backup-instance=${q(instance)} --restore-instance=${q(instance)} --project=${q(project)}`);
