import { z } from 'zod';

/**
 * Where resources run, and how wizmoni reaches them. A provider is an infrastructure
 * wizmoni can read and act on (Google Cloud, a Docker engine, a Kubernetes cluster); a
 * connection is one way into it, kept per project and chosen by the resources that run
 * there. Adding a provider means adding it here, a connection form, and the client that
 * reads it; projects, resources and settings pick it up from this list.
 */
export const ENVIRONMENTS = ['CLOUD', 'ONPREM', 'HYBRID'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const PROVIDER_IDS = ['gcp', 'docker', 'kubernetes', 'aws', 'azure'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const CONNECTION_KINDS = ['gcp-service-account', 'gcp-adc', 'gcp-metadata', 'docker-engine', 'kubernetes-cluster'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export interface Provider {
  id: ProviderId;
  /** The logo in `tech-logos.tsx`, when there is one. */
  tech: 'gcp' | 'docker' | 'kubernetes' | null;
  /** Where it usually is: cloud providers for cloud projects, engines for on-premises ones. */
  environments: readonly Environment[];
  connectionKinds: readonly ConnectionKind[];
  /** What wizmoni does with it, as message keys under `provider.capability.`. */
  capabilities: readonly string[];
  /** Platforms a worker or API can name to run here. */
  platforms: readonly string[];
  status: 'available' | 'planned';
}

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'gcp',
    tech: 'gcp',
    environments: ['CLOUD', 'HYBRID'],
    connectionKinds: ['gcp-service-account', 'gcp-adc', 'gcp-metadata'],
    capabilities: ['cloudRun', 'memorystore', 'monitoring', 'storage'],
    platforms: ['cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job', 'gcp_memorystore'],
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
  { id: 'aws', tech: null, environments: ['CLOUD', 'HYBRID'], connectionKinds: [], capabilities: [], platforms: [], status: 'planned' },
  { id: 'azure', tech: null, environments: ['CLOUD', 'HYBRID'], connectionKinds: [], capabilities: [], platforms: [], status: 'planned' },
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

export const kubernetesConnectionSchema = z.object({
  apiUrl: z
    .string()
    .trim()
    .regex(/^https:\/\/[^\s]+$/i, 'connection.error.kubernetes'),
  tls: tlsSchema.optional(),
});
export type KubernetesConnection = z.infer<typeof kubernetesConnectionSchema>;
