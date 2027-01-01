'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { BackupStrategy } from '@/core/backups/types';
import {
  azblobTargetSchema,
  BACKUP_STRATEGIES,
  backupSubject,
  gcsTargetSchema,
  localTargetSchema,
  s3TargetSchema,
  sftpTargetSchema,
  STRATEGY_NEEDS_TARGET,
  STRATEGY_OPTIONS,
  STRATEGY_STORAGE,
  strategiesFor,
  TARGET_CLOUD,
  targetSecretSchema,
} from '@/core/backups/types';
import { backupScope, policiesIn } from '@/core/backups/coverage';
import { cloudOfConnection } from '@/core/providers/registry';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { encryptJson } from '@/services/auth/crypto';
import { requirePermission, requireAccess, requireFeature } from '@/services/auth/guard';
import type { BackupRunView } from '@/services/backups/history';
import { backupRunsPage } from '@/services/backups/history';
import type { BackupPlan } from '@/services/backups/runner';
import { planDraft, planPolicy, runPolicy, verifyRun } from '@/services/backups/runner';
import { scanHostKeys } from '@/services/backups/sftp';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';

const common = { name: z.string().trim().min(1).max(80), credentialId: z.string().nullable().optional(), secret: targetSecretSchema.optional() };
const targetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), config: localTargetSchema, ...common }),
  z.object({ kind: z.literal('gcs'), config: gcsTargetSchema, ...common }),
  z.object({ kind: z.literal('s3'), config: s3TargetSchema, ...common }),
  z.object({ kind: z.literal('azblob'), config: azblobTargetSchema, ...common }),
  z.object({ kind: z.literal('sftp'), config: sftpTargetSchema, ...common }),
]);

export async function saveTargetAction(projectId: string, input: z.input<typeof targetSchema>): Promise<{ error: string } | undefined> {
  const user = await requireFeature('backups.targets', projectId);
  const parsed = targetSchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const data = parsed.data;
  const cloud = TARGET_CLOUD[data.kind];
  if (cloud) {
    const credential = data.credentialId ? await prisma.credential.findUnique({ where: { id: data.credentialId }, select: { kind: true, projectId: true } }) : null;
    if (credential?.projectId !== projectId || cloudOfConnection(credential.kind) !== cloud) return { error: `backup.error.credential.${cloud}` };
  }
  if (data.kind === 'sftp' && !data.secret?.privateKey) return { error: 'backup.error.privateKey' };
  if (data.config.encrypt && (data.secret?.passphrase ?? '').length < 16) return { error: 'backup.error.passphrase' };
  const secret = { privateKey: data.kind === 'sftp' ? data.secret?.privateKey : undefined, passphrase: data.config.encrypt ? data.secret?.passphrase : undefined };
  await prisma.backupTarget.create({
    data: {
      projectId,
      kind: data.kind,
      name: data.name,
      config: data.config,
      credentialId: cloud ? (data.credentialId ?? null) : null,
      secret: secret.privateKey || secret.passphrase ? encryptJson(secret) : null,
    },
  });
  await audit('backup.target_created', { name: parsed.data.name, kind: parsed.data.kind }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return undefined;
}

export async function deleteTargetAction(id: string): Promise<void> {
  const user = await requireFeature('backups.targets', { backupTarget: id });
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

type PolicyInput = z.infer<typeof policySchema>;

/**
 * Everything a policy is checked for before it is saved or dry-run: the resource is in the
 * project, the strategy fits what the resource is and where it runs, the options are the
 * strategy's, and the target is one it can use (a Memorystore export writes into a Cloud
 * Storage bucket itself, so it needs a bucket target that wizmoni does not encrypt).
 */
async function validatePolicy(projectId: string, input: unknown): Promise<{ error: string } | { data: PolicyInput; resource: ResourceRecord; options: unknown }> {
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) return { error: 'form.error.invalid' };
  const data = parsed.data;
  const resource = await getResource(data.resourceId);
  if (!resource || resource.projectId !== projectId) return { error: 'backup.error.resource' };
  if (!strategiesFor(backupSubject(resource.kind, resource.config)).includes(data.strategy)) return { error: 'backup.error.strategy' };
  const options = STRATEGY_OPTIONS[data.strategy].safeParse(data.options ?? {});
  if (!options.success) return { error: 'backup.error.options' };
  if (STRATEGY_NEEDS_TARGET[data.strategy]) {
    if (!data.targetId) return { error: 'backup.error.target' };
    const target = await prisma.backupTarget.findUnique({ where: { id: data.targetId } });
    if (!target || target.projectId !== projectId) return { error: 'backup.error.target' };
    if (STRATEGY_STORAGE[data.strategy] === 'bucket') {
      const config = gcsTargetSchema.safeParse(target.config);
      if (target.kind !== 'gcs' || !config.success) return { error: 'backup.error.needGcs' };
      if (config.data.encrypt) return { error: 'backup.error.bucketEncrypt' };
    }
  }
  return { data, resource, options: options.data };
}

export async function savePolicyAction(projectId: string, policyId: string | null, input: z.input<typeof policySchema>): Promise<{ error: string } | undefined> {
  const user = await requireFeature('backups.policies', projectId, policyId ? { backupPolicy: policyId } : null);
  const checked = await validatePolicy(projectId, input);
  if ('error' in checked) return checked;
  const { data, options } = checked;
  const payload = {
    name: data.name,
    resourceId: data.resourceId,
    strategy: data.strategy,
    targetId: STRATEGY_NEEDS_TARGET[data.strategy] ? data.targetId : null,
    everyMinutes: data.everyMinutes,
    retain: data.retain,
    options: options as object,
    enabled: data.enabled,
  };
  if (policyId) await prisma.backupPolicy.update({ where: { id: policyId }, data: payload });
  else await prisma.backupPolicy.create({ data: { ...payload, projectId } });
  await audit(policyId ? 'backup.policy_updated' : 'backup.policy_created', { name: data.name, strategy: data.strategy, enabled: data.enabled }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return undefined;
}

/** The dry run of a policy that is not saved yet: what it would back up, with nothing written. */
export async function checkDraftAction(projectId: string, input: z.input<typeof policySchema>): Promise<{ plan: BackupPlan } | { error: string }> {
  await requireFeature('backups.policies', projectId);
  const checked = await validatePolicy(projectId, input);
  if ('error' in checked) return checked;
  try {
    return { plan: await planDraft({ resource: checked.resource, strategy: checked.data.strategy as BackupStrategy, targetId: checked.data.targetId, options: checked.options }) };
  } catch (error) {
    return { error: describeError(error) };
  }
}

/** The dry run of a saved policy. */
export async function checkPolicyAction(policyId: string): Promise<{ plan: BackupPlan } | { error: string }> {
  await requireFeature('backups.run', { backupPolicy: policyId });
  try {
    return { plan: await planPolicy(policyId) };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export async function setPolicyEnabledAction(id: string, enabled: boolean): Promise<void> {
  const user = await requireFeature('backups.policies', { backupPolicy: id });
  const policy = await prisma.backupPolicy.update({ where: { id }, data: { enabled } });
  await audit(enabled ? 'backup.policy_enabled' : 'backup.policy_disabled', { name: policy.name, strategy: policy.strategy }, { projectId: policy.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}

export async function deletePolicyAction(id: string): Promise<void> {
  const user = await requireFeature('backups.policies', { backupPolicy: id });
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
  await requireFeature('backups.verify', { backupRun: runId });
  const result = await verifyRun(runId);
  revalidatePath('/p', 'layout');
  return result;
}

/** Starts the run and returns; the screen follows it in the history. */
export async function runPolicyNowAction(id: string): Promise<void> {
  const user = await requireFeature('backups.run', { backupPolicy: id });
  void runPolicy(id, 'manual', user.id);
  await new Promise((resolve) => setTimeout(resolve, 400));
  revalidatePath('/p', 'layout');
}

const runsQuery = z.object({ policyId: z.string().min(1).max(64).nullable().default(null), resourceId: z.string().min(1).max(64).nullable().default(null), cursor: z.string().min(1).max(512) });

async function policyIdsOf(projectId: string, resourceId: string): Promise<string[]> {
  const [policies, resources] = await Promise.all([
    prisma.backupPolicy.findMany({ where: { projectId }, select: { id: true, resourceId: true, strategy: true, options: true } }),
    prisma.resource.findMany({ where: { projectId }, select: { id: true, kind: true, clusterId: true, stackId: true } }),
  ]);
  return policiesIn(backupScope(resourceId, resources), policies, resources).map((policy) => policy.id);
}

export async function backupRunsAction(projectId: string, input: { policyId?: string | null; resourceId?: string | null; cursor: string }): Promise<{ items: BackupRunView[]; next: string | null }> {
  const parsed = runsQuery.parse(input);
  await requireAccess('backups', 'view', projectId, parsed.policyId ? { backupPolicy: parsed.policyId } : null);
  return backupRunsPage(projectId, { policyId: parsed.policyId, policyIds: parsed.resourceId ? await policyIdsOf(projectId, parsed.resourceId) : null, cursor: parsed.cursor });
}
