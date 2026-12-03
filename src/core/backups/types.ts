import { z } from 'zod';

/**
 * How a resource is backed up. A strategy belongs to a resource kind and, where it writes
 * files, sends them to a target.
 */
export const BACKUP_STRATEGIES = ['nats-stream-backup', 'gce-disk-snapshot'] as const;
export type BackupStrategy = (typeof BACKUP_STRATEGIES)[number];

export const STRATEGY_KIND: Record<BackupStrategy, 'nats'> = {
  'nats-stream-backup': 'nats',
  'gce-disk-snapshot': 'nats',
};

export const STRATEGY_NEEDS_TARGET: Record<BackupStrategy, boolean> = {
  'nats-stream-backup': true,
  'gce-disk-snapshot': false,
};

export const TARGET_KINDS = ['local', 'gcs', 'sftp'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

/** Every target can encrypt what it stores; the passphrase is a secret of the target. */
const encryptField = { encrypt: z.boolean().default(false) };

export const localTargetSchema = z.object({ path: z.string().trim().min(1), ...encryptField });
export const gcsTargetSchema = z.object({
  bucket: z.string().trim().min(3),
  prefix: z.string().trim().default('wizmoni'),
  ...encryptField,
});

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

export function targetSchemaFor(kind: TargetKind) {
  return kind === 'local' ? localTargetSchema : kind === 'gcs' ? gcsTargetSchema : sftpTargetSchema;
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

export const streamBackupOptionsSchema = z.object({
  streams: z.array(z.string().trim()).default([]),
  consumers: z.boolean().default(true),
  copyTargetIds: z.array(z.string()).default([]),
  retention: retentionRuleSchema.optional(),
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
