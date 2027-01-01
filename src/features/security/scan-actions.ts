'use server';

import { revalidatePath } from '@/services/panel/revalidate';
import { z } from 'zod';
import type { AttackGroup } from '@/core/security/attacks';
import { ATTACK_GROUPS } from '@/core/security/attacks';
import type { AttackStatus } from '@/core/security/campaigns';
import { ATTACK_STATUSES } from '@/core/security/campaigns';
import { ownCheckSchema } from '@/core/security/own-checks';
import { isResultCheck } from '@/core/security/results';
import { describeError } from '@/core/format/errors';
import { scanProfileSchema } from '@/core/security/scans';
import { KEEP_DAYS, watchSchema } from '@/core/security/settings';
import type { PageOf } from '@/shared/lib/use-paged';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import type { AttackRow } from '@/services/security/attacks';
import { listAttacks } from '@/services/security/attacks';
import { cancelScan, startProfile, startScan } from '@/services/security/engine';
import { deleteImport } from '@/services/security/imports';
import type { OwnTrial } from '@/services/security/own-checks';
import { deleteOwnCheck, ownCheckProblem, saveOwnCheck, setOwnCheckEnabled, tryOwnCheck } from '@/services/security/own-checks';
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

const oneOffSchema = scanProfileSchema.pick({ name: true, scope: true, notify: true, report: true });

export async function startScanAction(projectId: string, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.run', projectId);
  const parsed = oneOffSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  const started = await startScan({ projectId, name: parsed.data.name, scope: parsed.data.scope, notify: parsed.data.notify, report: parsed.data.report, trigger: 'manual', userId: user.id });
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

export async function deleteImportAction(projectId: string, runId: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const run = await deleteImport(projectId, runId);
  if (!run) return { error: 'security.error.missing' };
  await audit('security.scan.import.delete', { run: runId, name: run.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.import.deleted' };
}

export async function saveOwnCheckAction(projectId: string, id: string | null, input: unknown): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const parsed = ownCheckSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  try {
    const saved = await saveOwnCheck(projectId, id, parsed.data, user.name || user.email);
    await audit(id ? 'security.check.update' : 'security.check.create', { id: saved.id, name: saved.name, kind: saved.kind, severity: saved.severity, enabled: saved.enabled }, { projectId, userId: user.id });
    refresh();
    return { ok: 'security.own.saved', id: saved.id };
  } catch (error) {
    return { error: ownCheckProblem(error) };
  }
}

export type OwnTrialResult = { trials: OwnTrial[] } | { error: string };

export async function tryOwnCheckAction(projectId: string, id: string | null, input: unknown): Promise<OwnTrialResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const parsed = ownCheckSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error) };
  try {
    const trials = await tryOwnCheck(projectId, id, parsed.data);
    await audit('security.check.try', { name: parsed.data.name, kind: parsed.data.kind, resources: trials.length }, { projectId, userId: user.id });
    return { trials };
  } catch (error) {
    return { error: ownCheckProblem(error) };
  }
}

export async function toggleOwnCheckAction(projectId: string, id: string, enabled: boolean): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const check = await setOwnCheckEnabled(projectId, id, enabled === true);
  if (!check) return { error: 'security.error.missing' };
  await audit('security.check.update', { id, name: check.name, enabled: enabled === true }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.own.saved' };
}

export async function deleteOwnCheckAction(projectId: string, id: string): Promise<ScanActionResult> {
  const user = await requireFeature('security.scans.manage', projectId);
  const check = await deleteOwnCheck(projectId, id);
  if (!check) return { error: 'security.error.missing' };
  await audit('security.check.delete', { id, name: check.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.own.deleted' };
}

export async function loadRunsAction(projectId: string, cursor: string, profileId: string | null): Promise<PageOf<ScanRunRow>> {
  await requireFeature('security.scans', projectId);
  const page = await scanRuns(projectId, { before: Number(cursor) || null, profileId });
  return { items: page.rows, next: page.more ? String(page.rows[page.rows.length - 1].startedAt) : null };
}

const riskSchema = z.object({ resourceId: z.string().max(60).nullable(), check: z.string().refine(isResultCheck, 'form.error.invalid'), note: z.string().trim().min(3, 'security.accept.error.note').max(500, 'security.accept.error.note'), days: z.number().nullable().refine((value) => value === null || ACCEPT_DAYS.includes(value), 'security.accept.error.days') });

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
  if (!isResultCheck(input.check)) return { error: 'form.error.invalid' };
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

export async function saveKeepAction(projectId: string, days: number): Promise<ScanActionResult> {
  const user = await requireFeature('security.settings', projectId);
  if (!(KEEP_DAYS as readonly number[]).includes(days)) return { error: 'form.error.invalid' };
  await patchSecuritySettings(projectId, { keepDays: days });
  await audit('security.settings', { keepDays: days }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}
