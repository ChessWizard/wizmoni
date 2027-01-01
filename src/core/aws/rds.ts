import type { ManagedDatabase } from '../postgres/managed';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';
import type { InstanceSize } from './ec2';
import type { XmlElement } from './xml';
import { xmlList, xmlNumber, xmlText, xmlTexts, xmlTrue } from './xml';

export const GIB = 1024 ** 3;
const STARTING = new Set(['creating', 'starting', 'rebooting', 'upgrading']);
const ENDING = new Set(['stopping', 'deleting']);
const BROKEN = /^(?:failed|incompatible-|inaccessible-|restore-error|storage-full|insufficient-capacity|upgrade-failed)/;

export function rdsState(status: string): InstanceState {
  if (!status) return 'unknown';
  if (status === 'stopped') return 'stopped';
  if (STARTING.has(status)) return 'starting';
  if (ENDING.has(status)) return 'stopping';
  return BROKEN.test(status) ? 'failed' : 'running';
}

export interface DatabaseUsage {
  cpu: number | null;
  freeMemory: number | null;
  freeStorage: number | null;
  /** Aurora counts the volume of the whole cluster instead of free space. */
  volumeUsed: number | null;
  /** Capacity units of a serverless instance; one is 2 GiB of memory. */
  capacity: number | null;
}

export const NO_DATABASE_USAGE: DatabaseUsage = { cpu: null, freeMemory: null, freeStorage: null, volumeUsed: null, capacity: null };

const BYTES_PER_UNIT = 2 * GIB;

/** `db.m6g.large` is an `m6g.large`; a serverless instance has no size of its own. */
export function instanceTypeOf(databaseClass: string): string | null {
  const [, family, size] = /^db\.([a-z0-9-]+)\.([a-z0-9]+)/.exec(databaseClass) ?? [];
  return family && size ? `${family}.${size}` : null;
}

export function rdsInstance(instance: XmlElement, size: InstanceSize, usage: DatabaseUsage, role = ''): PlatformInstance {
  const memory = usage.capacity === null ? size.memory : usage.capacity * BYTES_PER_UNIT;
  const used = memory === null || usage.freeMemory === null ? null : Math.max(0, memory - usage.freeMemory);
  const status = xmlText(instance, 'DBInstanceStatus');
  const created = Date.parse(xmlText(instance, 'InstanceCreateTime'));
  return {
    ...EMPTY_INSTANCE,
    id: xmlText(instance, 'DbiResourceId') || xmlText(instance, 'DBInstanceIdentifier'),
    name: xmlText(instance, 'DBInstanceIdentifier'),
    state: rdsState(status),
    detail: [role, status === 'available' ? '' : status].filter(Boolean).join(' · '),
    startedAt: Number.isFinite(created) ? created : null,
    cores: usage.cpu === null || size.cores === null ? null : usage.cpu * size.cores,
    cpuLimit: size.cores,
    cpuShare: usage.cpu,
    memory: used,
    memoryLimit: memory,
    memoryShare: shareOf(used, memory),
    image: `${xmlText(instance, 'Engine')} ${xmlText(instance, 'EngineVersion')}`.trim(),
    address: xmlText(instance, 'Endpoint', 'Address'),
    ports: xmlText(instance, 'Endpoint', 'Port'),
    node: [xmlText(instance, 'DBInstanceClass'), xmlText(instance, 'AvailabilityZone')].filter(Boolean).join(' · '),
  };
}

const at = (value: string): number | null => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function pendingOf(element: XmlElement): string[] {
  const pending = element.PendingModifiedValues;
  return pending && typeof pending === 'object' && !Array.isArray(pending) ? Object.keys(pending).filter((name) => name !== 'MasterUserPassword') : [];
}

function endpointOf(address: string, port: string): string | null {
  return address ? `${address}:${port || '5432'}` : null;
}

/** A single RDS instance, or the writer of an Aurora or Multi-AZ cluster together with what the cluster says. */
export function rdsDatabase(instance: XmlElement, usage: DatabaseUsage, cluster: XmlElement | null): ManagedDatabase {
  const whole = cluster ?? instance;
  const status = cluster ? xmlText(cluster, 'Status') : xmlText(instance, 'DBInstanceStatus');
  const engine = xmlText(whole, 'Engine');
  const aurora = engine.startsWith('aurora');
  const allocated = xmlNumber(whole, 'AllocatedStorage');
  const most = xmlNumber(instance, 'MaxAllocatedStorage');
  const size = aurora || allocated === null ? null : allocated * GIB;
  const kept = xmlNumber(whole, 'BackupRetentionPeriod');
  const members = cluster ? xmlList(cluster, 'DBClusterMembers') : [];
  const latest = at(xmlText(whole, 'LatestRestorableTime'));
  return {
    provider: 'aws_rds',
    name: xmlText(whole, cluster ? 'DBClusterIdentifier' : 'DBInstanceIdentifier'),
    state: rdsState(status),
    stateText: status,
    message: xmlList(whole, 'StatusInfos').filter((item) => !xmlTrue(item, 'Normal')).map((item) => xmlText(item, 'Message') || xmlText(item, 'Status')).filter(Boolean).join(' '),
    engine,
    version: xmlText(whole, 'EngineVersion') || null,
    tier: xmlText(instance, 'DBInstanceClass') || null,
    endpoint: cluster ? endpointOf(xmlText(cluster, 'Endpoint'), xmlText(cluster, 'Port')) : endpointOf(xmlText(instance, 'Endpoint', 'Address'), xmlText(instance, 'Endpoint', 'Port')),
    readEndpoint: cluster ? endpointOf(xmlText(cluster, 'ReaderEndpoint'), xmlText(cluster, 'Port')) : null,
    highAvailability: cluster ? members.length > 1 : xmlTrue(instance, 'MultiAZ'),
    replicas: cluster ? Math.max(0, members.length - 1) : xmlTexts(instance, 'ReadReplicaDBInstanceIdentifiers').length,
    storage: { size, used: aurora ? usage.volumeUsed : size === null || usage.freeStorage === null ? null : Math.max(0, size - usage.freeStorage), most: most === null ? null : most * GIB, type: xmlText(whole, 'StorageType') || null, grows: aurora ? true : most !== null && most > (allocated ?? 0) },
    publicAccess: xmlText(instance, 'PubliclyAccessible') ? xmlTrue(instance, 'PubliclyAccessible') : null,
    openToAll: null,
    requiresTls: null,
    encrypted: xmlTrue(whole, 'StorageEncrypted'),
    deletionProtection: xmlTrue(whole, 'DeletionProtection'),
    backups: { enabled: kept === null ? null : kept > 0, keptDays: kept, restorableFrom: at(xmlText(whole, 'EarliestRestorableTime')), restorableUntil: latest },
    maintenance: { window: xmlText(whole, 'PreferredMaintenanceWindow') || null, pending: [...new Set([...pendingOf(instance), ...(cluster ? pendingOf(cluster) : [])])], start: null },
  };
}
