import { arnName } from '@/core/aws/places';
import type { AwsConnection, AzureConnection, ConnectionKind, DockerConnection, KubernetesConnection } from '@/core/providers/registry';
import { awsConnectionSchema, azureConnectionSchema, dockerConnectionSchema, kubernetesConnectionSchema } from '@/core/providers/registry';
import type { WorkerSecret } from '@/core/resources/kinds';
import { decryptSecret, encryptSecret } from '@/services/auth/crypto';
import { clusterToken } from '@/services/kubernetes/clouds';
import { prisma } from '@/services/db/client';
import type { PlatformTarget } from '@/services/platforms/workers';
import { foreignAddress } from '@/services/remote/addresses';

/**
 * Connections to what a project runs on, other than Google Cloud keys: a Docker engine (its
 * socket or its TLS port), a Kubernetes API, an AWS account, an Azure tenant. Stored like any
 * credential: the address in the clear, the private key, secret or token encrypted. A worker or
 * API that names one takes its address from it, so ten services on one engine share one connection.
 */
export type ConnectionInput =
  | { kind: 'docker-engine'; name: string; docker: DockerConnection; secret?: string }
  | { kind: 'kubernetes-cluster'; name: string; kubernetes: KubernetesConnection; secret?: string }
  | { kind: 'aws'; name: string; aws: AwsConnection; secret?: string }
  | { kind: 'azure'; name: string; azure: AzureConnection; secret?: string };

export function connectionLabel(kind: string, meta: Record<string, unknown>): string {
  if (kind === 'docker-engine') {
    const docker = meta.docker as DockerConnection | undefined;
    return docker?.mode === 'tcp' ? docker.host ?? '' : `unix://${docker?.socketPath ?? ''}`;
  }
  if (kind === 'kubernetes-cluster') return (meta.kubernetes as KubernetesConnection | undefined)?.apiUrl ?? '';
  if (kind === 'aws-access-key' || kind === 'aws-default') {
    const aws = meta.aws as AwsConnection | undefined;
    return [aws?.source === 'key' ? aws.accessKeyId : null, aws?.roleArn ? arnName(aws.roleArn) : null, aws?.region].filter(Boolean).join(' · ');
  }
  if (kind === 'azure-service-principal' || kind === 'azure-identity') {
    const azure = meta.azure as AzureConnection | undefined;
    return [azure?.tenantId, azure?.clientId].filter(Boolean).join(' · ');
  }
  return typeof meta.label === 'string' ? meta.label : '';
}

function described(input: ConnectionInput): { kind: ConnectionKind; meta: Record<string, object>; keyed: boolean } {
  switch (input.kind) {
    case 'docker-engine':
      return { kind: input.kind, meta: { docker: dockerConnectionSchema.parse(input.docker) }, keyed: false };
    case 'kubernetes-cluster':
      return { kind: input.kind, meta: { kubernetes: kubernetesConnectionSchema.parse(input.kubernetes) }, keyed: false };
    case 'aws': {
      const aws = awsConnectionSchema.parse(input.aws);
      return { kind: aws.source === 'key' ? 'aws-access-key' : 'aws-default', meta: { aws }, keyed: aws.source === 'key' };
    }
    case 'azure': {
      const azure = azureConnectionSchema.parse(input.azure);
      return { kind: azure.source === 'application' ? 'azure-service-principal' : 'azure-identity', meta: { azure }, keyed: azure.source === 'application' };
    }
  }
}

export async function createConnection(projectId: string, input: ConnectionInput) {
  const { kind, meta, keyed } = described(input);
  const secret = input.secret?.trim();
  if (keyed && !secret) throw new Error('connection.error.noSecret');
  const through = input.kind === 'kubernetes-cluster' ? input.kubernetes.through : undefined;
  if (through && !(await prisma.credential.count({ where: { id: through.credentialId, projectId } }))) throw new Error('connection.error.otherProject');
  if (await foreignAddress(projectId, meta)) throw new Error('remote.error.otherProject');
  return prisma.credential.create({
    data: {
      projectId,
      name: input.name.trim(),
      kind,
      secret: secret && (keyed || input.kind === 'docker-engine' || input.kind === 'kubernetes-cluster') ? encryptSecret(secret) : null,
      meta: { ...meta, label: connectionLabel(kind, meta), ...(input.kind === 'azure' && input.azure.subscription ? { project: input.azure.subscription } : {}) },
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
      secret: { ...secret, kubeToken: (cluster.through ? await clusterToken(cluster.through) : connection.secret) ?? secret.kubeToken },
    };
  }
  return { config, secret };
}
