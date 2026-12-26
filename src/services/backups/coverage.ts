import type { CoverageRow } from '@/core/backups/coverage';
import { coverageOf } from '@/core/backups/coverage';
import { gcsTargetSchema, localTargetSchema, sftpTargetSchema } from '@/core/backups/types';
import { prisma } from '@/services/db/client';
import type { ResourceRecord } from '@/services/resources/repo';

export async function projectCoverage(projectId: string, resources: readonly ResourceRecord[], now = Date.now()): Promise<CoverageRow[]> {
  const [policies, successes] = await Promise.all([
    prisma.backupPolicy.findMany({ where: { projectId } }),
    prisma.backupRun.groupBy({ by: ['policyId'], where: { projectId, status: 'SUCCEEDED' }, _max: { startedAt: true } }),
  ]);
  const last = new Map(successes.map((row) => [row.policyId, row._max.startedAt?.getTime() ?? null]));
  return coverageOf(
    resources,
    policies.map((policy) => ({ id: policy.id, name: policy.name, resourceId: policy.resourceId, strategy: policy.strategy, options: policy.options, enabled: policy.enabled, everyMinutes: policy.everyMinutes, createdAt: policy.createdAt.getTime(), lastSuccess: last.get(policy.id) ?? null })),
    now,
  );
}

function encrypts(target: { kind: string; config: unknown }): boolean {
  const schema = target.kind === 'gcs' ? gcsTargetSchema : target.kind === 'sftp' ? sftpTargetSchema : localTargetSchema;
  const parsed = schema.safeParse(target.config);
  return parsed.success && parsed.data.encrypt;
}

export async function plainBackupTargets(projectId: string): Promise<{ total: number; plain: { id: string; name: string; policies: string[] }[] }> {
  const [targets, policies] = await Promise.all([prisma.backupTarget.findMany({ where: { projectId } }), prisma.backupPolicy.findMany({ where: { projectId, enabled: true }, select: { name: true, targetId: true, options: true } })]);
  const users = (id: string) => policies.filter((policy) => policy.targetId === id || ((policy.options as { copyTargetIds?: string[] } | null)?.copyTargetIds ?? []).includes(id)).map((policy) => policy.name);
  const used = targets.filter((target) => users(target.id).length > 0);
  return { total: used.length, plain: used.filter((target) => !encrypts(target)).map((target) => ({ id: target.id, name: target.name, policies: users(target.id) })) };
}
