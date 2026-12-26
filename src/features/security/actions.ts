'use server';

import { revalidatePath } from 'next/cache';
import type { ProjectRole } from '@/core/auth/access';
import { canChangeMember, canGrant, effectiveRole, isProjectRole } from '@/core/auth/access';
import type { ClaimOverrides, Claims } from '@/core/auth/claims';
import { CONSOLE_AREAS, FULL_CLAIMS, claimChanges, claimsOf, featureChanges, givesTooMuch, isArea, limited, overridesOn, parseClaims } from '@/core/auth/claims';
import { areaOf, isFeature } from '@/core/auth/features';
import { parseAlert } from '@/core/certs/types';
import { describeError } from '@/core/format/errors';
import { securitySettingsInputSchema } from '@/core/security/settings';
import { audit } from '@/services/audit/log';
import { saveMemberClaims, saveProjectLimits, setProjectRestricted, setProjectRole } from '@/services/auth/access';
import { claimsWithoutLimits, roleTemplates } from '@/services/auth/claims';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { replaceServiceAccountKey, rotateIngestToken } from '@/services/security/rotate';
import { acceptSecurityItem, evaluateSecurity, isScanning, refreshInventory, reopenSecurityItem, saveSecuritySettings, scanSecurity, setSecurityItemAlert } from '@/services/security/scan';

export type SecurityResult = { ok: string; detail?: string } | { error: string; detail?: string };

const ACCEPT_DAYS = [7, 30, 90, 180, 365] as const;
const DAY = 86_400_000;

function refresh(): void {
  revalidatePath('/p', 'layout');
}

export async function scanSecurityAction(projectId: string): Promise<SecurityResult> {
  const user = await requireFeature('security.scans.run', projectId);
  if (isScanning(projectId)) return { error: 'security.busy' };
  try {
    const outcome = await scanSecurity(projectId);
    await audit('security.scan', { found: outcome.found, accounts: outcome.accounts, errors: outcome.errors.length }, { projectId, userId: user.id });
    refresh();
    return { ok: 'security.scanned', detail: String(outcome.found) };
  } catch (error) {
    return { error: 'security.scanFailed', detail: describeError(error).slice(0, 300) };
  }
}

export async function acceptSecurityItemAction(projectId: string, id: string, input: { note: string; days: number | null }): Promise<SecurityResult> {
  const user = await requireFeature('security.findings', projectId, id ? { securityItem: id } : null);
  const note = (input.note ?? '').trim();
  if (note.length < 3 || note.length > 500) return { error: 'security.accept.error.note' };
  if (input.days !== null && !(ACCEPT_DAYS as readonly number[]).includes(input.days)) return { error: 'security.accept.error.days' };
  const now = Date.now();
  const until = input.days === null ? null : now + input.days * DAY;
  const row = await acceptSecurityItem(projectId, id, user.name || user.email, note, until, now);
  if (!row) return { error: 'security.error.missing' };
  await audit('security.accept', { id, name: row.name, note, until: until === null ? null : new Date(until).toISOString() }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.accepted' };
}

export async function reopenSecurityItemAction(projectId: string, id: string): Promise<SecurityResult> {
  const user = await requireFeature('security.findings', projectId, id ? { securityItem: id } : null);
  const row = await reopenSecurityItem(projectId, id);
  if (!row) return { error: 'security.error.missing' };
  await audit('security.reopen', { id, name: row.name }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.reopened' };
}

export async function saveSecuritySettingsAction(projectId: string, input: unknown): Promise<SecurityResult> {
  const user = await requireFeature('security.settings', projectId);
  const parsed = securitySettingsInputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'form.error.invalid' };
  const saved = await saveSecuritySettings(projectId, parsed.data);
  await audit('security.settings', { keyRotationDays: saved.keyRotationDays, secretRotationDays: saved.secretRotationDays, warnDays: saved.warnDays, critDays: saved.critDays, exposureScan: saved.exposureScan }, { projectId, userId: user.id });
  refresh();
  return { ok: 'security.settings.saved' };
}

export async function rotateIngestTokenAction(projectId: string, id: string): Promise<{ token: string; graceUntil: number } | { error: string }> {
  const user = await requireFeature('security.keys.replace', projectId, id ? { ingestToken: id } : null);
  const rotated = await rotateIngestToken(projectId, id, user.id);
  if (!rotated) return { error: 'ingest.error.missing' };
  await audit('ingestToken.rotated', { id: rotated.previous.id, newId: rotated.row.id, name: rotated.row.name, prefix: rotated.row.prefix, graceUntil: new Date(rotated.graceUntil).toISOString() }, { projectId, userId: user.id });
  await refreshInventory(projectId);
  await evaluateSecurity(projectId);
  refresh();
  return { token: rotated.token, graceUntil: rotated.graceUntil };
}

export async function replaceKeyAction(projectId: string, credentialId: string, keyText: string): Promise<SecurityResult> {
  const user = await requireFeature('security.keys.replace', projectId, credentialId ? { credential: credentialId } : null);
  if (!keyText.trim() || keyText.length > 20_000) return { error: 'security.rotate.error.file' };
  const result = await replaceServiceAccountKey(projectId, credentialId, keyText);
  if ('error' in result) return { error: result.error };
  await audit('credential.rotated', { id: credentialId, email: result.email }, { projectId, userId: user.id });
  await refreshInventory(projectId);
  await evaluateSecurity(projectId);
  refresh();
  return { ok: 'security.rotate.replaced' };
}

export async function setMemberRoleAction(projectId: string, userId: string, role: ProjectRole | null): Promise<SecurityResult> {
  const actor = await requireFeature('security.members.manage', projectId);
  if (role !== null && !isProjectRole(role)) return { error: 'form.error.invalid' };
  const [project, target, member] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, allProjects: true } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } }, select: { role: true } }),
  ]);
  if (!project || !target) return { error: 'members.error.missing' };
  const current = member && isProjectRole(member.role) ? member.role : null;
  if (!canChangeMember(actor.role, actor.id, { userId: target.id, globalRole: target.role, effective: effectiveRole(target.role, current, project.restricted, target.allProjects) })) return { error: 'members.error.forbidden' };
  if (role !== null && !canGrant(actor.role, role)) return { error: 'members.error.above' };
  await setProjectRole(projectId, target.id, role, actor.name || actor.email);
  await audit('project.member', { email: target.email, from: current, to: role }, { projectId, userId: actor.id });
  refresh();
  return { ok: 'members.saved' };
}

function forProject(overrides: ClaimOverrides): ClaimOverrides {
  return Object.fromEntries(Object.entries(overrides).filter(([key]) => !CONSOLE_AREAS.includes(isFeature(key) ? areaOf(key) : isArea(key) ? key : 'bots'))) as ClaimOverrides;
}

function changesBetween(before: Claims, after: Claims) {
  return { changes: claimChanges(before, after).map(({ area, from, to }) => ({ area, from, to })), features: featureChanges(before, after) };
}

export async function saveMemberClaimsAction(projectId: string, userId: string, input: ClaimOverrides): Promise<SecurityResult> {
  const actor = await requireFeature('security.members.manage', projectId);
  const [project, target, member, templates, own] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { restricted: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, role: true, claims: true, allProjects: true } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } }, select: { role: true, claims: true } }),
    roleTemplates(),
    claimsWithoutLimits(actor.id, projectId),
  ]);
  if (!project || !target || !own) return { error: 'members.error.missing' };
  const current = member && isProjectRole(member.role) ? member.role : null;
  const effective = effectiveRole(target.role, current, project.restricted, target.allProjects);
  if (!canChangeMember(actor.role, actor.id, { userId: target.id, globalRole: target.role, effective })) return { error: 'members.error.forbidden' };
  if (!effective || !isProjectRole(effective)) return { error: 'members.error.noAccess' };
  const base = claimsOf(effective, templates, parseClaims(target.claims), target.role);
  const before: Claims = { ...base, ...parseClaims(member?.claims) };
  const wanted: Claims = { ...base, ...forProject(parseClaims(input)) };
  if (givesTooMuch(own, wanted, [base, before])) return { error: 'users.error.above' };
  const overrides = overridesOn(base, wanted);
  if (!current && Object.keys(overrides).length) await setProjectRole(projectId, target.id, effective, actor.name || actor.email);
  await saveMemberClaims(projectId, target.id, overrides);
  await audit('project.member.claims', { email: target.email, ...changesBetween(before, wanted) }, { projectId, userId: actor.id });
  refresh();
  return { ok: 'members.claims.saved' };
}

export async function saveProjectLimitsAction(projectId: string, input: ClaimOverrides): Promise<SecurityResult> {
  const actor = await requireFeature('security.members.manage', projectId);
  const [project, own] = await Promise.all([prisma.project.findUnique({ where: { id: projectId }, select: { claims: true } }), claimsWithoutLimits(actor.id, projectId)]);
  if (!project || !own) return { error: 'members.error.missing' };
  const before = limited(FULL_CLAIMS, parseClaims(project.claims));
  const limits = overridesOn(FULL_CLAIMS, { ...FULL_CLAIMS, ...forProject(parseClaims(input)) });
  const wanted = limited(FULL_CLAIMS, limits);
  if (givesTooMuch(own, wanted, [before])) return { error: 'users.error.above' };
  await saveProjectLimits(projectId, limits);
  await audit('project.limits', changesBetween(before, wanted), { projectId, userId: actor.id });
  refresh();
  return { ok: 'members.limits.saved' };
}

export async function setRestrictedAction(projectId: string, restricted: boolean): Promise<SecurityResult> {
  const actor = await requireFeature('security.members.manage', projectId);
  const self = await prisma.user.findUnique({ where: { id: actor.id }, select: { role: true } });
  let added = false;
  if (restricted && self && self.role !== 'OWNER') {
    const member = await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId: actor.id } }, select: { role: true } });
    if (!member) {
      await setProjectRole(projectId, actor.id, actor.role === 'OWNER' ? 'ADMIN' : (actor.role as ProjectRole), actor.name || actor.email);
      added = true;
    }
  }
  await setProjectRestricted(projectId, restricted);
  await audit('project.restricted', { restricted, selfAdded: added }, { projectId, userId: actor.id });
  refresh();
  return { ok: restricted ? (added ? 'members.restrictedSelf' : 'members.restricted') : 'members.open' };
}

export async function setSecurityItemAlertAction(projectId: string, id: string, input: unknown): Promise<SecurityResult> {
  const user = await requireFeature('security.settings', projectId, id ? { securityItem: id } : null);
  const alert = parseAlert(input);
  if (alert && 'error' in alert) return { error: alert.error };
  const saved = await setSecurityItemAlert(projectId, id, alert);
  if (!saved) return { error: 'security.error.missing' };
  await audit('security.alerts', { name: saved.name, mode: alert?.mode ?? 'default' }, { projectId, userId: user.id });
  refresh();
  return { ok: 'certs.alert.saved' };
}
