import { describeError } from '@/core/format/errors';
import { cloudOfConnection } from '@/core/providers/registry';
import { awsIdentity } from '@/services/aws/client';
import { azureSubscriptions } from '@/services/azure/client';
import { prisma } from '@/services/db/client';
import { gcpAuth } from '@/services/gcp/auth';
import { clusterToken } from '@/services/kubernetes/clouds';
import { httpJson } from '@/services/net/http';
import { connectionOf } from './connections';

/**
 * Prove a connection works by asking for the cheapest thing it can give: a Google access
 * token, who the AWS key belongs to, the Azure subscriptions, a Docker engine's version, a
 * Kubernetes API server's version. Nothing is changed.
 */
export async function testConnection(id: string): Promise<{ ok: true; detail: string; google?: boolean } | { ok: false; detail: string }> {
  try {
    const connection = await connectionOf(id);
    if (!connection) {
      const row = await prisma.credential.findUnique({ where: { id }, select: { kind: true } });
      const cloud = cloudOfConnection(row?.kind);
      if (cloud === 'aws') {
        const identity = await awsIdentity({ credentialId: id, region: '' });
        return { ok: true, detail: `${identity.account} · ${identity.arn}` };
      }
      if (cloud === 'azure') {
        const subscriptions = await azureSubscriptions(id);
        if (!subscriptions.length) return { ok: false, detail: 'The sign-in works, but it sees no subscription: give it the Reader role on one.' };
        return { ok: true, detail: subscriptions.slice(0, 5).map((item) => `${item.name} (${item.id})`).join(' · ') };
      }
      const auth = await gcpAuth(id);
      return { ok: true, detail: auth.quotaProject ?? '', google: true };
    }
    if (connection.kind === 'docker-engine' && connection.docker) {
      const docker = connection.docker;
      const tcp = docker.mode === 'tcp' && docker.host;
      const secure = Boolean(docker.tls?.ca || docker.tls?.cert || docker.tls?.insecure);
      const url = tcp ? `${(docker.host ?? '').replace(/^tcp:\/\//i, secure ? 'https://' : 'http://')}/version` : 'http://localhost/version';
      const version = await httpJson<{ Version?: string; ApiVersion?: string; Os?: string; Arch?: string }>(url, {
        socketPath: tcp ? undefined : docker.socketPath,
        timeoutMs: 8_000,
        tls: tcp ? { ca: docker.tls?.ca, cert: docker.tls?.cert, key: connection.secret ?? undefined, serverName: docker.tls?.serverName, insecure: docker.tls?.insecure } : undefined,
      });
      return { ok: true, detail: `Docker ${version.Version ?? '?'} · API ${version.ApiVersion ?? '?'} · ${version.Os ?? ''}/${version.Arch ?? ''}` };
    }
    if (connection.kind === 'kubernetes-cluster' && connection.kubernetes) {
      const cluster = connection.kubernetes;
      const token = cluster.through ? await clusterToken(cluster.through) : connection.secret;
      const version = await httpJson<{ gitVersion?: string; platform?: string }>(`${cluster.apiUrl.replace(/\/$/, '')}/version`, {
        timeoutMs: 8_000,
        headers: token ? { authorization: `Bearer ${token}` } : undefined,
        tls: { ca: cluster.tls?.ca, cert: cluster.tls?.cert, serverName: cluster.tls?.serverName, insecure: cluster.tls?.insecure },
      });
      return { ok: true, detail: `Kubernetes ${version.gitVersion ?? '?'} · ${version.platform ?? ''}` };
    }
    return { ok: false, detail: 'Unknown connection kind.' };
  } catch (error) {
    return { ok: false, detail: describeError(error) };
  }
}
