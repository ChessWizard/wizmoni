'use server';

import { revalidatePath } from 'next/cache';
import { parseAlert } from '@/core/certs/types';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { managedCertificates, renewManagedCertificate } from '@/services/certs/cert-manager';
import { applyAlert, forgetCertificates, refreshCertificates } from '@/services/certs/check';
import { checkKey, findCertificate, isUploadKind, projectResourceIds, publicPem, recordRenewal, removeUpload, saveUpload, setAlert, setUsage } from '@/services/certs/store';
import { prisma } from '@/services/db/client';
import { reachable } from '@/services/hosts/access';
import { evaluateSecurity, refreshInventory } from '@/services/security/scan';
import { notifyChange } from '@/services/notifications/changes';
import { clusterMembers, getResource } from '@/services/resources/repo';

/** Check every TLS address of a resource (each member's for a cluster) now, instead of waiting for the hourly check. */
export async function checkCertificatesAction(resourceId: string): Promise<{ ok: true } | { error: string }> {
  await requireFeature('resources.certificates.renew', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'certs.error.missing' };
  const ids = resource.kind === 'cluster' ? (await clusterMembers(resource.id)).map((member) => member.id) : [resource.id];
  await Promise.all(ids.map((id) => refreshCertificates(id, { force: true })));
  revalidatePath('/p', 'layout');
  return { ok: true };
}

/** Ask cert-manager to issue a certificate again now; a dry run has the API server check the request first. */
export async function renewCertificateAction(resourceId: string, name: string, dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requireFeature('resources.certificates.renew', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'certs.error.missing' };
  try {
    const target = await reachable(resource);
    const before = dryRun ? null : (await managedCertificates(target)).certificates.find((item) => item.name === name) ?? null;
    await renewManagedCertificate(target, name, dryRun);
    if (!dryRun) {
      await recordRenewal(resource.projectId, resource.id, { via: 'cert-manager', name, requestedAt: Date.now(), by: user.name, previousNotAfter: before?.notAfter ?? null, previousRevision: before?.revision ?? null });
      await audit('certificate.renewed', { name: resource.name, certificate: name, via: 'cert-manager' }, { projectId: resource.projectId, userId: user.id });
      await notifyChange({
        resource,
        kind: 'change.certificate',
        titleKey: 'notif.change.certificate.title',
        bodyKey: 'notif.change.certificate.body',
        params: { certificate: name },
        page: 'certificates',
        by: user,
      });
      revalidatePath('/p', 'layout');
    }
    return { ok: true, dryRun };
  } catch (error) {
    return { error: describeError(error) };
  }
}

export type CertificateResult = { ok: true; id?: string; warnings?: string[] } | { error: string };

export interface UploadPayload {
  id?: string | null;
  name: string;
  kind: string;
  pem: string;
  key?: string;
  passphrase?: string;
  usage: string[];
}

async function recheck(projectId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const rows = await prisma.resource.findMany({ where: { projectId, OR: [{ id: { in: ids } }, { clusterId: { in: ids } }, { stackId: { in: ids } }] }, select: { id: true } });
  for (const row of rows) forgetCertificates(row.id);
}

async function afterChange(projectId: string, ids: string[]): Promise<void> {
  await recheck(projectId, ids);
  await refreshInventory(projectId).catch(() => undefined);
  await evaluateSecurity(projectId).catch(() => undefined);
  revalidatePath('/p', 'layout');
}

export async function uploadCertificateAction(projectId: string, payload: UploadPayload): Promise<CertificateResult> {
  const user = await requireFeature('resources.certificates.manage', projectId);
  if (!payload || typeof payload !== 'object' || !isUploadKind(payload.kind) || typeof payload.pem !== 'string' || typeof payload.name !== 'string') return { error: 'certs.error.input' };
  const usage = await projectResourceIds(projectId, Array.isArray(payload.usage) ? payload.usage : []);
  if (!usage) return { error: 'certs.error.usage' };
  const id = typeof payload.id === 'string' && payload.id ? payload.id : null;
  const previous = id ? await findCertificate(projectId, id) : null;
  if (id && !previous) return { error: 'certs.error.missing' };
  const saved = await saveUpload(projectId, { name: payload.name, kind: payload.kind, pem: payload.pem, key: typeof payload.key === 'string' ? payload.key : undefined, passphrase: typeof payload.passphrase === 'string' ? payload.passphrase : undefined }, usage, user.name, id);
  if ('error' in saved) return saved;
  await audit(id ? 'certificate.replaced' : 'certificate.uploaded', { name: payload.name.trim(), kind: payload.kind, usage: usage.length }, { projectId, userId: user.id });
  const previousUsage = Array.isArray(previous?.usage) ? (previous.usage as unknown[]).filter((item): item is string => typeof item === 'string') : [];
  await afterChange(projectId, [...new Set([...usage, ...previousUsage])]);
  return { ok: true, id: saved.id, warnings: saved.warnings };
}

export async function setCertificateUsageAction(projectId: string, id: string, ids: string[]): Promise<CertificateResult> {
  const user = await requireFeature('resources.certificates.manage', projectId);
  const row = await findCertificate(projectId, id);
  if (!row || row.source !== 'uploaded') return { error: 'certs.error.missing' };
  const usage = await projectResourceIds(projectId, Array.isArray(ids) ? ids : []);
  if (!usage) return { error: 'certs.error.usage' };
  const previous = Array.isArray(row.usage) ? (row.usage as unknown[]).filter((item): item is string => typeof item === 'string') : [];
  await setUsage(projectId, id, usage);
  await audit('certificate.usage', { name: row.name, usage: usage.length }, { projectId, userId: user.id });
  await afterChange(projectId, [...new Set([...usage, ...previous])]);
  return { ok: true };
}

export async function deleteCertificateAction(projectId: string, id: string): Promise<CertificateResult> {
  const user = await requireFeature('resources.certificates.manage', projectId);
  const removed = await removeUpload(projectId, id);
  if (!removed) return { error: 'certs.error.missing' };
  await audit('certificate.deleted', { name: removed.name }, { projectId, userId: user.id });
  await afterChange(projectId, removed.usage);
  return { ok: true };
}

export async function certificatePemAction(projectId: string, id: string): Promise<{ name: string; pem: string } | { error: string }> {
  await requireFeature('resources.certificates', projectId);
  const found = await publicPem(projectId, id);
  return found ?? { error: 'certs.error.missing' };
}

export async function validateCertificateKeyAction(projectId: string, id: string, key: string, passphrase: string): Promise<{ matches: boolean } | { error: string }> {
  await requireFeature('resources.certificates.renew', projectId);
  if (typeof key !== 'string' || typeof passphrase !== 'string') return { error: 'certs.error.input' };
  return checkKey(projectId, id, key, passphrase);
}

export async function setCertificateAlertAction(projectId: string, id: string, input: unknown): Promise<CertificateResult> {
  const user = await requireFeature('resources.certificates.manage', projectId);
  const alert = parseAlert(input);
  if (alert && 'error' in alert) return alert;
  const saved = await setAlert(projectId, id, alert);
  if (!saved) return { error: 'certs.error.missing' };
  if (saved.resourceId && saved.address) applyAlert(saved.resourceId, saved.address, alert);
  await audit('certificate.alerts', { name: saved.name, mode: alert?.mode ?? 'default' }, { projectId, userId: user.id });
  await evaluateSecurity(projectId).catch(() => undefined);
  revalidatePath('/p', 'layout');
  return { ok: true };
}
