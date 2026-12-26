import type { HostTarget } from '@/core/hosts/target';
import { hostOf } from '@/core/hosts/target';
import type { MemberKind, StackConfig, StackTemplate, WorkerSecret } from '@/core/resources/kinds';
import { effectiveKind } from '@/core/resources/kinds';
import { withConnection } from '@/services/credentials/connections';
import { prisma } from '@/services/db/client';
import type { DockerTarget } from '@/services/docker/engine';
import type { KubeTarget } from '@/services/kubernetes/api';
import type { ResourceRecord } from '@/services/resources/repo';
import { clusterMembers, stackMembers, rawSecretOf } from '@/services/resources/repo';

/**
 * A resource with everything needed to reach it and where it runs: its configuration and
 * secret, its host, and for Docker and Kubernetes the address and key of the project
 * connection it names. A cluster resolves to its members.
 */
export interface Reachable {
  id: string;
  name: string;
  kind: MemberKind;
  config: unknown;
  secret: Record<string, string>;
  credentialId: string | null;
  host: HostTarget;
  docker: DockerTarget | null;
  kube: KubeTarget | null;
  platformSecret: WorkerSecret;
  product: StackTemplate | null;
  resource: ResourceRecord;
}

async function productOf(resource: ResourceRecord): Promise<StackTemplate | null> {
  const cluster = !resource.stackId && resource.clusterId ? await prisma.resource.findUnique({ where: { id: resource.clusterId }, select: { stackId: true } }) : null;
  const stackId = resource.stackId ?? cluster?.stackId ?? null;
  if (!stackId) return null;
  const stack = await prisma.resource.findUnique({ where: { id: stackId }, select: { config: true } });
  return (stack?.config as StackConfig | null)?.template ?? null;
}

const NO_CLOUD_RUN = { project: '', region: '', name: '' };

export async function reachable(resource: ResourceRecord): Promise<Reachable> {
  const [secret, product] = await Promise.all([rawSecretOf(resource.id), productOf(resource)]);
  const host = hostOf(resource.kind, resource.config);
  const base: Reachable = {
    id: resource.id,
    name: resource.name,
    kind: effectiveKind(resource.kind, (resource.config as { memberKind?: string }).memberKind),
    config: resource.config,
    secret,
    credentialId: resource.credentialId,
    host,
    docker: null,
    kube: null,
    platformSecret: { kubeToken: secret.kubeToken, kubeKey: secret.kubeKey, dockerKey: secret.dockerKey },
    product,
    resource,
  };
  if (host.type !== 'docker' && host.type !== 'kubernetes') return base;
  const config = resource.config as { docker: DockerTarget; kubernetes: KubeTarget };
  const resolved = await withConnection({ platform: host.type, cloudRun: NO_CLOUD_RUN, kubernetes: config.kubernetes, docker: config.docker }, resource.credentialId, base.platformSecret);
  return {
    ...base,
    docker: host.type === 'docker' ? resolved.config.docker : null,
    kube: host.type === 'kubernetes' ? resolved.config.kubernetes : null,
    platformSecret: resolved.secret,
  };
}

/** The servers a resource stands for: itself, each member of a cluster, or everything in a product group. */
export async function reachableTargets(resource: ResourceRecord): Promise<Reachable[]> {
  if (resource.kind === 'cluster') return Promise.all((await clusterMembers(resource.id)).map((member) => reachable(member)));
  if (resource.kind === 'stack') return (await Promise.all((await stackMembers(resource.id)).map((member) => reachableTargets(member)))).flat();
  return [await reachable(resource)];
}
