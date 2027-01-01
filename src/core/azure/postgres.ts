import type { ManagedDatabase } from '../postgres/managed';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { EMPTY_INSTANCE, shareOf } from '../workers/instances';

export interface FlexibleServer {
  id?: string;
  name?: string;
  location?: string;
  sku?: { name?: string; tier?: string };
  properties?: {
    version?: string;
    minorVersion?: string;
    state?: string;
    fullyQualifiedDomainName?: string;
    storage?: { storageSizeGB?: number; autoGrow?: string; tier?: string; type?: string };
    backup?: { backupRetentionDays?: number; geoRedundantBackup?: string; earliestRestoreDate?: string };
    network?: { publicNetworkAccess?: string; delegatedSubnetResourceId?: string };
    highAvailability?: { mode?: string; state?: string; standbyAvailabilityZone?: string };
    maintenanceWindow?: { customWindow?: string; dayOfWeek?: number; startHour?: number; startMinute?: number };
    replicationRole?: string;
    replicaCapacity?: number;
    availabilityZone?: string;
  };
}

export interface FirewallRule {
  name?: string;
  properties?: { startIpAddress?: string; endIpAddress?: string };
}

export interface FlexibleUsage {
  cpu: number | null;
  memory: number | null;
  storageUsed: number | null;
}

const GIB = 1024 ** 3;
const STATES: Record<string, InstanceState> = { Ready: 'running', Updating: 'running', Starting: 'starting', Stopping: 'stopping', Dropping: 'stopping', Stopped: 'stopped', Disabled: 'stopped' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const two = (value: number | undefined): string => String(value ?? 0).padStart(2, '0');

/** One rule may cover every address, or the first half and another one the second. */
export function coversEverything(rules: readonly FirewallRule[]): boolean {
  const number = (address: string | undefined): number => (address ?? '').split('.').reduce((total, part) => total * 256 + Number(part), 0);
  const ranges = rules.map((rule) => [number(rule.properties?.startIpAddress), number(rule.properties?.endIpAddress)] as const).filter(([from, to]) => Number.isFinite(from) && to > from).sort((a, b) => a[0] - b[0]);
  let reached = 0;
  for (const [from, to] of ranges) if (from <= reached + 256 ** 3) reached = Math.max(reached, to);
  return ranges.length > 0 && ranges[0][0] < 2 * 256 ** 3 && reached >= 255 * 256 ** 3;
}

export function flexibleDatabase(input: { server: FlexibleServer; usage: FlexibleUsage | null; rules: FirewallRule[] | null; requiresTls: boolean | null }): ManagedDatabase {
  const { server, usage, rules, requiresTls } = input;
  const properties = server.properties ?? {};
  const { storage, backup, network, highAvailability, maintenanceWindow } = properties;
  const earliest = Date.parse(backup?.earliestRestoreDate ?? '');
  const open = network?.publicNetworkAccess === undefined ? null : network.publicNetworkAccess === 'Enabled';
  const zones = highAvailability?.mode !== undefined && highAvailability.mode !== 'Disabled';
  return {
    provider: 'azure_postgres',
    name: server.name ?? '',
    state: STATES[properties.state ?? ''] ?? 'unknown',
    stateText: properties.state ?? '',
    message: zones && highAvailability?.state && highAvailability.state !== 'Healthy' ? `standby: ${highAvailability.state}` : '',
    engine: 'postgres',
    version: [properties.version, properties.minorVersion].filter(Boolean).join('.') || null,
    tier: [server.sku?.name, server.sku?.tier].filter(Boolean).join(' · ') || null,
    endpoint: properties.fullyQualifiedDomainName ? `${properties.fullyQualifiedDomainName}:5432` : null,
    readEndpoint: null,
    highAvailability: highAvailability?.mode === undefined ? null : zones,
    replicas: null,
    storage: { size: storage?.storageSizeGB ? storage.storageSizeGB * GIB : null, used: usage?.storageUsed ?? null, most: null, type: [storage?.type, storage?.tier].filter(Boolean).join(' ') || null, grows: storage?.autoGrow === undefined ? null : storage.autoGrow === 'Enabled' },
    publicAccess: open,
    openToAll: open === false ? false : rules === null ? null : coversEverything(rules),
    requiresTls,
    encrypted: true,
    deletionProtection: null,
    backups: { enabled: backup?.backupRetentionDays === undefined ? null : backup.backupRetentionDays > 0, keptDays: backup?.backupRetentionDays ?? null, restorableFrom: Number.isFinite(earliest) ? earliest : null, restorableUntil: null },
    maintenance: { window: maintenanceWindow?.customWindow === 'Enabled' ? `${DAYS[maintenanceWindow.dayOfWeek ?? 0]} ${two(maintenanceWindow.startHour)}:${two(maintenanceWindow.startMinute)} UTC` : null, pending: [], start: null },
  };
}

export function flexibleInstance(server: FlexibleServer, size: { cores: number | null; memory: number | null }, usage: FlexibleUsage | null): PlatformInstance {
  const properties = server.properties ?? {};
  const used = usage?.memory === null || usage?.memory === undefined || size.memory === null ? null : usage.memory * size.memory;
  return {
    ...EMPTY_INSTANCE,
    id: server.id ?? server.name ?? '',
    name: server.name ?? '',
    state: STATES[properties.state ?? ''] ?? 'unknown',
    detail: [properties.state === 'Ready' ? '' : properties.state, properties.replicationRole && properties.replicationRole !== 'None' ? properties.replicationRole : ''].filter(Boolean).join(' · '),
    cores: usage?.cpu === null || usage?.cpu === undefined || size.cores === null ? null : usage.cpu * size.cores,
    cpuLimit: size.cores,
    cpuShare: usage?.cpu ?? null,
    memory: used,
    memoryLimit: size.memory,
    memoryShare: usage?.memory ?? shareOf(used, size.memory),
    image: `postgres ${[properties.version, properties.minorVersion].filter(Boolean).join('.')}`.trim(),
    address: properties.fullyQualifiedDomainName ?? '',
    ports: '5432',
    node: [server.sku?.name, [server.location, properties.availabilityZone].filter(Boolean).join('-')].filter(Boolean).join(' · '),
  };
}
