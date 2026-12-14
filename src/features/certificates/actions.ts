'use server';

import { revalidatePath } from 'next/cache';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { renewManagedCertificate } from '@/services/certs/cert-manager';
import { refreshCertificates } from '@/services/certs/check';
import { reachable } from '@/services/hosts/access';
import { notifyChange } from '@/services/notifications/changes';
import { clusterMembers, getResource } from '@/services/resources/repo';

/** Check every TLS address of a resource (each member's for a cluster) now, instead of waiting for the hourly check. */
export async function checkCertificatesAction(resourceId: string): Promise<{ ok: true } | { error: string }> {
  await requirePermission('operate', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'certs.error.missing' };
  const ids = resource.kind === 'cluster' ? (await clusterMembers(resource.id)).map((member) => member.id) : [resource.id];
  await Promise.all(ids.map((id) => refreshCertificates(id)));
  revalidatePath('/p', 'layout');
  return { ok: true };
}

/** Ask cert-manager to issue a certificate again now; a dry run has the API server check the request first. */
export async function renewCertificateAction(resourceId: string, name: string, dryRun: boolean): Promise<{ ok: true; dryRun: boolean } | { error: string }> {
  const user = await requirePermission('operate', { resource: resourceId });
  const resource = await getResource(resourceId);
  if (!resource) return { error: 'certs.error.missing' };
  try {
    await renewManagedCertificate(await reachable(resource), name, dryRun);
    if (!dryRun) {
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
