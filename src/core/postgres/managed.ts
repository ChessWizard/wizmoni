import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { InstanceState, PlatformInstance } from '../workers/instances';
import { coresText, memoryText, summarizeInstances } from '../workers/instances';

export type ManagedDatabaseProvider = 'cloud_sql' | 'aws_rds' | 'azure_postgres';

/** A database a cloud runs, as that cloud describes it: what its own system tables cannot tell. Sizes are bytes, null is "not told". */
export interface ManagedDatabase {
  provider: ManagedDatabaseProvider;
  name: string;
  state: InstanceState;
  stateText: string;
  message: string;
  engine: string;
  version: string | null;
  tier: string | null;
  endpoint: string | null;
  readEndpoint: string | null;
  highAvailability: boolean | null;
  replicas: number | null;
  storage: { size: number | null; used: number | null; most: number | null; type: string | null; grows: boolean | null };
  publicAccess: boolean | null;
  openToAll: boolean | null;
  requiresTls: boolean | null;
  encrypted: boolean | null;
  deletionProtection: boolean | null;
  backups: { enabled: boolean | null; keptDays: number | null; restorableFrom: number | null; restorableUntil: number | null };
  maintenance: { window: string | null; pending: string[]; start: number | null };
}

export function databasePlatform(managed: ManagedDatabase, instances: readonly PlatformInstance[]): PlatformInfo {
  const summary = summarizeInstances(instances);
  const [main] = instances;
  const { size, used } = managed.storage;
  const troubled = managed.state === 'failed' || managed.state === 'stopped';
  const note = troubled ? { code: 'stopped' as const, detail: [managed.stateText, managed.message].filter(Boolean).join(': ') } : summary.note;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    reachable: true,
    ready: troubled ? false : summary.ready,
    revision: managed.version,
    image: [managed.engine, managed.version].filter(Boolean).join(' ') || null,
    cpuLimit: coresText(main?.cpuLimit ?? null),
    memoryLimit: memoryText(main?.memoryLimit ?? null),
    note,
    managed,
    ...(size && used !== null ? { disk: { used, size } } : {}),
  };
}
