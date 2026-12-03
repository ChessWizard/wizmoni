import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BackupStrategy, RetentionRule, TargetKind } from '@/core/backups/types';
import { backupOverdue, diskSnapshotOptionsSchema, gceName, runsToPrune, streamBackupOptionsSchema, targetSchemaFor, targetSecretSchema, timestampSlug } from '@/core/backups/types';
import type { NatsConfig } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';
import { audit } from '@/services/audit/log';
import { decryptJson } from '@/services/auth/crypto';
import { natsDerivedOf } from '@/services/collectors/collect';
import { createDiskSnapshot, deleteSnapshot } from '@/services/gcp/compute';
import { backupStream } from '@/services/nats/backup';
import { notify } from '@/services/notifications/notify';
import { underHome } from '@/services/paths';
import { getResource, natsSecretOf } from '@/services/resources/repo';
import { describeError } from '@/core/format/errors';
import type { Destination, TargetRecord } from './destinations';
import { deliver, removeDestination, verifyDestination } from './destinations';
import type { BackupManifest } from './package';
import { packageBackup } from './package';

export interface BackupItem {
  name: string;
  bytes: number;
  location: string;
  command?: string;
  restoreCommand?: string;
}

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
    const stamp = timestampSlug(run.startedAt.getTime());
    let items: BackupItem[] = [];
    let location = '';

    if ((policy.strategy as BackupStrategy) === 'nats-stream-backup') {
      const options = streamBackupOptionsSchema.parse(policy.options ?? {});
      const primary = await targetRecord(policy.targetId);
      if (!primary) throw new Error('Stream backups need a target.');
      const copies: TargetRecord[] = [];
      for (const id of options.copyTargetIds.filter((item) => item !== primary.id)) {
        const copy = await targetRecord(id);
        if (copy) copies.push(copy);
        else log.push(`copy target ${id} no longer exists; skipped`);
      }
      const config = resource.config as NatsConfig;
      const secret = await natsSecretOf(resource.id);
      const derived = await natsDerivedOf(resource.id);
      const streams = options.streams.length ? options.streams : (derived?.streams.map((stream) => stream.name) ?? []);
      if (!streams.length) throw new Error('No streams to back up: none were selected and none have been collected yet.');

      const raw = join(staging, 'raw');
      await mkdir(raw, { recursive: true, mode: 0o700 });
      for (const stream of streams) {
        const result = await backupStream(config, secret, stream, join(raw, stream), options.consumers);
        log.push(`$ ${result.command}`);
        items.push({ name: stream, bytes: result.bytes, location: stream, command: result.command, restoreCommand: `NATS_URL=${config.serverUrl} nats stream restore ./${stream}` });
      }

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
      items = items.map((item) => ({ ...item, location: `${location}/${item.name}` }));
    } else if ((policy.strategy as BackupStrategy) === 'gce-disk-snapshot') {
      const options = diskSnapshotOptionsSchema.parse(policy.options ?? {});
      for (const disk of options.disks) {
        const name = gceName('wizmoni', resource.name, disk, stamp);
        log.push(`createSnapshot ${options.project}/${options.zone}/${disk} -> ${name}`);
        const snapshot = await createDiskSnapshot(resource.credentialId, {
          project: options.project,
          zone: options.zone,
          disk,
          name,
          labels: { 'wizmoni-policy': policy.id.toLowerCase() },
          storageLocation: options.storageLocation || undefined,
        });
        items.push({
          name: disk,
          bytes: snapshot.storageBytes ?? 0,
          location: `projects/${options.project}/global/snapshots/${name}`,
          restoreCommand: `gcloud compute disks create ${disk}-restored --project ${options.project} --zone ${options.zone} --source-snapshot ${name}`,
        });
      }
      location = `projects/${options.project}/global/snapshots`;
    } else {
      throw new Error(`Unknown strategy ${policy.strategy}`);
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
    const message = describeError(failure);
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
  if (!policy) return;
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
    if (!target || !destination.manifest) {
      lines.push(`${destination.name || destination.location}: cannot be verified (target or manifest missing)`);
      ok = false;
      continue;
    }
    const problem = await verifyDestination(target, destination, destination.manifest).catch((error: unknown) => describeError(error));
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
