import type { ConnectionKind, DockerConnection, KubernetesConnection } from '@/core/providers/registry';
import { dockerConnectionSchema, kubernetesConnectionSchema } from '@/core/providers/registry';
import type { WorkerSecret } from '@/core/resources/kinds';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import type { PlatformTarget } from '@/services/platforms/workers';
import { foreignAddress } from '@/services/remote/addresses';

/**
 * Connections to engines a project runs on, other than Google Cloud keys: a Docker engine
 * (its socket or its TLS port) and a Kubernetes API. Stored like any credential: the
 * address in the clear, the private key or token encrypted. A worker or API that names one
 * takes its address from it, so ten services on one engine share one connection.
 */
export type ConnectionInput =
  | { kind: 'docker-engine'; name: string; docker: DockerConnection; secret?: string }
  | { kind: 'kubernetes-cluster'; name: string; kubernetes: KubernetesConnection; secret?: string };

export function connectionLabel(kind: string, meta: Record<string, unknown>): string {
  if (kind === 'docker-engine') {
    const docker = meta.docker as DockerConnection | undefined;
    return docker?.mode === 'tcp' ? docker.host ?? '' : `unix://${docker?.socketPath ?? ''}`;
  }
  if (kind === 'kubernetes-cluster') return (meta.kubernetes as KubernetesConnection | undefined)?.apiUrl ?? '';
  return typeof meta.label === 'string' ? meta.label : '';
}

export async function createConnection(projectId: string, input: ConnectionInput) {
  const meta = input.kind === 'docker-engine' ? { docker: dockerConnectionSchema.parse(input.docker) } : { kubernetes: kubernetesConnectionSchema.parse(input.kubernetes) };
  if (await foreignAddress(projectId, meta)) throw new Error('remote.error.otherProject');
  return prisma.credential.create({
    data: {
      projectId,
      name: input.name.trim(),
      kind: input.kind,
      secret: input.secret?.trim() ? encryptSecret(input.secret.trim()) : null,
      meta: { ...meta, label: connectionLabel(input.kind, meta) },
    },
  });
}

interface StoredConnection {
  kind: ConnectionKind;
  docker?: DockerConnection;
  kubernetes?: KubernetesConnection;
  secret: string | null;
}

export async function connectionOf(id: string): Promise<StoredConnection | null> {
  const row = await prisma.credential.findUnique({ where: { id } });
  if (!row || (row.kind !== 'docker-engine' && row.kind !== 'kubernetes-cluster')) return null;
  const meta = (row.meta ?? {}) as { docker?: DockerConnection; kubernetes?: KubernetesConnection };
  return { kind: row.kind, docker: meta.docker, kubernetes: meta.kubernetes, secret: decryptSecret(row.secret) };
}

/** A service's platform target with the address and key of the connection it names, when it names one. */
export async function withConnection(config: PlatformTarget, credentialId: string | null, secret: WorkerSecret): Promise<{ config: PlatformTarget; secret: WorkerSecret }> {
  if (!credentialId || (config.platform !== 'docker' && config.platform !== 'kubernetes')) return { config, secret };
  const connection = await connectionOf(credentialId);
  if (!connection) return { config, secret };
  if (config.platform === 'docker' && connection.docker) {
    const docker = connection.docker;
    return {
      config: {
        ...config,
        docker: {
          ...config.docker,
          host: docker.mode === 'tcp' ? docker.host ?? '' : '',
          socketPath: docker.mode === 'socket' ? docker.socketPath ?? config.docker.socketPath : config.docker.socketPath,
          tls: { ...config.docker.tls, ca: docker.tls?.ca ?? '', cert: docker.tls?.cert ?? '', serverName: docker.tls?.serverName ?? '', insecure: docker.tls?.insecure ?? false },
        },
      },
      secret: { ...secret, dockerKey: connection.secret ?? secret.dockerKey },
    };
  }
  if (config.platform === 'kubernetes' && connection.kubernetes) {
    const cluster = connection.kubernetes;
    return {
      config: {
        ...config,
        kubernetes: {
          ...config.kubernetes,
          apiUrl: cluster.apiUrl,
          tls: { ...config.kubernetes.tls, ca: cluster.tls?.ca ?? '', cert: cluster.tls?.cert ?? '', serverName: cluster.tls?.serverName ?? '', insecure: cluster.tls?.insecure ?? false },
        },
      },
      secret: { ...secret, kubeToken: connection.secret ?? secret.kubeToken },
    };
  }
  return { config, secret };
}
