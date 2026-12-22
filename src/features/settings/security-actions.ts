'use server';

import { revalidatePath } from 'next/cache';
import type { AuditExportInput } from '@/core/audit/export';
import { destinationOf } from '@/core/audit/export';
import type { SsoInput } from '@/core/auth/sso';
import { normalizeIssuer, ssoInputSchema, ssoNeedsOwner } from '@/core/auth/sso';
import { describeError } from '@/core/format/errors';
import { AuditExportError, deleteAuditExport, runAuditExport, saveAuditExport, setAuditExportEnabled, testAuditExport } from '@/services/audit/export';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { saveSsoSettings, SsoError, ssoSettings, testSso } from '@/services/auth/sso';

export type SecurityActionResult = { ok: string; detail?: string; count?: number } | { error: string; detail?: string };

function issueKey(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'issues' in error && Array.isArray((error as { issues: unknown[] }).issues)) {
    const first = (error as { issues: { message?: string }[] }).issues[0];
    if (first?.message && /^[a-zA-Z]+\.[a-zA-Z.]+$/.test(first.message)) return first.message;
  }
  return fallback;
}

export async function saveSsoAction(input: SsoInput): Promise<SecurityActionResult> {
  const user = await requirePermission('admin');
  const parsed = ssoInputSchema.safeParse(input);
  if (!parsed.success) return { error: issueKey(parsed.error, 'sso.error.invalid') };
  const blocked = user.role === 'OWNER' ? null : ssoNeedsOwner(await ssoSettings(), parsed.data);
  if (blocked) return { error: blocked };
  try {
    const saved = await saveSsoSettings(parsed.data);
    await audit('sso.saved', { enabled: saved.enabled, provider: saved.provider, issuer: saved.issuer, domains: saved.domains, autoCreate: saved.autoCreate, defaultRole: saved.defaultRole, syncRoles: saved.syncRoles, passwordLogin: saved.passwordLogin, secretChanged: Boolean(parsed.data.clientSecret.trim()) }, { userId: user.id });
    revalidatePath('/settings');
    return { ok: 'sso.saved' };
  } catch (error) {
    return { error: error instanceof SsoError ? error.key : 'sso.error.invalid', detail: error instanceof SsoError ? undefined : describeError(error) };
  }
}

export async function testSsoAction(provider: 'google' | 'oidc', issuer: string): Promise<SecurityActionResult> {
  await requirePermission('admin');
  const normalized = normalizeIssuer(provider, issuer);
  if (!/^https:\/\//i.test(normalized)) return { error: 'sso.error.issuer' };
  try {
    const result = await testSso({ issuer: normalized });
    return { ok: 'sso.test.ok', detail: new URL(result.authorization).host, count: result.keys };
  } catch (error) {
    return { error: 'sso.test.failed', detail: error instanceof SsoError ? error.key : describeError(error) };
  }
}

export async function saveAuditExportAction(input: AuditExportInput, id: string | null): Promise<SecurityActionResult> {
  const user = await requirePermission('admin');
  try {
    const saved = await saveAuditExport(input, id);
    await audit(id ? 'auditExport.updated' : 'auditExport.created', { name: input.name, kind: input.config.kind, destination: destinationOf(input.config as Parameters<typeof destinationOf>[0]), start: id ? undefined : (input.start ?? 'now') }, { userId: user.id });
    revalidatePath('/settings');
    return { ok: 'auditExport.saved', detail: saved.id };
  } catch (error) {
    if (error instanceof AuditExportError) return { error: error.key };
    return { error: issueKey(error, 'auditExport.error.invalid') };
  }
}

export async function deleteAuditExportAction(id: string): Promise<SecurityActionResult> {
  const user = await requirePermission('admin');
  const removed = await deleteAuditExport(id);
  if (!removed) return { error: 'auditExport.error.missing' };
  await audit('auditExport.deleted', { name: removed.name, kind: removed.kind }, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'auditExport.deleted' };
}

export async function toggleAuditExportAction(id: string, enabled: boolean): Promise<SecurityActionResult> {
  const user = await requirePermission('admin');
  const row = await setAuditExportEnabled(id, enabled);
  if (!row) return { error: 'auditExport.error.missing' };
  await audit(enabled ? 'auditExport.enabled' : 'auditExport.disabled', { name: row.name, kind: row.kind }, { userId: user.id });
  revalidatePath('/settings');
  return { ok: enabled ? 'auditExport.enabledNow' : 'auditExport.disabledNow' };
}

export async function runAuditExportAction(id: string): Promise<SecurityActionResult> {
  await requirePermission('admin');
  const result = await runAuditExport(id);
  revalidatePath('/settings');
  if (result.busy) return { error: 'auditExport.busy' };
  if (result.error) return { error: 'auditExport.runFailed', detail: result.error };
  return { ok: 'auditExport.ran', count: result.sent };
}

export async function testAuditExportAction(id: string): Promise<SecurityActionResult> {
  const user = await requirePermission('admin');
  try {
    await testAuditExport(id, user.email);
    await audit('auditExport.tested', { id, ok: true }, { userId: user.id });
    return { ok: 'auditExport.tested' };
  } catch (error) {
    const detail = error instanceof AuditExportError ? error.key : describeError(error);
    await audit('auditExport.tested', { id, ok: false, error: detail }, { userId: user.id });
    return { error: 'auditExport.testFailed', detail };
  }
}
