import { AKS_SCOPE, AZURE_API, azureId, readAzureId } from '@/core/azure/places';
import type { ClusterThrough, CloudId } from '@/core/providers/registry';
import { cloudOfConnection } from '@/core/providers/registry';
import { awsAccess } from '@/services/aws/auth';
import { awsPages, awsRest, eksToken } from '@/services/aws/client';
import { azureAccess } from '@/services/azure/auth';
import { azureCall, azurePages } from '@/services/azure/client';
import { prisma } from '@/services/db/client';
import { gcpAuth, gcpFetch } from '@/services/gcp/auth';

/** A managed Kubernetes cluster of a cloud account, as the form offers it. */
export interface CloudCluster {
  provider: CloudId;
  name: string;
  place: string;
  account: string;
  version: string;
  state: string;
  apiUrl: string;
  ca: string;
}

const pem = (base64: string | undefined): string => (base64 ? Buffer.from(base64, 'base64').toString('utf8') : '');

interface EksCluster {
  cluster?: { name?: string; version?: string; endpoint?: string; status?: string; certificateAuthority?: { data?: string } };
}

async function eksClusters(credentialId: string): Promise<CloudCluster[]> {
  const { region } = await awsAccess(credentialId);
  const place = { credentialId, region };
  const names = await awsPages<{ clusters?: string[]; nextToken?: string }, string>((token) => awsRest(place, { host: 'eks', path: '/clusters', query: { nextToken: token } }), (page) => page.clusters, (page) => page.nextToken, 200);
  const found = await Promise.all(names.slice(0, 50).map((name) => awsRest<EksCluster>(place, { host: 'eks', path: `/clusters/${encodeURIComponent(name)}` })));
  return found.flatMap(({ cluster }) => (cluster?.name ? [{ provider: 'aws' as const, name: cluster.name, place: region, account: '', version: cluster.version ?? '', state: cluster.status ?? '', apiUrl: cluster.endpoint ?? '', ca: pem(cluster.certificateAuthority?.data) }] : []));
}

interface AksCluster {
  id?: string;
  name?: string;
  properties?: { kubernetesVersion?: string; currentKubernetesVersion?: string; fqdn?: string; privateFQDN?: string; provisioningState?: string; powerState?: { code?: string }; aadProfile?: { managed?: boolean } | null };
}

const field = (config: string, name: string): string => new RegExp(`^\\s*${name}:\\s*["']?([^\\s"']+)`, 'm').exec(config)?.[1] ?? '';

async function kubeconfigOf(credentialId: string, id: string): Promise<string> {
  const found = await azureCall<{ kubeconfigs?: { value?: string }[] }>(credentialId, `${id}/listClusterUserCredential`, { method: 'POST', version: AZURE_API.aks });
  return pem(found.kubeconfigs?.[0]?.value);
}

async function aksClusters(credentialId: string, subscription: string): Promise<CloudCluster[]> {
  if (!subscription) return [];
  const found = await azurePages<AksCluster>(credentialId, `/subscriptions/${encodeURIComponent(subscription)}/providers/Microsoft.ContainerService/managedClusters`, { version: AZURE_API.aks }, 50);
  return Promise.all(
    found.flatMap((cluster) => {
      const place = readAzureId(cluster.id ?? '');
      if (!place || !cluster.id) return [];
      return [
        kubeconfigOf(credentialId, cluster.id)
          .catch(() => '')
          .then((config): CloudCluster => {
            const host = cluster.properties?.fqdn || cluster.properties?.privateFQDN || '';
            return { provider: 'azure', name: place.name, place: place.group, account: place.subscription, version: cluster.properties?.currentKubernetesVersion ?? cluster.properties?.kubernetesVersion ?? '', state: cluster.properties?.powerState?.code ?? '', apiUrl: field(config, 'server') || (host ? `https://${host}:443` : ''), ca: pem(field(config, 'certificate-authority-data')) };
          }),
      ];
    }),
  );
}

interface GkeCluster {
  name?: string;
  location?: string;
  endpoint?: string;
  status?: string;
  currentMasterVersion?: string;
  masterAuth?: { clusterCaCertificate?: string };
  controlPlaneEndpointsConfig?: { dnsEndpointConfig?: { endpoint?: string; allowExternalTraffic?: boolean } };
}

function gkeAddress(cluster: GkeCluster): { apiUrl: string; ca: string } {
  const dns = cluster.controlPlaneEndpointsConfig?.dnsEndpointConfig;
  if (dns?.allowExternalTraffic && dns.endpoint) return { apiUrl: `https://${dns.endpoint}`, ca: '' };
  return { apiUrl: cluster.endpoint ? `https://${cluster.endpoint}` : '', ca: pem(cluster.masterAuth?.clusterCaCertificate) };
}

async function gkeClusters(credentialId: string, project: string): Promise<CloudCluster[]> {
  if (!project) return [];
  const found = await gcpFetch<{ clusters?: GkeCluster[] }>(credentialId, `https://container.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/-/clusters`, { quotaProject: project });
  return (found.clusters ?? []).map((cluster) => ({ provider: 'gcp' as const, name: cluster.name ?? '', place: cluster.location ?? '', account: project, version: cluster.currentMasterVersion ?? '', state: cluster.status ?? '', ...gkeAddress(cluster) }));
}

/** The managed clusters a cloud connection of the project can see: EKS in its region, AKS in its subscription, GKE in its project. */
export async function cloudClusters(credentialId: string, account = ''): Promise<CloudCluster[]> {
  const row = await prisma.credential.findUnique({ where: { id: credentialId }, select: { kind: true, meta: true } });
  const cloud = cloudOfConnection(row?.kind);
  const meta = (row?.meta ?? {}) as { project?: string | null; quotaProject?: string | null };
  if (cloud === 'aws') return eksClusters(credentialId);
  if (cloud === 'azure') return aksClusters(credentialId, account || (await azureAccess(credentialId)).subscription);
  if (cloud === 'gcp') return gkeClusters(credentialId, account || meta.project || meta.quotaProject || '');
  return [];
}

const aksTokens = new Map<string, { token: string; until: number }>();

/** AKS takes tokens of Microsoft Entra where that is set up; elsewhere its own user token does. */
async function aksToken(through: ClusterThrough): Promise<string> {
  const id = azureId('aks', { subscription: through.account ?? '', group: through.place, name: through.cluster });
  const key = `${through.credentialId} ${id}`;
  const known = aksTokens.get(key);
  if (known && known.until > Date.now()) return known.token;
  const cluster = await azureCall<AksCluster>(through.credentialId, id, { version: AZURE_API.aks });
  if (cluster.properties?.aadProfile) return (await azureAccess(through.credentialId, AKS_SCOPE)).token;
  const token = field(await kubeconfigOf(through.credentialId, id), 'token');
  if (!token) throw new Error('The AKS cluster gave no token: turn on sign-in with Microsoft Entra ID, or local accounts, for it.');
  aksTokens.set(key, { token, until: Date.now() + 10 * 60_000 });
  return token;
}

/** A short-lived token for a managed cluster, made with the project's connection to its cloud. */
export async function clusterToken(through: ClusterThrough): Promise<string> {
  if (through.provider === 'aws') return eksToken({ credentialId: through.credentialId, region: through.place }, through.cluster);
  if (through.provider === 'azure') return aksToken(through);
  return (await gcpAuth(through.credentialId)).token;
}
