'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  BACKUP_STRATEGIES,
  diskSnapshotOptionsSchema,
  gcsTargetSchema,
  localTargetSchema,
  sftpTargetSchema,
  STRATEGY_NEEDS_TARGET,
  streamBackupOptionsSchema,
  targetSecretSchema,
} from '@/core/backups/types';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { encryptJson } from '@/services/auth/crypto';
import { requirePermission } from '@/services/auth/guard';
import { runPolicy, verifyRun } from '@/services/backups/runner';
import { scanHostKeys } from '@/services/backups/sftp';
import { describeError } from '@/core/format/errors';

const common = { name: z.string().trim().min(1).max(80), credentialId: z.string().nullable().optional(), secret: targetSecretSchema.optional() };
const targetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), config: localTargetSchema, ...common }),
  z.object({ kind: z.literal('gcs'), config: gcsTargetSchema, ...common }),
  z.object({ kind: z.literal('sftp'), config: sftpTargetSchema, ...common }),
]);

export async function saveTargetAction(projectId: string, input: z.input<typeof targetSchema>): Promise<{ error: string } | undefined> {
  const user = await requirePermission('configure');
  const parsed = targetSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const data = parsed.data;
  if (data.kind === 'gcs' && !data.credentialId) return { error: 'backup.error.credential' };
  if (data.kind === 'sftp' && !data.secret?.privateKey) return { error: 'backup.error.privateKey' };
  if (data.config.encrypt && (data.secret?.passphrase ?? '').length < 16) return { error: 'backup.error.passphrase' };
  const secret = { privateKey: data.kind === 'sftp' ? data.secret?.privateKey : undefined, passphrase: data.config.encrypt ? data.secret?.passphrase : undefined };
  await prisma.backupTarget.create({
    data: {
      projectId,
      kind: data.kind,
      name: data.name,
      config: data.config,
      credentialId: data.kind === 'gcs' ? (data.credentialId ?? null) : null,
      secret: secret.privateKey || secret.passphrase ? encryptJson(secret) : null,
    },
  });
  await audit('backup.target_created', { name: parsed.data.name, kind: parsed.data.kind }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return undefined;
}

export async function deleteTargetAction(id: string): Promise<void> {
  const user = await requirePermission('configure');
  const target = await prisma.backupTarget.delete({ where: { id } });
  await audit('backup.target_deleted', { name: target.name }, { projectId: target.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

const policySchema = z.object({
  name: z.string().trim().min(1).max(80),
  resourceId: z.string().min(1),
  strategy: z.enum(BACKUP_STRATEGIES),
  targetId: z.string().nullable(),
  everyMinutes: z.number().int().min(5).max(43_200),
  retain: z.number().int().min(1).max(365),
  options: z.unknown(),
  enabled: z.boolean(),
});

export async function savePolicyAction(projectId: string, policyId: string | null, input: z.input<typeof policySchema>): Promise<{ error: string } | undefined> {
  const user = await requirePermission('configure');
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const data = parsed.data;
  if (STRATEGY_NEEDS_TARGET[data.strategy] && !data.targetId) return { error: 'backup.error.target' };
  const options = data.strategy === 'nats-stream-backup' ? streamBackupOptionsSchema.safeParse(data.options) : diskSnapshotOptionsSchema.safeParse(data.options);
  if (!options.success) return { error: 'backup.error.options' };
  const payload = {
    name: data.name,
    resourceId: data.resourceId,
    strategy: data.strategy,
    targetId: STRATEGY_NEEDS_TARGET[data.strategy] ? data.targetId : null,
    everyMinutes: data.everyMinutes,
    retain: data.retain,
    options: options.data,
    enabled: data.enabled,
  };
  if (policyId) await prisma.backupPolicy.update({ where: { id: policyId }, data: payload });
  else await prisma.backupPolicy.create({ data: { ...payload, projectId } });
  await audit(policyId ? 'backup.policy_updated' : 'backup.policy_created', { name: data.name, strategy: data.strategy }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return undefined;
}

export async function setPolicyEnabledAction(id: string, enabled: boolean): Promise<void> {
  await requirePermission('configure');
  await prisma.backupPolicy.update({ where: { id }, data: { enabled } });
  revalidatePath('/p', 'layout');
}

export async function deletePolicyAction(id: string): Promise<void> {
  const user = await requirePermission('configure');
  const policy = await prisma.backupPolicy.delete({ where: { id } });
  await audit('backup.policy_deleted', { name: policy.name }, { projectId: policy.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

/** The host keys an SFTP server presents, for a person to compare with the server's own fingerprints before pinning them. */
export async function scanHostKeysAction(host: string, port: number): Promise<{ keys: { line: string; type: string; fingerprint: string }[] } | { error: string }> {
  await requirePermission('configure');
  const parsed = z.object({ host: z.string().trim().min(1).max(255).regex(/^[A-Za-z0-9.:\-\[\]]+$/), port: z.number().int().min(1).max(65_535) }).safeParse({ host, port });
  if (!parsed.success) return { error: 'form.error.invalid' };
  try {
    const keys = await scanHostKeys(parsed.data.host, parsed.data.port);
    return keys.length ? { keys } : { error: 'backup.error.noHostKeys' };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function verifyRunAction(runId: string): Promise<{ ok: boolean; lines: string[] }> {
  await requirePermission('operate');
  const result = await verifyRun(runId);
  revalidatePath('/p', 'layout');
  return result;
}

/** Starts the run and returns; the screen follows it in the history. */
export async function runPolicyNowAction(id: string): Promise<void> {
  const user = await requirePermission('operate');
  void runPolicy(id, 'manual', user.id);
  await new Promise((resolve) => setTimeout(resolve, 400));
  revalidatePath('/p', 'layout');
}
