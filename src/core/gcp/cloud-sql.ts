import type { ManagedDatabase } from '../postgres/managed';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';

export interface CloudSqlInstance {
  name?: string;
  state?: string;
  databaseVersion?: string;
  databaseInstalledVersion?: string;
  region?: string;
  gceZone?: string;
  secondaryGceZone?: string;
  instanceType?: string;
  masterInstanceName?: string;
  replicaNames?: string[];
  nodeCount?: number;
  createTime?: string;
  connectionName?: string;
  dnsName?: string;
  suspensionReason?: string[];
  maintenanceVersion?: string;
  availableMaintenanceVersions?: string[];
  scheduledMaintenance?: { startTime?: string; canReschedule?: boolean };
  outOfDiskReport?: { sqlOutOfDiskState?: string };
  ipAddresses?: { type?: string; ipAddress?: string }[];
  settings?: {
    tier?: string;
    edition?: string;
    availabilityType?: string;
    activationPolicy?: string;
    dataDiskSizeGb?: string;
    dataDiskType?: string;
    storageAutoResize?: boolean;
    storageAutoResizeLimit?: string;
    deletionProtectionEnabled?: boolean;
    maintenanceWindow?: { day?: number; hour?: number };
    ipConfiguration?: { ipv4Enabled?: boolean; requireSsl?: boolean; sslMode?: string; privateNetwork?: string; authorizedNetworks?: { name?: string; value?: string; expirationTime?: string }[] };
    backupConfiguration?: { enabled?: boolean; pointInTimeRecoveryEnabled?: boolean; transactionLogRetentionDays?: number; backupRetentionSettings?: { retainedBackups?: number } };
  };
}

/** Shares are between 0 and 1; `memoryUsed` leaves the buffer and the page cache out. */
export interface CloudSqlUsage {
  cpu: number | null;
  cores: number | null;
  memoryUsed: number | null;
  memory: number | null;
  diskUsed: number | null;
  disk: number | null;
}

export const NO_CLOUD_SQL_USAGE: CloudSqlUsage = { cpu: null, cores: null, memoryUsed: null, memory: null, diskUsed: null, disk: null };

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const STATES: Record<string, InstanceState> = {
  RUNNABLE: 'running',
  ONLINE_MAINTENANCE: 'running',
  MAINTENANCE: 'starting',
  PENDING_CREATE: 'starting',
  PENDING_DELETE: 'stopping',
  REPAIRING: 'failed',
  SUSPENDED: 'stopped',
  FAILED: 'failed',
};

/** `POSTGRES_16` → `16`, `POSTGRES_9_6` → `9.6` */
export function cloudSqlVersion(value: string | undefined): string | null {
  const found = /^POSTGRES_(\d+(?:_\d+)?)/.exec(value ?? '');
  return found ? found[1].replace('_', '.') : (value ?? null);
}

/** What a tier's name tells of its size. Shared-core tiers have less than one core. */
export function tierSize(tier: string | undefined): { cores: number | null; memory: number | null } {
  const custom = /^db-custom-(?:[A-Z0-9]+-)?(\d+)-(\d+)$/i.exec(tier ?? '');
  if (custom) return { cores: Number(custom[1]), memory: Number(custom[2]) * MIB };
  const named = /^db-(?:perf-optimized-[A-Z0-9]+|c4a-highmem|memory-optimized-[A-Z0-9]+)-(\d+)$/i.exec(tier ?? '');
  return { cores: named ? Number(named[1]) : null, memory: null };
}

const coversEveryone = (range: string | undefined): boolean => /^(?:0\.0\.0\.0|::)\/0$/.test((range ?? '').trim());

function stateOf(instance: CloudSqlInstance): InstanceState {
  if (instance.settings?.activationPolicy === 'NEVER' && instance.state === 'RUNNABLE') return 'stopped';
  return STATES[instance.state ?? ''] ?? 'unknown';
}

function addressOf(instance: CloudSqlInstance): string | null {
  const known = instance.ipAddresses ?? [];
  return (known.find((item) => item.type === 'PRIVATE') ?? known.find((item) => item.type === 'PRIMARY'))?.ipAddress ?? instance.dnsName ?? null;
}

export function cloudSqlDatabase(instance: CloudSqlInstance, usage: CloudSqlUsage): ManagedDatabase {
  const settings = instance.settings ?? {};
  const network = settings.ipConfiguration;
  const backups = settings.backupConfiguration;
  const size = usage.disk ?? (Number(settings.dataDiskSizeGb) > 0 ? Number(settings.dataDiskSizeGb) * GIB : null);
  const limit = Number(settings.storageAutoResizeLimit);
  const window = settings.maintenanceWindow;
  const stopped = settings.activationPolicy === 'NEVER';
  const start = Date.parse(instance.scheduledMaintenance?.startTime ?? '');
  const full = instance.outOfDiskReport?.sqlOutOfDiskState === 'SOFT_SHUTDOWN';
  return {
    provider: 'cloud_sql',
    name: instance.name ?? '',
    state: full ? 'failed' : stateOf(instance),
    stateText: stopped ? 'STOPPED' : (instance.state ?? ''),
    message: [full ? 'Cloud SQL shut it down because its disk is full' : '', ...(instance.suspensionReason ?? [])].filter(Boolean).join(', '),
    engine: 'postgres',
    version: cloudSqlVersion(instance.databaseVersion),
    tier: [settings.tier, settings.edition === 'ENTERPRISE_PLUS' ? 'Enterprise Plus' : ''].filter(Boolean).join(' · ') || null,
    endpoint: addressOf(instance),
    readEndpoint: null,
    highAvailability: settings.availabilityType ? settings.availabilityType === 'REGIONAL' : null,
    replicas: instance.replicaNames?.length ?? 0,
    storage: { size, used: usage.diskUsed, most: settings.storageAutoResize && limit > 0 ? limit * GIB : null, type: settings.dataDiskType ?? null, grows: settings.storageAutoResize ?? null },
    publicAccess: network?.ipv4Enabled ?? null,
    openToAll: network ? Boolean(network.ipv4Enabled) && (network.authorizedNetworks ?? []).some((item) => coversEveryone(item.value)) : null,
    requiresTls: network ? (network.sslMode ? network.sslMode !== 'ALLOW_UNENCRYPTED_AND_ENCRYPTED' && network.sslMode !== 'SSL_MODE_UNSPECIFIED' : Boolean(network.requireSsl)) : null,
    encrypted: true,
    deletionProtection: settings.deletionProtectionEnabled ?? false,
    backups: { enabled: instance.masterInstanceName ? null : (backups?.enabled ?? false), keptDays: backups?.pointInTimeRecoveryEnabled ? (backups.transactionLogRetentionDays ?? null) : null, restorableFrom: null, restorableUntil: null },
    maintenance: {
      window: window?.day ? `${DAYS[window.day] ?? ''} ${String(window.hour ?? 0).padStart(2, '0')}:00 UTC`.trim() : null,
      pending: (instance.availableMaintenanceVersions ?? []).filter((version) => version !== instance.maintenanceVersion).slice(-1),
      start: Number.isFinite(start) ? start : null,
    },
  };
}

export function cloudSqlInstance(instance: CloudSqlInstance, usage: CloudSqlUsage): PlatformInstance {
  const named = tierSize(instance.settings?.tier);
  const cores = usage.cores ?? named.cores;
  const memory = usage.memory ?? named.memory;
  const state = stateOf(instance);
  return {
    ...EMPTY_INSTANCE,
    id: instance.connectionName ?? instance.name ?? '',
    name: instance.name ?? '',
    state,
    detail: [state === 'running' ? '' : instance.state, instance.masterInstanceName ? 'replica' : ''].filter(Boolean).join(' · '),
    cores: usage.cpu === null || cores === null ? null : usage.cpu * cores,
    cpuLimit: cores,
    cpuShare: usage.cpu,
    memory: usage.memoryUsed,
    memoryLimit: memory,
    memoryShare: shareOf(usage.memoryUsed, memory),
    image: `postgres ${cloudSqlVersion(instance.databaseInstalledVersion ?? instance.databaseVersion) ?? ''}`.trim(),
    ports: '5432',
    address: addressOf(instance) ?? '',
    node: [instance.settings?.tier, instance.gceZone ?? instance.region, instance.secondaryGceZone].filter(Boolean).join(' · '),
  };
}
