import { z } from 'zod';
import type { HostType } from '@/core/hosts/target';
import { hostOf } from '@/core/hosts/target';
import type { CloudId } from '@/core/providers/registry';
import { describesRemote } from '@/core/remote/model';
import type { MemberKind, RedisPlatform, ResourceKind } from '@/core/resources/kinds';
import { REDIS_PLATFORMS } from '@/core/resources/kinds';

/**
 * How a resource is backed up. Which strategies fit a resource follows from what it is and
 * where it runs (see `strategiesFor`), so a new kind or host only adds rules there.
 */
export const BACKUP_STRATEGIES = [
  'nats-stream-backup',
  'redis-rdb',
  'memorystore-export',
  'clickhouse-export',
  'clickhouse-native',
  'postgres-dump',
  'zitadel-export',
  'proxy-config',
  'stack-set',
  'platform-config',
  'gce-disk-snapshot',
  'cloud-snapshot',
] as const;
export type BackupStrategy = (typeof BACKUP_STRATEGIES)[number];

/**
 * Where a strategy's backup ends up. `targets`: wizmoni writes files, packages them (encrypted
 * when the target says so) and delivers them to the policy's target and its copies. `bucket`:
 * the provider writes the file straight into the policy's Cloud Storage target. `provider`: the
 * provider keeps it itself (snapshots of a cloud, a ClickHouse server's backup disk).
 */
export type StrategyStorage = 'targets' | 'bucket' | 'provider';

export const STRATEGY_STORAGE: Record<BackupStrategy, StrategyStorage> = {
  'nats-stream-backup': 'targets',
  'redis-rdb': 'targets',
  'clickhouse-export': 'targets',
  'postgres-dump': 'targets',
  'platform-config': 'targets',
  'zitadel-export': 'targets',
  'proxy-config': 'targets',
  'stack-set': 'targets',
  'memorystore-export': 'bucket',
  'gce-disk-snapshot': 'provider',
  'cloud-snapshot': 'provider',
  'clickhouse-native': 'provider',
};

export const STRATEGY_NEEDS_TARGET = Object.fromEntries(BACKUP_STRATEGIES.map((strategy) => [strategy, STRATEGY_STORAGE[strategy] !== 'provider'])) as Record<BackupStrategy, boolean>;

/** Strategies whose old backups wizmoni cannot remove: nothing in the provider's API deletes them. */
export const STRATEGY_KEEPS_EVERYTHING: ReadonlySet<BackupStrategy> = new Set(['clickhouse-native']);

/** What decides the strategies of a resource. */
export interface BackupSubject {
  kind: ResourceKind;
  memberKind: MemberKind | null;
  host: HostType;
  redisPlatform: RedisPlatform | null;
  /** The Compute Engine disks the resource's settings name, from its host or from older settings that named them without one. */
  gce: { project: string; zone: string; disks: string[] } | null;
  adminConfig?: boolean;
  remote?: boolean;
}

const ADMIN_CONFIG: ReadonlySet<string> = new Set(['caddy', 'traefik', 'envoy']);

export function backupSubject(kind: ResourceKind, config: unknown): BackupSubject {
  const record = (config ?? {}) as { memberKind?: MemberKind; platform?: string; engine?: string; statusUrl?: string; gce?: { project?: string; zone?: string; disks?: string[] } };
  const host = hostOf(kind, config);
  const named = record.gce?.project && record.gce.zone && record.gce.disks?.length ? { project: record.gce.project, zone: record.gce.zone, disks: record.gce.disks } : null;
  return {
    kind,
    memberKind: kind === 'cluster' ? (record.memberKind ?? null) : null,
    host: host.type,
    redisPlatform: kind === 'redis' ? (REDIS_PLATFORMS.find((platform) => platform === record.platform) ?? 'self_managed') : null,
    gce: host.type === 'gce' ? { project: host.project, zone: host.zone, disks: host.disks } : named,
    ...(kind === 'proxy' && describesRemote(config) ? { remote: true } : {}),
    ...(kind === 'proxy' && record.statusUrl && ADMIN_CONFIG.has(record.engine ?? '') ? { adminConfig: true } : {}),
  };
}

const FILE_HOSTS: ReadonlySet<HostType> = new Set(['cloud_run_service', 'cloud_run_worker_pool', 'kubernetes', 'docker']);
const DEFINITION_HOSTS: ReadonlySet<HostType> = new Set([...FILE_HOSTS, 'aws_ecs', 'aws_ecs_task', 'aws_lambda', 'azure_container_app', 'azure_container_job', 'azure_app_service']);

/** Where a cloud copies the data of a server by itself: the disks of a virtual machine, a managed database, a managed cache. */
export const SNAPSHOT_HOSTS: ReadonlySet<HostType> = new Set(['cloud_sql', 'aws_ec2', 'aws_rds', 'aws_elasticache', 'azure_vm', 'azure_postgres']);

const REDIS_COPY: Record<RedisPlatform, BackupStrategy | null> = { self_managed: 'redis-rdb', gcp_memorystore: 'memorystore-export', aws_elasticache: null, azure_redis: null };

/**
 * The strategies that fit a resource. The data a kind keeps comes first (streams, a Redis
 * snapshot, ClickHouse tables), then what the host can copy (a VM's disks, a workload's
 * definition). A NATS cluster backs its streams up through any member; members of other
 * clusters are backed up one by one, as the resources they are.
 */
export function strategiesFor(subject: BackupSubject): BackupStrategy[] {
  const out: BackupStrategy[] = [];
  if (subject.kind === 'nats' || (subject.kind === 'cluster' && subject.memberKind === 'nats')) out.push('nats-stream-backup');
  const copy = subject.kind === 'redis' ? REDIS_COPY[subject.redisPlatform ?? 'self_managed'] : null;
  if (copy) out.push(copy);
  if (subject.kind === 'clickhouse') out.push('clickhouse-export', 'clickhouse-native');
  if (subject.kind === 'postgres') out.push('postgres-dump');
  if (subject.kind === 'zitadel') out.push('zitadel-export');
  if (subject.kind === 'proxy' && ((FILE_HOSTS.has(subject.host) && !subject.remote) || subject.adminConfig)) out.push('proxy-config');
  if (subject.kind === 'stack') out.push('stack-set');
  if (DEFINITION_HOSTS.has(subject.host)) out.push('platform-config');
  if (subject.host === 'gce' || subject.gce) out.push('gce-disk-snapshot');
  if (SNAPSHOT_HOSTS.has(subject.host)) out.push('cloud-snapshot');
  return out;
}

export const STRATEGY_HOLDS: Record<BackupStrategy, 'data' | 'settings'> = {
  'nats-stream-backup': 'data',
  'redis-rdb': 'data',
  'memorystore-export': 'data',
  'clickhouse-export': 'data',
  'clickhouse-native': 'data',
  'postgres-dump': 'data',
  'zitadel-export': 'data',
  'stack-set': 'data',
  'gce-disk-snapshot': 'data',
  'cloud-snapshot': 'data',
  'proxy-config': 'settings',
  'platform-config': 'settings',
};

export function partStrategies(subject: BackupSubject, definitions: boolean): BackupStrategy[] {
  return strategiesFor(subject).filter((strategy) => STRATEGY_STORAGE[strategy] === 'targets' && strategy !== 'stack-set' && (definitions || strategy !== 'platform-config'));
}

export const TARGET_KINDS = ['local', 'gcs', 's3', 'azblob', 'sftp'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Every target can encrypt what it stores; the passphrase is a secret of the target. */
const encryptField = { encrypt: z.boolean().default(false) };

export const localTargetSchema = z.object({ path: z.string().trim().min(1), ...encryptField });
export const gcsTargetSchema = z.object({
  bucket: z.string().trim().min(3),
  prefix: z.string().trim().default('wizmoni'),
  ...encryptField,
});
export type GcsTarget = z.infer<typeof gcsTargetSchema>;

export const s3TargetSchema = z.object({
  bucket: z.string().trim().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/),
  prefix: z.string().trim().default('wizmoni'),
  ...encryptField,
});
export type S3Target = z.infer<typeof s3TargetSchema>;

export const azblobTargetSchema = z.object({
  account: z.string().trim().regex(/^[a-z0-9]{3,24}$/),
  container: z.string().trim().regex(/^(?!.*--)[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/),
  prefix: z.string().trim().default('wizmoni'),
  ...encryptField,
});
export type AzblobTarget = z.infer<typeof azblobTargetSchema>;

/** An SFTP server: key authentication only, and the server's host key pinned so a man in the middle is refused. */
export const sftpTargetSchema = z.object({
  host: z.string().trim().min(1),
  port: z.number().int().min(1).max(65_535).default(22),
  username: z.string().trim().min(1),
  path: z.string().trim().min(1).default('backups/wizmoni'),
  hostKeys: z.string().trim().min(1),
  ...encryptField,
});
export type SftpTarget = z.infer<typeof sftpTargetSchema>;

export const targetSecretSchema = z.object({
  privateKey: z.string().optional(),
  passphrase: z.string().optional(),
});
export type TargetSecret = z.infer<typeof targetSecretSchema>;

export const TARGET_SCHEMAS = { local: localTargetSchema, gcs: gcsTargetSchema, s3: s3TargetSchema, azblob: azblobTargetSchema, sftp: sftpTargetSchema } as const satisfies Record<TargetKind, z.ZodType>;

/** The cloud whose connection opens a target of that kind; null for the ones that need none. */
export const TARGET_CLOUD: Record<TargetKind, CloudId | null> = { local: null, gcs: 'gcp', s3: 'aws', azblob: 'azure', sftp: null };

export function targetSchemaFor(kind: TargetKind) {
  return TARGET_SCHEMAS[kind] ?? localTargetSchema;
}

/** Where a target puts its files, in one line. */
export function targetPlace(kind: TargetKind, config: unknown): string | null {
  switch (kind) {
    case 'local':
      return localTargetSchema.safeParse(config).data?.path ?? null;
    case 'gcs':
    case 's3': {
      const found = (kind === 'gcs' ? gcsTargetSchema : s3TargetSchema).safeParse(config).data;
      return found ? `${kind === 'gcs' ? 'gs' : 's3'}://${found.bucket}/${found.prefix}` : null;
    }
    case 'azblob': {
      const found = azblobTargetSchema.safeParse(config).data;
      return found ? `${found.account}/${found.container}/${found.prefix}` : null;
    }
    case 'sftp': {
      const found = sftpTargetSchema.safeParse(config).data;
      return found ? `sftp://${found.username}@${found.host}:${found.port}/${found.path.replace(/^\//, '')}` : null;
    }
  }
}

/** Grandfather-father-son: the newest runs, plus the newest of each of the last days, weeks and months. */
export const retentionRuleSchema = z.object({
  keepLast: z.number().int().min(1).max(365).default(7),
  daily: z.number().int().min(0).max(366).default(7),
  weekly: z.number().int().min(0).max(104).default(4),
  monthly: z.number().int().min(0).max(120).default(6),
});
export type RetentionRule = z.infer<typeof retentionRuleSchema>;
export const RETENTION_RULE_DEFAULT: RetentionRule = { keepLast: 7, daily: 7, weekly: 4, monthly: 6 };

/** What every strategy that delivers files has: more targets to copy the set to, and how long sets are kept. */
const deliveredFields = {
  copyTargetIds: z.array(z.string()).default([]),
  retention: retentionRuleSchema.optional(),
};

export const streamBackupOptionsSchema = z.object({
  streams: z.array(z.string().trim()).default([]),
  consumers: z.boolean().default(true),
  ...deliveredFields,
});
export type StreamBackupOptions = z.infer<typeof streamBackupOptionsSchema>;

export const diskSnapshotOptionsSchema = z.object({
  project: z.string().trim().min(1),
  zone: z.string().trim().min(1),
  disks: z.array(z.string().trim().min(1)).min(1),
  storageLocation: z.string().trim().default(''),
  retention: retentionRuleSchema.optional(),
});
export type DiskSnapshotOptions = z.infer<typeof diskSnapshotOptionsSchema>;

export const cloudSnapshotOptionsSchema = z.object({ retention: retentionRuleSchema.optional() });

export const redisRdbOptionsSchema = z.object({ ...deliveredFields });

export const memorystoreExportOptionsSchema = z.object({ retention: retentionRuleSchema.optional() });

const tableList = z.array(z.string().trim().min(1).max(200)).max(500).default([]);

export const clickhouseExportOptionsSchema = z.object({
  database: z.string().trim().max(200).default(''),
  tables: tableList,
  ...deliveredFields,
});
export type ClickHouseExportOptions = z.infer<typeof clickhouseExportOptionsSchema>;

/** The disk is one the server's configuration allows for backups; the path is a folder on it. */
export const clickhouseNativeOptionsSchema = z.object({
  database: z.string().trim().max(200).default(''),
  tables: tableList,
  disk: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_.-]{1,100}$/)
    .default('backups'),
  path: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_./-]{0,200}$/)
    .refine((value) => !value.split('/').includes('..'), { message: 'The path cannot go up a folder' })
    .default('wizmoni'),
});
export type ClickHouseNativeOptions = z.infer<typeof clickhouseNativeOptionsSchema>;

export const postgresDumpOptionsSchema = z.object({
  databases: z.array(z.string().trim().min(1).max(63)).max(200).default([]),
  allDatabases: z.boolean().default(false),
  globals: z.boolean().default(false),
  ...deliveredFields,
});
export type PostgresDumpOptions = z.infer<typeof postgresDumpOptionsSchema>;

export const platformConfigOptionsSchema = z.object({ ...deliveredFields });

export const zitadelExportOptionsSchema = z.object({
  organizations: z.array(z.string().trim().regex(/^\d{1,30}$/)).max(200).default([]),
  passwords: z.boolean().default(false),
  otp: z.boolean().default(false),
  settings: z.boolean().default(true),
  ...deliveredFields,
});
export type ZitadelExportOptions = z.infer<typeof zitadelExportOptionsSchema>;

export const proxyConfigOptionsSchema = z.object({ ...deliveredFields });

export const stackSetOptionsSchema = z.object({
  members: z.array(z.string().min(1).max(60)).max(200).default([]),
  definitions: z.boolean().default(true),
  ...deliveredFields,
});
export type StackSetOptions = z.infer<typeof stackSetOptionsSchema>;

/** The options each strategy reads, checked before a policy is saved and again when it runs. */
export const STRATEGY_OPTIONS = {
  'nats-stream-backup': streamBackupOptionsSchema,
  'redis-rdb': redisRdbOptionsSchema,
  'memorystore-export': memorystoreExportOptionsSchema,
  'clickhouse-export': clickhouseExportOptionsSchema,
  'clickhouse-native': clickhouseNativeOptionsSchema,
  'postgres-dump': postgresDumpOptionsSchema,
  'platform-config': platformConfigOptionsSchema,
  'zitadel-export': zitadelExportOptionsSchema,
  'proxy-config': proxyConfigOptionsSchema,
  'stack-set': stackSetOptionsSchema,
  'gce-disk-snapshot': diskSnapshotOptionsSchema,
  'cloud-snapshot': cloudSnapshotOptionsSchema,
} as const satisfies Record<BackupStrategy, z.ZodType>;

export function isPolicyDue(lastRunAt: number | null, everyMinutes: number, now: number): boolean {
  return lastRunAt === null || now - lastRunAt >= everyMinutes * 60_000;
}

function periodKey(at: number, period: 'day' | 'week' | 'month'): string {
  const date = new Date(at);
  if (period === 'day') return date.toISOString().slice(0, 10);
  if (period === 'month') return date.toISOString().slice(0, 7);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const monday = midnight - ((date.getUTCDay() + 6) % 7) * 86_400_000;
  return `w${new Date(monday).toISOString().slice(0, 10)}`;
}

/** The succeeded runs a retention rule keeps: the newest `keepLast`, and the newest of each of the last N days, weeks and months (UTC). */
export function runsToKeep<T extends { startedAt: number; status: string }>(runs: T[], rule: RetentionRule): Set<T> {
  const succeeded = runs.filter((run) => run.status === 'SUCCEEDED').sort((a, b) => b.startedAt - a.startedAt);
  const keep = new Set<T>(succeeded.slice(0, Math.max(rule.keepLast, 1)));
  const tiers: ['day' | 'week' | 'month', number][] = [
    ['day', rule.daily],
    ['week', rule.weekly],
    ['month', rule.monthly],
  ];
  for (const [period, count] of tiers) {
    const seen = new Set<string>();
    for (const run of succeeded) {
      if (seen.size >= count) break;
      const key = periodKey(run.startedAt, period);
      if (seen.has(key)) continue;
      seen.add(key);
      keep.add(run);
    }
  }
  return keep;
}

/** The succeeded runs a pruning pass removes. A bare number keeps only the newest N, as policies did before retention rules. */
export function runsToPrune<T extends { startedAt: number; status: string }>(runs: T[], rule: RetentionRule | number): T[] {
  const effective = typeof rule === 'number' ? { keepLast: rule, daily: 0, weekly: 0, monthly: 0 } : rule;
  const keep = runsToKeep(runs, effective);
  return runs.filter((run) => run.status === 'SUCCEEDED' && !keep.has(run)).sort((a, b) => b.startedAt - a.startedAt);
}

/** A policy is overdue when nothing has succeeded for two of its intervals and ten minutes more. */
export function backupOverdue(lastSuccessAt: number | null, since: number, everyMinutes: number, now: number): boolean {
  return now - (lastSuccessAt ?? since) > everyMinutes * 2 * 60_000 + 10 * 60_000;
}

/** A GCE resource name: lowercase, starts with a letter, at most 63 characters. */
export function gceName(...parts: string[]): string {
  const joined = parts
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  const name = /^[a-z]/.test(joined) ? joined : `w-${joined}`;
  return name.slice(0, 63).replace(/-+$/g, '');
}

export function timestampSlug(at: number): string {
  return new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'z').toLowerCase();
}
