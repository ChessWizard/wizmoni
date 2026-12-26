'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUPS } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import { BLOCK_HOURS_MAX, blockingReady, blockingSchema } from '@/core/security/blocks';
import { isSecurityCheck } from '@/core/security/checks';
import { describeError } from '@/core/format/errors';
import { scanNotifySchema, scanProfileSchema, scanScopeSchema } from '@/core/security/scans';
import { KEEP_DAYS, watchSchema } from '@/core/security/settings';
import type { PageOf } from '@/shared/lib/use-paged';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { AttackRow } from '@/services/security/attacks';
import { listAttacks } from '@/services/security/attacks';
import { BlockError, blockSource, liftBlock } from '@/services/security/blocks';
import { cancelScan, startProfile, startScan } from '@/services/security/engine';
import { patchSecuritySettings, securitySettings } from '@/services/security/scan';
import type { ScanRunRow } from '@/services/security/scans';
import { acceptRisk, deleteProfile, saveProfile, scanRuns, setProfileEnabled, withdrawRisk } from '@/services/security/scans';
import { closeAttack, watchProject } from '@/services/security/watch';
import '@/services/security/register';

export type ScanActionResult = { ok: string; id?: string; params?: Record<string, string | number> } | { error: string; params?: Record<string, string | number> };

const ACCEPT_DAYS = [30, 90, 180, 365];
const DAY = 86_400_000;

function refresh(): void {
  revalidatePath('/p', 'layout');
}

function issue(error: z.ZodError): string {
  return error.issues[0]?.message ?? 'form.error.invalid';
}

export async function startProfileAction(projectId: string, profileId: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.run', projectId);
  const started = await startProfile(projectId, profileId, 'manual', user.id);
  if (!started) return { error: 'security.error.missing' };
  if (!started.started) return { error: 'security.scan.busy' };
  await audit('security.scan.start', { profile: profileId, run: started.runId }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.scan.started', id: started.runId };
}

const oneOffSchema = z.object({ name: z.string().trim().min(1, 'security.scan.error.name').max(80, 'security.scan.error.name'), scope: scanScopeSchema, notify: scanNotifySchema });

export async function startScanAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.run', projectId);
  const parsed = oneOffSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const started = await startScan({ projectId, name: parsed.data.name, scope: parsed.data.scope, notify: parsed.data.notify, trigger: 'manual', userId: user.id });
  if (!started.started) return { error: 'security.scan.busy' };
  await audit('security.scan.start', { name: parsed.data.name, depth: parsed.data.scope.depth, resources: parsed.data.scope.resourceIds.length, run: started.runId }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.scan.started', id: started.runId };
}

export async function cancelScanAction(projectId: string, runId: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.run', projectId);
  if (!(await cancelScan(projectId, runId))) return { error: 'security.error.missing' };
  await audit('security.scan.cancel', { run: runId }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.scan.cancelled' };
}

export async function saveProfileAction(projectId: string, id: string | null, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const parsed = scanProfileSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const saved = await saveProfile(projectId, id, parsed.data, user.name || user.email).catch((error) => describeError(error));
  if (typeof saved === 'string') return { error: saved };
  if (!saved) return { error: 'security.error.missing' };
  await audit(id ? 'security.profile.update' : 'security.profile.create', { id: saved.id, name: saved.name, cron: saved.cron, depth: saved.scope.depth, enabled: saved.enabled }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.profile.saved', id: saved.id };
}

export async function toggleProfileAction(projectId: string, id: string, enabled: boolean): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const profile = await setProfileEnabled(projectId, id, enabled === true);
  if (!profile) return { error: 'security.error.missing' };
  await audit('security.profile.update', { id, name: profile.name, enabled: enabled === true }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.profile.saved' };
}

export async function deleteProfileAction(projectId: string, id: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const profile = await deleteProfile(projectId, id);
  if (!profile) return { error: 'security.error.missing' };
  await audit('security.profile.delete', { id, name: profile.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.profile.deleted' };
}

export async function loadRunsAction(projectId: string, cursor: string, profileId: string | null): Promise<PageOf<ScanRunRow>> {
  await requireFeature('security.scans', projectId);
  const page = await scanRuns(projectId, { before: Number(cursor) || null, profileId });
  return { items: page.rows, next: page.more ? String(page.rows[page.rows.length - 1].startedAt) : null };
}

const riskSchema = z.object({ resourceId: z.string().max(60).nullable(), check: z.string().refine(isSecurityCheck, 'form.error.invalid'), note: z.string().trim().min(3, 'security.accept.error.note').max(500, 'security.accept.error.note'), days: z.number().nullable().refine((value) => value === null || ACCEPT_DAYS.includes(value), 'security.accept.error.days') });

export async function acceptRiskAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.findings', projectId);
  const parsed = riskSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const until = parsed.data.days === null ? null : Date.now() + parsed.data.days * DAY;
  const row = await acceptRisk(projectId, { resourceId: parsed.data.resourceId, check: parsed.data.check, until, note: parsed.data.note }, user.name || user.email);
  if (!row) return { error: 'security.error.missing' };
  await audit('security.risk.accept', { check: row.check, resource: row.resource, note: parsed.data.note, until: until === null ? null : new Date(until).toISOString() }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.accepted' };
}

export async function withdrawRiskAction(projectId: string, input: { resourceId: string | null; check: string }): Promise<ScanActionResult> {
  const user = await requireFeature('security.findings', projectId);
  if (!isSecurityCheck(input.check)) return { error: 'form.error.invalid' };
  if (!(await withdrawRisk(projectId, { resourceId: input.resourceId, check: input.check }))) return { error: 'security.error.missing' };
  await audit('security.risk.withdraw', { check: input.check, resource: input.resourceId }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.reopened' };
}

export async function loadAttacksAction(projectId: string, cursor: string, filter: { status: string | null; group: string | null; resourceId: string | null; all: boolean }): Promise<PageOf<AttackRow>> {
  await requireFeature('security.attacks', projectId);
  const page = await listAttacks(projectId, {
    status: ATTACK_STATUSES.includes(filter.status as AttackStatus) ? (filter.status as AttackStatus) : null,
    group: ATTACK_GROUPS.includes(filter.group as AttackGroup) ? (filter.group as AttackGroup) : null,
    resourceId: filter.resourceId,
    minSeverity: filter.all ? null : 'WARN',
    before: Number(cursor) || null,
  });
  return { items: page.rows, next: page.more ? String(page.rows[page.rows.length - 1].lastSeenAt) : null };
}

export async function closeAttackAction(projectId: string, attackId: string, note: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.attacks.act', projectId);
  const text = String(note ?? '').trim();
  if (text.length < 3 || text.length > 500) return { error: 'security.accept.error.note' };
  const row = await closeAttack(projectId, attackId, user.name || user.email, text);
  if (!row) return { error: 'security.error.missing' };
  await audit('security.attack.dismiss', { id: attackId, type: row.type, note: text }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.attack.dismissed' };
}

export async function watchNowAction(projectId: string): Promise<ScanActionResult> {
  await requireFeature('security.scans.run', projectId);
  const { watch } = await securitySettings(projectId);
  if (!watch.enabled) return { error: 'security.watch.off' };
  try {
    if (!(await watchProject(projectId))) return { error: 'security.watch.busy' };
  } catch (error) {
    return { error: describeError(error) };
  }
  refresh();
  return { ok: 'security.watch.done' };
}

const blockInputSchema = z.object({ addresses: z.array(z.string().trim().min(2).max(60)).min(1, 'security.block.refusal.invalid').max(25), hours: z.number().int().min(0).max(BLOCK_HOURS_MAX), reason: z.string().trim().max(500), attackId: z.string().max(60).nullable() });

export async function blockAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  const parsed = blockInputSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const done: string[] = [];
  let failure: { error: string; params?: Record<string, string | number> } | null = null;
  for (const address of [...new Set(parsed.data.addresses)]) {
    try {
      const block = await blockSource(projectId, { address, hours: parsed.data.hours, reason: parsed.data.reason, attackId: parsed.data.attackId, origin: 'user', by: user.name || user.email });
      done.push(block.address);
    } catch (error) {
      failure = error instanceof BlockError ? { error: error.key, params: error.params } : { error: describeError(error) };
      if (!(error instanceof BlockError)) break;
    }
  }
  if (done.length) await audit('security.block.add', { addresses: done, hours: parsed.data.hours, reason: parsed.data.reason, attack: parsed.data.attackId }, { projectId, userId: user.id });
  refresh();
  if (failure) return failure;
  return { ok: 'security.block.done', params: { count: done.length } };
}

export async function liftBlockAction(projectId: string, blockId: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.attacks.block', projectId);
  try {
    const block = await liftBlock(projectId, blockId, user.name || user.email);
    if (!block) return { error: 'security.error.missing' };
    await audit('security.block.remove', { address: block.address, method: block.method }, { projectId, userId: user.id });
  } catch (error) {
    return { error: describeError(error) };
  }
  refresh();
  return { ok: 'security.block.lifted' };
}

export async function saveWatchAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const parsed = watchSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const [resources, channels] = await Promise.all([
    prisma.resource.findMany({ where: { projectId, id: { in: parsed.data.leftOut } }, select: { id: true } }),
    prisma.notificationChannel.findMany({ where: { projectId, id: { in: parsed.data.channelIds } }, select: { id: true } }),
  ]);
  const watch = { ...parsed.data, leftOut: resources.map((item) => item.id), channelIds: channels.map((item) => item.id) };
  await patchSecuritySettings(projectId, { watch });
  await audit('security.watch.settings', { enabled: watch.enabled, everyMin: watch.everyMin, minSeverity: watch.minSeverity, trusted: watch.allow.length, off: watch.off, leftOut: watch.leftOut.length }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}

export async function saveBlockingAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  const parsed = blockingSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const blocking = parsed.data;
  if (blocking.method !== 'manual') {
    if (!blockingReady(blocking)) return { error: 'security.block.error.account' };
    const credential = blocking.credentialId ? await prisma.credential.findFirst({ where: { id: blocking.credentialId, projectId }, select: { id: true } }) : null;
    if (blocking.credentialId && !credential) return { error: 'security.block.error.account' };
  }
  await patchSecuritySettings(projectId, { blocking });
  await audit('security.blocking.settings', { method: blocking.method, account: blocking.account, network: blocking.network, policy: blocking.policy, hours: blocking.hours, perHour: blocking.perHour }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}

export async function saveKeepAction(projectId: string, days: number): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  if (!(KEEP_DAYS as readonly number[]).includes(days)) return { error: 'form.error.invalid' };
  await patchSecuritySettings(projectId, { keepDays: days });
  await audit('security.settings', { keepDays: days }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}
