import { z } from 'zod';
import { AWS_REGION } from '../aws/places';
import type { CloudId } from '../providers/registry';

export const STAGES = ['development', 'test', 'preview', 'staging', 'production'] as const;
export type Stage = (typeof STAGES)[number];

const STAGE_WORDS: Record<Stage, readonly string[]> = {
  development: ['development', 'develop', 'dev', 'local', 'gelistirme', 'yerel'],
  test: ['test', 'testing', 'qa'],
  preview: ['preview', 'review', 'onizleme'],
  staging: ['staging', 'stage', 'stg', 'uat', 'preprod', 'preproduction'],
  production: ['production', 'prod', 'prd', 'live', 'canli', 'uretim'],
};

export const ENTRY_KINDS = ['variable', 'secret'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

export const ENTRY_TYPES = ['config', 'password', 'connection', 'token', 'signing', 'certificate', 'ci'] as const;
export type EntryType = (typeof ENTRY_TYPES)[number];

export const TARGET_KINDS = ['github', 'gitlab', 'cloud_run', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service', 'kubernetes', 'docker', 'env_file', 'customer_server'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export const RUNTIME_TARGETS: readonly TargetKind[] = ['cloud_run', 'aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service', 'kubernetes', 'docker', 'customer_server'];
export const CI_TARGETS: readonly TargetKind[] = ['github', 'gitlab'];

export const STORE_KINDS = ['gcp', 'aws', 'azure', 'vault'] as const;
export type StoreKind = (typeof STORE_KINDS)[number];

/** The cloud whose connection a store signs in with; Vault has a secret of its own. */
export const STORE_CLOUD: Record<StoreKind, CloudId | null> = { gcp: 'gcp', aws: 'aws', azure: 'azure', vault: null };

export const MAX_VALUE_BYTES = 48 * 1024;
export const MAX_ENTRIES = 500;
export const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
export const ROTATE_DAYS = [30, 60, 90, 180, 365] as const;

export const REQUEST_FACTS = ['overwrites', 'secretValues', 'secretNames'] as const;
export type RequestFact = (typeof REQUEST_FACTS)[number];

export interface TypeGuide {
  kind: EntryKind;
  rotateDays: number | null;
  generate: 'password' | 'key' | null;
  multiline: boolean;
  expires: boolean;
  runtime: boolean;
}

export const TYPE_GUIDE: Record<EntryType, TypeGuide> = {
  config: { kind: 'variable', rotateDays: null, generate: null, multiline: false, expires: false, runtime: true },
  password: { kind: 'secret', rotateDays: 90, generate: 'password', multiline: false, expires: false, runtime: true },
  connection: { kind: 'secret', rotateDays: 90, generate: null, multiline: false, expires: false, runtime: true },
  token: { kind: 'secret', rotateDays: 90, generate: null, multiline: false, expires: true, runtime: true },
  signing: { kind: 'secret', rotateDays: 180, generate: 'key', multiline: false, expires: false, runtime: true },
  certificate: { kind: 'secret', rotateDays: null, generate: null, multiline: true, expires: true, runtime: true },
  ci: { kind: 'secret', rotateDays: 90, generate: null, multiline: false, expires: true, runtime: false },
};

export function kindOf(type: EntryType): EntryKind {
  return TYPE_GUIDE[type].kind;
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function slugOf(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/** The kind an environment's name speaks of, as "EU production" does of production. */
export function stageOf(name: string): Stage | null {
  const words = slugOf(name).split('-');
  const pairs = words.slice(1).map((word, at) => words[at] + word);
  for (const word of [...pairs, ...words]) {
    const stage = STAGES.find((item) => STAGE_WORDS[item].includes(word));
    if (stage) return stage;
  }
  return null;
}

export const environmentInputSchema = z.object({
  name: z.string().trim().min(1, 'env.error.name').max(60, 'env.error.name'),
  stage: z.enum(STAGES),
  description: z.string().trim().max(300, 'env.error.description').default(''),
  protected: z.boolean().default(false),
  revealable: z.boolean().default(false),
  storeId: z.string().max(60).nullable().default(null),
});
export type EnvironmentInput = z.infer<typeof environmentInputSchema>;

const keySchema = z.string().trim().min(1, 'env.error.key').max(128, 'env.error.key').regex(KEY_PATTERN, 'env.error.key');
const valueSchema = z.string().refine((value) => byteLength(value) <= MAX_VALUE_BYTES, 'env.error.large');

export const entryInputSchema = z.object({
  key: keySchema,
  type: z.enum(ENTRY_TYPES),
  value: valueSchema.nullable().default(null),
  note: z.string().trim().max(500, 'env.error.note').default(''),
  rotateDays: z.number().int().min(1, 'env.error.rotate').max(3650, 'env.error.rotate').nullable().default(null),
  expiresAt: z.string().max(40).nullable().default(null).refine((value) => value === null || Number.isFinite(Date.parse(value)), 'env.error.expires'),
});
export type EntryInput = z.infer<typeof entryInputSchema>;

export const importInputSchema = z.object({
  entries: z.array(z.object({ key: keySchema, type: z.enum(ENTRY_TYPES), value: valueSchema })).min(1, 'env.error.importEmpty').max(MAX_ENTRIES, 'env.error.tooMany'),
  overwrite: z.boolean().default(false),
});
export type ImportInput = z.infer<typeof importInputSchema>;

export const adoptPicksSchema = z.array(z.object({ name: z.string().min(1).max(255), type: z.enum(ENTRY_TYPES) })).min(1, 'env.error.importEmpty').max(MAX_ENTRIES, 'env.error.tooMany');
export type AdoptPick = z.infer<typeof adoptPicksSchema>[number];

export const copyInputSchema = z.object({
  from: z.string().min(1).max(60),
  keys: z.array(keySchema).min(1, 'env.error.importEmpty').max(MAX_ENTRIES, 'env.error.tooMany'),
  secrets: z.boolean().default(false),
  overwrite: z.boolean().default(false),
});
export type CopyInput = z.infer<typeof copyInputSchema>;

const objectName = z.string().trim().min(1, 'env.error.targetName').max(120, 'env.error.targetName');

export const githubTargetSchema = z.object({ scope: z.enum(['environment', 'repository']), environment: z.string().trim().max(255).default('') }).refine((value) => value.scope === 'repository' || value.environment.length > 0, { message: 'env.error.githubEnvironment' });
export const gitlabTargetSchema = z.object({ scope: z.string().trim().min(1).max(255).default('*'), protected: z.boolean().default(false) });
export const cloudRunTargetSchema = z.object({ secretMode: z.enum(['reference', 'plain']).default('reference'), container: z.string().trim().max(120).default('') });
export const ecsTargetSchema = cloudRunTargetSchema;
export const lambdaTargetSchema = z.object({ moveAlias: z.boolean().default(true) });
export const containerAppTargetSchema = cloudRunTargetSchema.extend({
  identity: z
    .string()
    .trim()
    .max(400)
    .regex(/^(?:|system|\/subscriptions\/.+\/userAssignedIdentities\/[^/\s]+)$/i, 'env.error.identity')
    .default(''),
});
export const siteTargetSchema = z.object({ secretMode: z.enum(['reference', 'plain']).default('plain') });
export const kubernetesTargetSchema = z.object({
  secretName: z.string().trim().regex(/^[a-z0-9]([-a-z0-9.]{0,250}[a-z0-9])?$/, 'env.error.kubeName'),
  configName: z.string().trim().regex(/^[a-z0-9]([-a-z0-9.]{0,250}[a-z0-9])?$/, 'env.error.kubeName'),
  attach: z.boolean().default(true),
});
export const dockerTargetSchema = z.object({ keepOld: z.boolean().default(true) });
export const ENV_FILE_FORMATS = ['dotenv', 'docker', 'shell'] as const;
export type EnvFileFormat = (typeof ENV_FILE_FORMATS)[number];
export const envFileTargetSchema = z.object({
  host: z.string().trim().min(1, 'env.error.host').max(255).regex(/^[A-Za-z0-9.:_-]+$/, 'env.error.host'),
  port: z.number().int().min(1).max(65535).default(22),
  username: z.string().trim().min(1, 'env.error.username').max(64).regex(/^[A-Za-z0-9._-]+$/, 'env.error.username'),
  path: z.string().trim().min(2, 'env.error.path').max(500).regex(/^\/[^\0\n\r"\\]*[^/\0\n\r"\\]$/, 'env.error.path'),
  hostKeys: z.string().trim().min(1, 'env.error.hostKeys').max(20_000),
  format: z.enum(ENV_FILE_FORMATS).default('dotenv'),
});

export const customerServerTargetSchema = z.object({});

export const TARGET_SCHEMAS = {
  github: githubTargetSchema,
  gitlab: gitlabTargetSchema,
  cloud_run: cloudRunTargetSchema,
  aws_ecs: ecsTargetSchema,
  aws_lambda: lambdaTargetSchema,
  azure_container_app: containerAppTargetSchema,
  azure_app_service: siteTargetSchema,
  kubernetes: kubernetesTargetSchema,
  docker: dockerTargetSchema,
  env_file: envFileTargetSchema,
  customer_server: customerServerTargetSchema,
} as const;

export type GithubTargetConfig = z.infer<typeof githubTargetSchema>;
export type GitlabTargetConfig = z.infer<typeof gitlabTargetSchema>;
export type CloudRunTargetConfig = z.infer<typeof cloudRunTargetSchema>;
export type KubernetesTargetConfig = z.infer<typeof kubernetesTargetSchema>;
export type DockerTargetConfig = z.infer<typeof dockerTargetSchema>;
export type EnvFileTargetConfig = z.infer<typeof envFileTargetSchema>;

export const targetInputSchema = z.object({
  kind: z.enum(TARGET_KINDS),
  name: objectName,
  repositoryId: z.string().max(60).nullable().default(null),
  resourceId: z.string().max(60).nullable().default(null),
  config: z.unknown(),
  secret: z.string().max(20_000).nullable().default(null),
  secrets: z.boolean().default(true),
  picked: z.array(keySchema).max(MAX_ENTRIES).nullable().default(null),
  prune: z.boolean().default(true),
});
export type TargetInput = z.infer<typeof targetInputSchema>;

export function targetNeeds(kind: TargetKind): 'repository' | 'resource' | 'server' {
  if (kind === 'github' || kind === 'gitlab') return 'repository';
  return kind === 'env_file' ? 'server' : 'resource';
}

export const gcpStoreSchema = z.object({
  project: z.string().trim().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'env.store.error.project'),
  prefix: z.string().trim().max(80).regex(/^[A-Za-z0-9_-]*$/, 'env.store.error.prefix').default(''),
  locations: z.array(z.string().trim().regex(/^[a-z0-9-]{3,40}$/, 'env.store.error.locations')).max(8).default([]),
});
export const vaultStoreSchema = z.object({
  address: z.string().trim().max(300).regex(/^https?:\/\/[^\s/?#]+$/i, 'env.store.error.address'),
  mount: z.string().trim().min(1, 'env.store.error.mount').max(120).regex(/^[A-Za-z0-9_./-]+$/, 'env.store.error.mount').default('secret'),
  path: z.string().trim().min(1, 'env.store.error.path').max(300).regex(/^[A-Za-z0-9_./-]+$/, 'env.store.error.path'),
  namespace: z.string().trim().max(200).default(''),
  auth: z.enum(['token', 'approle']).default('token'),
  roleId: z.string().trim().max(200).default(''),
  ca: z.string().max(20_000).default(''),
});
export const AWS_STORE_SERVICES = ['secretsmanager', 'ssm'] as const;
export const awsStoreSchema = z.object({
  service: z.enum(AWS_STORE_SERVICES).default('secretsmanager'),
  region: z.string().trim().regex(AWS_REGION, 'env.store.error.region'),
  prefix: z.string().trim().max(120).regex(/^[A-Za-z0-9_./-]*$/, 'env.store.error.awsPrefix').default(''),
  kmsKeyId: z.string().trim().max(400).regex(/^[A-Za-z0-9:/_-]*$/, 'env.store.error.kms').default(''),
});
export const azureStoreSchema = z.object({
  vault: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/, 'env.store.error.vault'),
  prefix: z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/, 'env.store.error.vaultPrefix').default(''),
});
export const STORE_SCHEMAS = { gcp: gcpStoreSchema, aws: awsStoreSchema, azure: azureStoreSchema, vault: vaultStoreSchema } as const;
export type AwsStoreConfig = z.infer<typeof awsStoreSchema>;
export type AzureStoreConfig = z.infer<typeof azureStoreSchema>;
export type GcpStoreConfig = z.infer<typeof gcpStoreSchema>;
export type VaultStoreConfig = z.infer<typeof vaultStoreSchema>;

export const storeInputSchema = z.object({
  kind: z.enum(STORE_KINDS),
  name: z.string().trim().min(1, 'env.error.name').max(80, 'env.error.name'),
  credentialId: z.string().max(60).nullable().default(null),
  config: z.unknown(),
  secret: z.string().max(4000).nullable().default(null),
});
export type StoreInput = z.infer<typeof storeInputSchema>;

export const ENV_TOKEN_PREFIX = 'wze_';
export const ENV_TOKEN_DAYS = [30, 90, 180, 365] as const;
const CIDR = /^(?:(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?|[0-9a-f:]{2,39}(?:\/\d{1,3})?)$/i;
export const envTokenInputSchema = z.object({
  name: z.string().trim().min(1, 'env.error.name').max(80, 'env.error.name'),
  keys: z.array(keySchema).max(MAX_ENTRIES).default([]),
  networks: z.array(z.string().trim().regex(CIDR, 'env.token.error.network')).max(20).default([]),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]).nullable().default(90),
});
export type EnvTokenInput = z.infer<typeof envTokenInputSchema>;

export type EntryAge = 'fresh' | 'rotate' | 'expiring' | 'expired';

const DAY = 86_400_000;
export const EXPIRY_WARN_DAYS = 14;

export function entryAge(entry: { changedAt: number; rotateDays: number | null; expiresAt: number | null }, now: number): EntryAge {
  if (entry.expiresAt !== null) {
    if (entry.expiresAt <= now) return 'expired';
    if (entry.expiresAt - now <= EXPIRY_WARN_DAYS * DAY) return 'expiring';
  }
  if (entry.rotateDays !== null && now - entry.changedAt >= entry.rotateDays * DAY) return 'rotate';
  return 'fresh';
}

export type RequestStatus = 'OPEN' | 'APPLIED' | 'REJECTED' | 'CANCELLED' | 'FAILED';

export function canDecide(request: { requestedById: string | null }, userId: string, approvers: readonly string[]): boolean {
  if (!approvers.includes(userId)) return false;
  return request.requestedById !== userId || approvers.length === 1;
}
