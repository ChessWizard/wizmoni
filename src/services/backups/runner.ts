import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupStrategy, RetentionRule, TargetKind } from '@/core/backups/types';
import { BACKUP_STRATEGIES, backupOverdue, diskSnapshotOptionsSchema, runsToPrune, STRATEGY_KEEPS_EVERYTHING, STRATEGY_STORAGE, targetSchemaFor, targetSecretSchema, timestampSlug } from '@/core/backups/types';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { decryptJson } from '@/services/auth/crypto';
import { dropSnapshot } from '@/services/cloud/snapshots';
import { deleteSnapshot } from '@/services/gcp/compute';
import { notify } from '@/services/notifications/notify';
import { underHome } from '@/services/paths';
import { forExport, inProject } from '@/services/remote/context';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';
import { translateDynamic } from '@/shared/i18n/translate';
import type { Destination, TargetRecord } from './destinations';
import { deliver, removeDestination, verifyDestination, verifyProviderFiles } from './destinations';
import type { BackupManifest } from './package';
import { packageBackup } from './package';
import type { BackupItem, BackupPlan } from './strategies';
import { planBackup, produceFiles, produceInPlace } from './strategies';

export type { BackupItem, BackupPlan } from './strategies';

export interface StoredDestination extends Destination {
  manifest: BackupManifest | null;
}

const running = new Set<string>();

export function isBackupRunning(policyId: string): boolean {
  return running.has(policyId);
}

export async function targetRecord(id: string | null | undefined): Promise<TargetRecord | null> {
  if (!id) return null;
  const row = await prisma.backupTarget.findUnique({ where: { id } });
  if (!row) return null;
  const kind = row.kind as TargetKind;
  return {
    id: row.id,
    kind,
    name: row.name,
    config: targetSchemaFor(kind).parse(row.config),
    credentialId: row.credentialId,
    secret: targetSecretSchema.parse(decryptJson(row.secret) ?? {}),
  };
}

/** The passphrase a target encrypts with, or null when it stores files as they are. */
function encryptionOf(target: TargetRecord): string | null {
  const encrypt = (target.config as { encrypt?: boolean }).encrypt;
  if (!encrypt) return null;
  if (!target.secret.passphrase) throw new Error(`The target ${target.name} encrypts backups but has no passphrase stored.`);
  return target.secret.passphrase;
}

/** Every target encrypts what it stores, so a set bound for them may hold values that would otherwise be masked. */
function everyEncrypts(targets: TargetRecord[]): boolean {
  return targets.length > 0 && targets.every((target) => Boolean((target.config as { encrypt?: boolean }).encrypt));
}

/** The policy's target and the copy targets that still exist, and the ids of those that no longer do. */
async function deliveryTargets(targetId: string | null, options: unknown): Promise<{ primary: TargetRecord; copies: TargetRecord[]; missing: string[] }> {
  const primary = await targetRecord(targetId);
  if (!primary) throw new Error('This strategy needs a target.');
  const ids = ((options ?? {}) as { copyTargetIds?: string[] }).copyTargetIds ?? [];
  const copies: TargetRecord[] = [];
  const missing: string[] = [];
  for (const id of ids.filter((item) => item !== primary.id)) {
    const copy = await targetRecord(id);
    if (copy) copies.push(copy);
    else missing.push(id);
  }
  return { primary, copies, missing };
}

export interface PlanDraft {
  resource: ResourceRecord;
  strategy: BackupStrategy;
  targetId: string | null;
  options: unknown;
}

/**
 * The dry run of a policy, saved or not: what it would back up, read from the source right
 * now, and what to know before it runs. Nothing is written anywhere and nothing is recorded.
 */
export async function planDraft(draft: PlanDraft): Promise<BackupPlan> {
  const storage = STRATEGY_STORAGE[draft.strategy];
  let target: TargetRecord | null = null;
  let keepEnv = false;
  if (storage === 'targets') {
    const { primary, copies } = await deliveryTargets(draft.targetId, draft.options);
    target = primary;
    keepEnv = everyEncrypts([primary, ...copies]);
  } else if (storage === 'bucket') target = await targetRecord(draft.targetId);
  return planBackup(draft.strategy, { resource: draft.resource, options: draft.options, keepEnv, target });
}

export async function planPolicy(policyId: string): Promise<BackupPlan> {
  const policy = await prisma.backupPolicy.findUnique({ where: { id: policyId } });
  if (!policy) throw new Error('This policy no longer exists.');
  const resource = await getResource(policy.resourceId);
  if (!resource) throw new Error('The resource of this policy no longer exists.');
  return planDraft({ resource, strategy: policy.strategy as BackupStrategy, targetId: policy.targetId, options: policy.options });
}

/**
 * Run one backup policy now and record it. Scheduled runs, the "run now" button and flows
 * all come through here. A stream backup is made once into a private staging folder,
 * packaged per encryption setting, delivered to the policy's target and every copy target,
 * and checked where it landed before the run counts as succeeded.
 */
export async function runPolicy(policyId: string, trigger: 'schedule' | 'manual' | 'flow', userId?: string): Promise<string | null> {
  if (running.has(policyId)) return null;
  running.add(policyId);
  const policy = await prisma.backupPolicy.findUnique({ where: { id: policyId }, include: { project: true, resource: { select: { name: true } } } });
  if (!policy) {
    running.delete(policyId);
    return null;
  }
  const run = await prisma.backupRun.create({ data: { projectId: policy.projectId, policyId, trigger, status: 'RUNNING' } });
  await prisma.backupPolicy.update({ where: { id: policyId }, data: { lastRunAt: new Date() } });
  const staging = underHome('tmp', `backup-${run.id}`);
  const log: string[] = [];
  const destinations: StoredDestination[] = [];

  try {
    const resource = await getResource(policy.resourceId);
    if (!resource) throw new Error('The resource of this policy no longer exists.');
    const strategy = policy.strategy as BackupStrategy;
    if (!BACKUP_STRATEGIES.includes(strategy)) throw new Error(`Unknown strategy ${policy.strategy}`);
    const stamp = timestampSlug(run.startedAt.getTime());
    let items: BackupItem[] = [];
    let location = '';

    if (STRATEGY_STORAGE[strategy] === 'targets') {
      const { primary, copies, missing } = await deliveryTargets(policy.targetId, policy.options);
      for (const id of missing) log.push(`copy target ${id} no longer exists; skipped`);
      const raw = join(staging, 'raw');
      await mkdir(raw, { recursive: true, mode: 0o700 });
      items = await inProject(policy.projectId, () => forExport(() => produceFiles(strategy, { resource, options: policy.options, keepEnv: everyEncrypts([primary, ...copies]), raw, log })));

      const groups = new Map<string, { passphrase: string | null; targets: TargetRecord[] }>();
      for (const target of [primary, ...copies]) {
        const passphrase = encryptionOf(target);
        const key = passphrase ?? '';
        groups.set(key, { passphrase, targets: [...(groups.get(key)?.targets ?? []), target] });
      }
      const relative = `${policy.project.slug}/${resource.name}/${stamp}`;
      let index = 0;
      for (const group of groups.values()) {
        const set = join(staging, `set-${index++}`);
        await cp(raw, set, { recursive: true });
        const manifest = await packageBackup(
          set,
          { createdAt: run.startedAt.toISOString(), project: policy.project.slug, resource: resource.name, policy: policy.name, strategy: policy.strategy, items: items.map((item) => ({ name: item.name, restoreCommand: item.restoreCommand })) },
          group.passphrase,
        );
        for (const target of group.targets) {
          const destination = await deliver(target, set, relative, manifest);
          destinations.push({ ...destination, manifest });
          log.push(`delivered to ${target.name}: ${destination.location}${manifest.encrypted ? ' (encrypted)' : ''} — ${destination.verified ? 'verified' : `NOT verified: ${destination.verifyNote}`}`);
        }
      }
      const failed = destinations.filter((destination) => !destination.verified);
      if (failed.length) throw new Error(`The backup did not check out at ${failed.map((destination) => `${destination.name} (${destination.verifyNote})`).join(', ')}.`);
      location = destinations[0]?.location ?? '';
      items = items.map((item) => ({ ...item, location: `${location}/${item.location}` }));
    } else {
      const target = STRATEGY_STORAGE[strategy] === 'bucket' ? await targetRecord(policy.targetId) : null;
      const result = await inProject(policy.projectId, () => forExport(() => produceInPlace(strategy, { resource, options: policy.options, keepEnv: false, policyId: policy.id, projectSlug: policy.project.slug, stamp, target, log })));
      items = result.items;
      location = result.location;
      destinations.push(...result.destinations);
    }

    const bytes = items.reduce((total, item) => total + item.bytes, 0);
    await prisma.backupRun.update({
      where: { id: run.id },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        bytes: BigInt(bytes),
        location,
        items: items as unknown as object,
        destinations: destinations as unknown as object,
        log: log.join('\n'),
      },
    });
    await prune(policy.id);
    await audit('backup.run', { policy: policy.name, trigger, bytes, location, copies: destinations.length }, { projectId: policy.projectId, userId });
    await notify({
      projectId: policy.projectId,
      kind: 'backup.succeeded',
      severity: 'INFO',
      titleKey: 'notif.backup.succeeded.title',
      bodyKey: 'notif.backup.succeeded.body',
      params: { policy: policy.name, location, resource: policy.resource.name },
      link: `/p/${policy.project.slug}/backups`,
    });
  } catch (failure) {
    const told = describeError(failure);
    const message = translateDynamic('en', told, {}, told);
    for (const destination of destinations) {
      const target = await targetRecord(destination.targetId);
      if (target) await removeDestination(target, destination).catch(() => undefined);
    }
    await prisma.backupRun.update({
      where: { id: run.id },
      data: { status: 'FAILED', finishedAt: new Date(), error: message, log: log.join('\n') },
    });
    await notify({
      projectId: policy.projectId,
      kind: 'backup.failed',
      severity: 'CRIT',
      titleKey: 'notif.backup.failed.title',
      bodyKey: 'notif.backup.failed.body',
      params: { policy: policy.name, error: message.slice(0, 300), resource: policy.resource.name },
      link: `/p/${policy.project.slug}/backups`,
    });
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    running.delete(policyId);
  }
  return run.id;
}

function destinationsOf(run: { destinations: unknown; location: string | null }, legacyTargetId: string | null, legacyKind: TargetKind | null): StoredDestination[] {
  if (Array.isArray(run.destinations)) return run.destinations as StoredDestination[];
  if (!run.location || !legacyTargetId || !legacyKind) return [];
  return [{ targetId: legacyTargetId, kind: legacyKind, name: '', location: run.location, files: [], verified: true, verifyNote: null, manifest: null }];
}

/** Remove what the runs outside the retention rule left behind, at every target they reached. */
async function prune(policyId: string): Promise<void> {
  const policy = await prisma.backupPolicy.findUnique({ where: { id: policyId }, include: { target: true, resource: true } });
  if (!policy || STRATEGY_KEEPS_EVERYTHING.has(policy.strategy as BackupStrategy)) return;
  const options = (policy.options ?? {}) as { retention?: RetentionRule };
  const rule: RetentionRule | number = options.retention ?? policy.retain;
  const runs = await prisma.backupRun.findMany({ where: { policyId, status: 'SUCCEEDED', location: { not: null } } });
  const old = runsToPrune(
    runs.map((run) => ({ ...run, startedAt: run.startedAt.getTime() })),
    rule,
  );
  for (const run of old) {
    try {
      if (policy.strategy === 'gce-disk-snapshot') {
        const snapshot = diskSnapshotOptionsSchema.parse(policy.options ?? {});
        for (const item of (run.items ?? []) as unknown as BackupItem[]) {
          const name = item.location.split('/').pop();
          if (name) await deleteSnapshot(policy.resource.credentialId, snapshot.project, name).catch(() => undefined);
        }
      } else if (policy.strategy === 'cloud-snapshot') {
        for (const item of (run.items ?? []) as unknown as BackupItem[]) await dropSnapshot(policy.resource.credentialId, item.location).catch(() => undefined);
      } else {
        for (const destination of destinationsOf(run, policy.targetId, (policy.target?.kind as TargetKind | undefined) ?? null)) {
          const target = await targetRecord(destination.targetId);
          if (target) await removeDestination(target, destination);
        }
      }
      await prisma.backupRun.update({ where: { id: run.id }, data: { location: null, log: `${run.log ?? ''}\npruned` } });
    } catch {
    }
  }
}

/** Check a finished run again at every target it reached, and record the result in its log. */
export async function verifyRun(runId: string): Promise<{ ok: boolean; lines: string[] }> {
  const run = await prisma.backupRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== 'SUCCEEDED' || !run.location) return { ok: false, lines: ['This run has nothing left to verify.'] };
  const lines: string[] = [];
  let ok = true;
  for (const destination of destinationsOf(run, null, null)) {
    const target = await targetRecord(destination.targetId);
    if (!target || (!destination.manifest && !destination.files.length)) {
      lines.push(`${destination.name || destination.location}: cannot be verified (target or manifest missing)`);
      ok = false;
      continue;
    }
    const manifest = destination.manifest;
    const problem = await (manifest ? verifyDestination(target, destination, manifest) : verifyProviderFiles(target, destination)).catch((error: unknown) => describeError(error));
    lines.push(`${destination.name}: ${problem ?? 'all files present and intact'}`);
    if (problem) ok = false;
  }
  if (!lines.length) {
    lines.push('Runs from before verification was recorded cannot be checked.');
    ok = false;
  }
  await prisma.backupRun.update({ where: { id: runId }, data: { log: `${run.log ?? ''}\nverify ${new Date().toISOString()}: ${ok ? 'ok' : 'FAILED'}\n${lines.join('\n')}` } });
  return { ok, lines };
}

/** Policies whose last success is older than two intervals raise one notification until they succeed again. */
export async function notifyOverdue(now = Date.now()): Promise<void> {
  const policies = await prisma.backupPolicy.findMany({ where: { enabled: true }, include: { project: true, resource: { select: { name: true } } } });
  for (const policy of policies) {
    const last = await prisma.backupRun.findFirst({ where: { policyId: policy.id, status: 'SUCCEEDED' }, orderBy: { startedAt: 'desc' } });
    const lastSuccess = last?.startedAt.getTime() ?? null;
    if (!backupOverdue(lastSuccess, policy.createdAt.getTime(), policy.everyMinutes, now)) continue;
    const link = `/p/${policy.project.slug}/backups?policy=${policy.id}`;
    const already = await prisma.notification.findFirst({ where: { projectId: policy.projectId, kind: 'backup.overdue', link, createdAt: { gt: new Date(lastSuccess ?? policy.createdAt.getTime()) } } });
    if (already) continue;
    await notify({
      projectId: policy.projectId,
      kind: 'backup.overdue',
      severity: 'WARN',
      titleKey: 'notif.backup.overdue.title',
      bodyKey: 'notif.backup.overdue.body',
      params: { policy: policy.name, resource: policy.resource.name, since: lastSuccess ? new Date(lastSuccess).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '—' },
      link,
    });
  }
}
