import type { ManagedStatus } from '@/core/certs/renewal';
import { describeError } from '@/core/format/errors';
import type { Reachable } from '@/services/hosts/access';
import { kubeJson } from '@/services/kubernetes/api';

/**
 * cert-manager certificates in the namespace a resource runs in: what they cover, whether
 * they are ready, when they expire and when cert-manager will renew them. Renewing now is what
 * `cmctl renew` does: the certificate gets an `Issuing` condition and cert-manager issues a new
 * one; the API server can check the change first without making it.
 */
export interface ManagedCertificate {
  name: string;
  secretName: string;
  dnsNames: string[];
  issuer: string;
  ready: boolean | null;
  readyMessage: string | null;
  notAfter: string | null;
  renewalTime: string | null;
  issuing: boolean;
  issuingMessage: string | null;
  revision: number | null;
  failedAttempts: number | null;
  lastFailureTime: string | null;
}

export interface Certificate {
  metadata: { name: string; generation?: number };
  spec?: { secretName?: string; dnsNames?: string[]; commonName?: string; issuerRef?: { name?: string; kind?: string } };
  status?: { notAfter?: string; renewalTime?: string; revision?: number; failedIssuanceAttempts?: number; lastFailureTime?: string; conditions?: { type: string; status: string; reason?: string; message?: string; lastTransitionTime?: string; observedGeneration?: number }[] };
}

export function managedOf(item: Certificate): ManagedCertificate {
  const ready = item.status?.conditions?.find((condition) => condition.type === 'Ready');
  const issuing = item.status?.conditions?.find((condition) => condition.type === 'Issuing' && condition.status === 'True');
  return {
    name: item.metadata.name,
    secretName: item.spec?.secretName ?? '',
    dnsNames: item.spec?.dnsNames ?? (item.spec?.commonName ? [item.spec.commonName] : []),
    issuer: `${item.spec?.issuerRef?.kind ?? 'Issuer'}/${item.spec?.issuerRef?.name ?? ''}`,
    ready: ready ? ready.status === 'True' : null,
    readyMessage: ready?.message ?? null,
    notAfter: item.status?.notAfter ?? null,
    renewalTime: item.status?.renewalTime ?? null,
    issuing: Boolean(issuing),
    issuingMessage: issuing?.message ?? null,
    revision: typeof item.status?.revision === 'number' ? item.status.revision : null,
    failedAttempts: typeof item.status?.failedIssuanceAttempts === 'number' ? item.status.failedIssuanceAttempts : null,
    lastFailureTime: item.status?.lastFailureTime ?? null,
  };
}

export function statusOf(certificate: ManagedCertificate): ManagedStatus {
  return {
    ready: certificate.ready,
    readyMessage: certificate.readyMessage,
    notAfter: certificate.notAfter,
    issuing: certificate.issuing,
    issuingMessage: certificate.issuingMessage,
    revision: certificate.revision,
    failedAttempts: certificate.failedAttempts,
    lastFailureTime: certificate.lastFailureTime,
  };
}

function path(target: Reachable, name?: string): string {
  const namespace = encodeURIComponent(target.kube?.namespace || 'default');
  return `/apis/cert-manager.io/v1/namespaces/${namespace}/certificates${name ? `/${encodeURIComponent(name)}` : ''}`;
}

export async function managedCertificates(target: Reachable): Promise<{ certificates: ManagedCertificate[]; error: string | null }> {
  if (!target.kube) return { certificates: [], error: null };
  try {
    const list = await kubeJson<{ items: Certificate[] }>(target.kube, target.platformSecret, path(target));
    return {
      error: null,
      certificates: list.items.map(managedOf),
    };
  } catch (error) {
    const message = describeError(error);
    return { certificates: [], error: /404/.test(message) ? 'certs.manager.notInstalled' : message };
  }
}

export async function renewManagedCertificate(target: Reachable, name: string, dryRun: boolean): Promise<void> {
  if (!target.kube) throw new Error('cert-manager certificates live in Kubernetes.');
  const certificate = await kubeJson<Certificate>(target.kube, target.platformSecret, path(target, name));
  const conditions = (certificate.status?.conditions ?? []).filter((condition) => condition.type !== 'Issuing');
  conditions.push({
    type: 'Issuing',
    status: 'True',
    reason: 'ManuallyTriggered',
    message: 'Certificate re-issuance manually triggered from wizmoni',
    lastTransitionTime: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    observedGeneration: certificate.metadata.generation,
  });
  await kubeJson(target.kube, target.platformSecret, `${path(target, name)}/status`, { method: 'PATCH', body: { status: { conditions } }, dryRun });
}
