import { z } from 'zod';
import { AWS_KEY_ID, AWS_REGION, AWS_ROLE } from '../aws/places';
import { AZURE_CLOUDS, AZURE_ID, AZURE_TENANT } from '../azure/places';

/**
 * Where resources run, and how wizmoni reaches them. A provider is an infrastructure
 * wizmoni can read and act on (Google Cloud, AWS, Azure, a Docker engine, a Kubernetes cluster); a
 * connection is one way into it, kept per project and chosen by the resources that run
 * there. Adding a provider means adding it here, a connection form, and the client that
 * reads it; projects, resources and settings pick it up from this list.
 */
export const ENVIRONMENTS = ['CLOUD', 'ONPREM', 'HYBRID'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const PROVIDER_IDS = ['gcp', 'docker', 'kubernetes', 'aws', 'azure'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const CONNECTION_KINDS = ['gcp-service-account', 'gcp-adc', 'gcp-metadata', 'docker-engine', 'kubernetes-cluster', 'aws-access-key', 'aws-default', 'azure-service-principal', 'azure-identity'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export interface Provider {
  id: ProviderId;
  /** The logo in `tech-logos.tsx`, when there is one. */
  tech: 'gcp' | 'docker' | 'kubernetes' | 'aws' | 'azure' | null;
  /** Where it usually is: cloud providers for cloud projects, engines for on-premises ones. */
  environments: readonly Environment[];
  connectionKinds: readonly ConnectionKind[];
  /** What wizmoni does with it, as message keys under `provider.capability.`. */
  capabilities: readonly string[];
  /** The platforms, hosts and managed stores a resource can name to run here. */
  platforms: readonly string[];
  status: 'available' | 'planned';
}

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'gcp',
    tech: 'gcp',
    environments: ['CLOUD', 'HYBRID'],
    connectionKinds: ['gcp-service-account', 'gcp-adc', 'gcp-metadata'],
    capabilities: ['cloudRun', 'computeEngine', 'gke', 'cloudSql', 'memorystore', 'monitoring', 'storage', 'secretManager', 'billing', 'cloudSecurity', 'cloudArmor'],
    platforms: ['cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job', 'gcp_memorystore', 'gce', 'cloud_sql'],
    status: 'available',
  },
  {
    id: 'aws',
    tech: 'aws',
    environments: ['CLOUD', 'HYBRID'],
    connectionKinds: ['aws-access-key', 'aws-default'],
    capabilities: ['ecs', 'lambda', 'ec2', 'eks', 'rds', 'elasticache', 'cloudWatch', 's3', 'secretsManager', 'billing', 'cloudSecurity', 'waf'],
    platforms: ['aws_ecs', 'aws_ecs_task', 'aws_lambda', 'aws_ec2', 'aws_elasticache', 'aws_rds'],
    status: 'available',
  },
  {
    id: 'azure',
    tech: 'azure',
    environments: ['CLOUD', 'HYBRID'],
    connectionKinds: ['azure-service-principal', 'azure-identity'],
    capabilities: ['containerApps', 'appService', 'virtualMachines', 'aks', 'azurePostgres', 'azureRedis', 'azureMonitor', 'blob', 'keyVault', 'billing', 'cloudSecurity', 'nsg'],
    platforms: ['azure_container_app', 'azure_container_job', 'azure_app_service', 'azure_vm', 'azure_redis', 'azure_postgres'],
    status: 'available',
  },
  {
    id: 'docker',
    tech: 'docker',
    environments: ['ONPREM', 'HYBRID'],
    connectionKinds: ['docker-engine'],
    capabilities: ['containers', 'compose', 'scale'],
    platforms: ['docker'],
    status: 'available',
  },
  {
    id: 'kubernetes',
    tech: 'kubernetes',
    environments: ['CLOUD', 'ONPREM', 'HYBRID'],
    connectionKinds: ['kubernetes-cluster'],
    capabilities: ['workloads', 'scale'],
    platforms: ['kubernetes'],
    status: 'available',
  },
];

export function providerById(id: string): Provider | undefined {
  return PROVIDERS.find((provider) => provider.id === id);
}

export function providerOfConnection(kind: string): Provider | undefined {
  return PROVIDERS.find((provider) => (provider.connectionKinds as readonly string[]).includes(kind));
}

export function providerOfPlatform(platform: string | null | undefined): Provider | undefined {
  if (!platform) return undefined;
  return PROVIDERS.find((provider) => provider.platforms.includes(platform) || (provider.id === 'gcp' && platform.startsWith('cloud_run')));
}

/** The providers a project of this environment is offered first; the rest stay available. */
export function suggestedProviders(environment: Environment): Provider[] {
  return PROVIDERS.filter((provider) => provider.status === 'available' && provider.environments.includes(environment));
}

/** The connection kinds a platform can use: a Cloud Run worker takes a GCP key, a Docker one an engine. */
export function connectionKindsFor(platform: string | null | undefined): readonly ConnectionKind[] {
  return providerOfPlatform(platform)?.connectionKinds ?? [];
}

const tlsSchema = z.object({
  ca: z.string().max(20_000).optional(),
  cert: z.string().max(20_000).optional(),
  serverName: z.string().trim().max(253).optional(),
  insecure: z.boolean().optional(),
});

export const dockerConnectionSchema = z
  .object({
    mode: z.enum(['socket', 'tcp']),
    socketPath: z.string().trim().max(400).optional(),
    host: z.string().trim().max(400).optional(),
    tls: tlsSchema.optional(),
  })
  .refine((value) => (value.mode === 'socket' ? Boolean(value.socketPath) : /^tcp:\/\/[^\s/]+:\d{1,5}$/i.test(value.host ?? '')), { message: 'connection.error.docker' });
export type DockerConnection = z.infer<typeof dockerConnectionSchema>;

/** A cluster of a cloud account: its short-lived tokens are made with the project's connection to that cloud, so none is stored. */
export const clusterThroughSchema = z.object({
  credentialId: z.string().min(1).max(100),
  provider: z.enum(['gcp', 'aws', 'azure']),
  /** The region on AWS, the resource group on Azure, the location on Google Cloud. */
  place: z.string().trim().max(200),
  cluster: z.string().trim().min(1).max(200),
  /** The subscription on Azure, the project on Google Cloud. */
  account: z.string().trim().max(200).optional(),
});
export type ClusterThrough = z.infer<typeof clusterThroughSchema>;

export const kubernetesConnectionSchema = z.object({
  apiUrl: z
    .string()
    .trim()
    .regex(/^https:\/\/[^\s]+$/i, 'connection.error.kubernetes'),
  tls: tlsSchema.optional(),
  through: clusterThroughSchema.optional(),
});
export type KubernetesConnection = z.infer<typeof kubernetesConnectionSchema>;

const orNothing = (max: number) => z.string().trim().max(max).optional();

/** AWS, with an access key or with what the machine wizmoni runs on is allowed to do; a role can be taken on from there. */
export const awsConnectionSchema = z
  .object({
    source: z.enum(['key', 'environment']),
    accessKeyId: orNothing(128),
    region: z.string().trim().regex(AWS_REGION, 'connection.error.awsRegion'),
    roleArn: orNothing(700),
    externalId: orNothing(1224),
  })
  .refine((value) => value.source !== 'key' || AWS_KEY_ID.test(value.accessKeyId ?? ''), { message: 'connection.error.awsKey' })
  .refine((value) => !value.roleArn || AWS_ROLE.test(value.roleArn), { message: 'connection.error.awsRole' });
export type AwsConnection = z.infer<typeof awsConnectionSchema>;

/** Azure, with an application of Microsoft Entra ID (a secret or a certificate) or with the managed identity of the machine wizmoni runs on. */
export const azureConnectionSchema = z
  .object({
    source: z.enum(['application', 'identity']),
    cloud: z.enum(AZURE_CLOUDS).default('public'),
    tenantId: orNothing(200),
    clientId: orNothing(100),
    subscription: orNothing(100),
    certificate: orNothing(20_000),
  })
  .refine((value) => value.source !== 'application' || (AZURE_TENANT.test(value.tenantId ?? '') && AZURE_ID.test(value.clientId ?? '')), { message: 'connection.error.azureApplication' })
  .refine((value) => !value.clientId || AZURE_ID.test(value.clientId), { message: 'connection.error.azureApplication' })
  .refine((value) => !value.subscription || AZURE_ID.test(value.subscription), { message: 'connection.error.azureSubscription' });
export type AzureConnection = z.infer<typeof azureConnectionSchema>;

export const CLOUD_IDS = ['gcp', 'aws', 'azure'] as const;
export type CloudId = (typeof CLOUD_IDS)[number];
export const isCloudId = (value: unknown): value is CloudId => (CLOUD_IDS as readonly unknown[]).includes(value);

export function cloudOfConnection(kind: string | null | undefined): CloudId | null {
  const provider = kind ? providerOfConnection(kind)?.id : undefined;
  return isCloudId(provider) ? provider : null;
}
