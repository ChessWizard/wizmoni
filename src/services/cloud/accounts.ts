import type { CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import { hostOf } from '@/core/hosts/target';
import type { ResourceKind } from '@/core/resources/kinds';
import { prisma } from '@/services/db/client';

/** Where a project's cloud resources live: a Google Cloud project, a region of an AWS connection, or an Azure subscription. */
export interface CloudAccount {
  cloud: CloudId;
  place: string;
  credentialId: string | null;
  label: string;
}

const MOST = 20;

interface Meta {
  project?: string | null;
  aws?: { region?: string };
  azure?: { subscription?: string };
}

type Placed = { aws?: { region?: string }; azure?: { subscription?: string } } | null;
type SourceConfig = { projects?: string[]; subscriptions?: string[] } | null;

const GOOGLE_HOSTS = ['gce', 'cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job', 'memorystore', 'cloud_sql'] as const;

/** Every account the project's resources, bills and connections point at, resources first: their connection is known to reach it. */
export async function cloudAccounts(projectId: string): Promise<CloudAccount[]> {
  const [resources, sources, credentials] = await Promise.all([
    prisma.resource.findMany({ where: { projectId }, select: { kind: true, config: true, credentialId: true } }),
    prisma.costSource.findMany({ where: { projectId, enabled: true }, select: { credentialId: true, config: true } }),
    prisma.credential.findMany({ where: { projectId }, select: { id: true, name: true, kind: true, meta: true }, orderBy: { name: 'asc' } }),
  ]);
  const cloudOf = new Map(credentials.map((item) => [item.id, cloudOfConnection(item.kind)]));
  const nameOf = new Map(credentials.map((item) => [item.id, item.name]));
  const out = new Map<string, CloudAccount>();
  const counts: Record<CloudId, number> = { gcp: 0, aws: 0, azure: 0 };
  const add = (cloud: CloudId, value: string | null | undefined, credentialId: string | null) => {
    const place = (value ?? '').trim();
    const key = cloud === 'aws' ? `aws ${credentialId} ${place}` : `${cloud} ${place}`;
    if (!place || out.has(key) || counts[cloud] >= MOST) return;
    counts[cloud] += 1;
    out.set(key, { cloud, place, credentialId, label: cloud === 'gcp' ? place : `${nameOf.get(credentialId ?? '') ?? place} · ${place}` });
  };
  for (const { kind, config, credentialId } of resources) {
    const host = hostOf(kind as ResourceKind, config);
    if ((GOOGLE_HOSTS as readonly string[]).includes(host.type) && 'project' in host) add('gcp', host.project, credentialId);
    const own = credentialId ? cloudOf.get(credentialId) : null;
    if (own === 'aws') add('aws', (config as Placed)?.aws?.region, credentialId);
    if (own === 'azure') add('azure', (config as Placed)?.azure?.subscription, credentialId);
  }
  for (const { credentialId, config } of sources) {
    for (const project of (config as SourceConfig)?.projects ?? []) add('gcp', project, credentialId);
    for (const subscription of (config as SourceConfig)?.subscriptions ?? []) add('azure', subscription, credentialId);
  }
  for (const { id, kind, meta } of credentials) {
    const { project, aws, azure } = (meta ?? {}) as Meta;
    const cloud = cloudOfConnection(kind);
    if (cloud) add(cloud, cloud === 'gcp' ? project : cloud === 'aws' ? aws?.region : azure?.subscription, id);
  }
  return [...out.values()];
}
