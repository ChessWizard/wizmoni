import type { EcsContainerDefinition, EcsTaskDefinition } from '../aws/ecs';
import { mainContainer } from '../aws/ecs';
import type { AppContainer } from '../azure/container-apps';
import type { HostType } from '../hosts/target';
import type { TargetKind } from './model';

/** The hosts each cloud target of an environment can send values to. */
export const TARGET_HOSTS: Partial<Record<TargetKind, readonly HostType[]>> = {
  cloud_run: ['cloud_run_service', 'cloud_run_worker_pool', 'cloud_run_job'],
  aws_ecs: ['aws_ecs', 'aws_ecs_task'],
  aws_lambda: ['aws_lambda'],
  azure_container_app: ['azure_container_app', 'azure_container_job'],
  azure_app_service: ['azure_app_service'],
  kubernetes: ['kubernetes'],
  docker: ['docker'],
};

export function targetOfHost(host: HostType): TargetKind | null {
  return (Object.keys(TARGET_HOSTS) as TargetKind[]).find((kind) => TARGET_HOSTS[kind]!.includes(host)) ?? null;
}

/** A value for a container: written out, or kept elsewhere and only named by `source`. */
export interface PlacedValue {
  name: string;
  value: string;
  source?: string;
}

export interface FoundValue {
  name: string;
  value: string | null;
  source: string | null;
}

function ecsContainer(definition: EcsTaskDefinition, name: string): EcsContainerDefinition | null {
  return name ? (definition.containerDefinitions?.find((item) => item.name === name) ?? null) : mainContainer(definition);
}

export function ecsValues(definition: EcsTaskDefinition, container: string): FoundValue[] | null {
  const found = ecsContainer(definition, container);
  if (!found) return null;
  return [
    ...(found.environment ?? []).flatMap((item) => (item.name ? [{ name: item.name, value: item.value ?? '', source: null }] : [])),
    ...(found.secrets ?? []).flatMap((item) => (item.name ? [{ name: item.name, value: null, source: item.valueFrom ?? '' }] : [])),
  ];
}

export function withEcsValues(definition: EcsTaskDefinition, container: string, set: readonly PlacedValue[], remove: readonly string[]): EcsTaskDefinition {
  const next = structuredClone(definition);
  const found = ecsContainer(next, container);
  if (!found) throw new Error('env.error.container');
  const gone = new Set([...remove, ...set.map((item) => item.name)]);
  found.environment = [...(found.environment ?? []).filter((item) => !gone.has(item.name ?? '')), ...set.filter((item) => !item.source).map(({ name, value }) => ({ name, value }))];
  found.secrets = [...(found.secrets ?? []).filter((item) => !gone.has(item.name ?? '')), ...set.flatMap((item) => (item.source ? [{ name: item.name, valueFrom: item.source }] : []))];
  return next;
}

/** ECS reads a parameter by its address alone; the version wizmoni keeps for itself is left out. */
export function ecsSource(reference: string): string {
  return /^arn:[^:]+:ssm:/.test(reference) ? reference.replace(/(:parameter\/.+):\d+$/, '$1') : reference;
}

/** The name an app keeps a secret under: Azure takes lower-case letters, digits and hyphens. */
export function appSecretName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'secret';
}

function appContainer(containers: readonly AppContainer[], name: string): number {
  return name ? containers.findIndex((item) => item.name === name) : containers.length ? 0 : -1;
}

export function appValues(containers: readonly AppContainer[], container: string): FoundValue[] | null {
  const at = appContainer(containers, container);
  return at === -1 ? null : (containers[at].env ?? []).map((item) => (item.secretRef ? { name: item.name, value: null, source: item.secretRef } : { name: item.name, value: item.value ?? '', source: null }));
}

export function withAppValues(containers: readonly AppContainer[], container: string, set: readonly PlacedValue[], remove: readonly string[]): AppContainer[] {
  const at = appContainer(containers, container);
  if (at === -1) throw new Error('env.error.container');
  const wanted = new Map(set.map((item) => [item.name, item.source ? { name: item.name, secretRef: item.source } : { name: item.name, value: item.value }]));
  const gone = new Set(remove);
  const kept = (containers[at].env ?? [])
    .filter((item) => !gone.has(item.name) || wanted.has(item.name))
    .map((item) => {
      const next = wanted.get(item.name);
      wanted.delete(item.name);
      return next ?? item;
    });
  return containers.map((item, index) => (index === at ? { ...item, env: [...kept, ...wanted.values()] } : item));
}

/** The setting that makes App Service read a value from Key Vault itself. */
export function vaultSetting(uri: string): string {
  return `@Microsoft.KeyVault(SecretUri=${uri})`;
}

export function settingSource(value: string): string | null {
  return /^@Microsoft\.KeyVault\((.+)\)$/i.exec(value.trim())?.[1]?.replace(/^SecretUri=/i, '') ?? null;
}

/** Key Vault takes letters, digits and hyphens. A key has underscores but never a hyphen, so the two stand for each other. */
export function vaultSecretName(prefix: string, environment: string, key: string): string {
  return `${prefix}${environment}--${key.replaceAll('_', '-')}`;
}
