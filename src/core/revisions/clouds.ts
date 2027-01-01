import type { EcsService, EcsTaskDefinition } from '../aws/ecs';
import { ecsLimits, mainContainer, millis, registrable, resizedDefinition } from '../aws/ecs';
import type { LambdaConfiguration } from '../aws/lambda';
import { arnName } from '../aws/places';
import type { AppRevision, AppTemplate, ContainerApp } from '../azure/container-apps';
import { appLimits, consumptionSize } from '../azure/container-apps';
import { cpuCores, memoryBytes } from '../workers/quantity';
import type { DeployPlan, EnvVar, RunContainerSpec, RunTemplate, TemplateChange } from './template';
import { buildTemplate, diffTemplates, revisionConfig } from './template';
import type { RevisionRow } from './view';

const GIB = 1024 ** 3;
const memoryWord = (bytes: number): string => (bytes % GIB === 0 ? `${bytes / GIB}Gi` : `${Math.round(bytes / 1024 ** 2)}Mi`);

/** The main container first: what a new revision changes is its. */
function mainFirst<T>(items: readonly T[], main: T | null): T[] {
  return main ? [main, ...items.filter((item) => item !== main)] : [...items];
}

/** A task definition in the shape revisions are compared and shown in. */
export function ecsTemplate(definition: EcsTaskDefinition): RunTemplate {
  const limits = ecsLimits(definition);
  const list = mainFirst(definition.containerDefinitions ?? [], mainContainer(definition));
  return {
    ...(definition.taskRoleArn ? { serviceAccount: arnName(definition.taskRoleArn) } : {}),
    containers: list.map(
      (container, index): RunContainerSpec => ({
        name: container.name,
        image: container.image,
        command: container.entryPoint,
        args: container.command,
        env: [...(container.environment ?? []).map((item): EnvVar => ({ name: item.name ?? '', value: item.value ?? '' })), ...(container.secrets ?? []).map((item): EnvVar => ({ name: item.name, valueSource: { secretKeyRef: { secret: arnName(item.valueFrom), version: 'latest' } } }))],
        ports: (container.portMappings ?? []).flatMap((port) => (port.containerPort ? [{ containerPort: port.containerPort }] : [])),
        ...(index === 0 ? { resources: { limits: { ...(limits.cores === null ? {} : { cpu: String(limits.cores) }), ...(limits.memory === null ? {} : { memory: memoryWord(limits.memory) }) } } } : {}),
      }),
    ),
  };
}

const plain = (env: readonly EnvVar[] | undefined): { name: string; value: string }[] => (env ?? []).filter((item) => !item.valueSource).map((item) => ({ name: item.name, value: item.value ?? '' }));

/** The next task definition by a plan, and what is different in it. */
export function ecsWithPlan(definition: EcsTaskDefinition, plan: DeployPlan, options: { fargate: boolean; now: Date }): { definition: EcsTaskDefinition; changes: TemplateChange[] } {
  const base = ecsTemplate(definition);
  const wanted = buildTemplate(base, { source: plan.source, traffic: plan.traffic, image: plan.image, env: plan.env }, 'workerPool', definition.family ?? '', options.now).containers?.[0];
  const cores = plan.cpu ? cpuCores(plan.cpu) : ecsLimits(definition).cores;
  const memory = plan.memory ? memoryBytes(plan.memory) : ecsLimits(definition).memory;
  const next = (plan.cpu || plan.memory) && cores !== null && memory !== null ? resizedDefinition(definition, { cores, memory }, options.fargate) : registrable(definition);
  const main = mainContainer(next);
  if (main && wanted) {
    if (plan.image) main.image = plan.image;
    if (plan.env?.length) {
      const removed = new Set(plan.env.map((item) => item.name));
      main.environment = plain(wanted.env);
      if (main.secrets) main.secrets = main.secrets.filter((item) => !removed.has(item.name));
    }
  }
  return { definition: next, changes: diffTemplates(base, ecsTemplate(next)) };
}

const joined = (parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' · ');

export function ecsRows(definitions: readonly EcsTaskDefinition[], service: EcsService): RevisionRow[] {
  const deployments = service.deployments ?? [];
  const running = deployments.reduce((sum, item) => sum + (item.runningCount ?? 0), 0);
  return definitions.map((definition) => {
    const own = deployments.filter((item) => item.taskDefinition === definition.taskDefinitionArn);
    const count = own.reduce((sum, item) => sum + (item.runningCount ?? 0), 0);
    const wanted = own.reduce((sum, item) => sum + (item.desiredCount ?? 0), 0);
    const state = own[0]?.rolloutState;
    const limits = ecsLimits(definition);
    const at = millis(definition.registeredAt);
    return {
      name: arnName(definition.taskDefinitionArn),
      created: at === null ? null : new Date(at).toISOString(),
      sharePct: running ? Math.round((count / running) * 100) : 0,
      tags: [],
      ready: !own.length ? null : state === 'FAILED' ? false : state === 'COMPLETED' ? true : null,
      image: mainContainer(definition)?.image ?? '',
      current: definition.taskDefinitionArn === service.taskDefinition,
      detail: joined([own.length > 0 && `${count}/${wanted}`, limits.cores !== null && `${limits.cores} CPU`, limits.memory !== null && memoryWord(limits.memory), own[0]?.rolloutState === 'IN_PROGRESS' && 'rolling out', own[0]?.rolloutStateReason && state === 'FAILED' && own[0].rolloutStateReason]),
      config: revisionConfig(ecsTemplate(definition)),
      deletable: false,
    };
  });
}

export interface AliasState {
  name: string;
  version: string;
  others: { version: string; share: number }[];
}

export function lambdaTemplate(configuration: LambdaConfiguration, image?: string): RunTemplate {
  const variables = Object.entries(configuration.Environment?.Variables ?? {});
  return {
    ...(configuration.Timeout ? { timeout: `${configuration.Timeout}s` } : {}),
    ...(configuration.Role ? { serviceAccount: arnName(configuration.Role) } : {}),
    containers: [{ image: image ?? [configuration.Runtime, configuration.Handler].filter(Boolean).join(' · '), env: variables.map(([name, value]) => ({ name, value })), resources: { limits: { ...(configuration.MemorySize ? { memory: `${configuration.MemorySize}Mi` } : {}) } } }],
  };
}

/** The versions of a function. Where it is named with an alias, the share of each is the one the alias gives it. */
export function lambdaRows(versions: readonly LambdaConfiguration[], aliases: readonly AliasState[], qualifier: string | null): RevisionRow[] {
  const alias = aliases.find((item) => item.name === qualifier);
  const serving = alias?.version ?? qualifier ?? '$LATEST';
  const shares = new Map((alias?.others ?? []).map((item) => [item.version, Math.round(item.share * 100)]));
  shares.set(serving, 100 - [...shares.values()].reduce((sum, value) => sum + value, 0));
  const order = (version: string | undefined): number => (version === '$LATEST' ? Number.POSITIVE_INFINITY : Number(version));
  return [...versions]
    .sort((a, b) => order(b.Version) - order(a.Version))
    .map((item) => {
      const name = item.Version ?? '';
      return {
        name,
        created: item.LastModified ? new Date(item.LastModified).toISOString() : null,
        sharePct: shares.get(name) ?? 0,
        tags: aliases.filter((one) => one.version === name || one.others.some((other) => other.version === name)).map((one) => one.name),
        ready: item.State === undefined ? null : item.State === 'Active' || item.State === 'Inactive' ? item.LastUpdateStatus !== 'Failed' : item.State === 'Failed' ? false : null,
        image: item.PackageType === 'Image' ? '' : (item.Runtime ?? ''),
        current: name === serving,
        detail: joined([item.MemorySize !== undefined && `${item.MemorySize} MB`, item.CodeSha256 && item.CodeSha256.slice(0, 8), item.Description]),
        config: revisionConfig(lambdaTemplate(item, item.PackageType === 'Image' ? '' : undefined)),
        deletable: false,
      };
    });
}

export function appRunTemplate(template: AppTemplate | undefined): RunTemplate {
  const scale = template?.scale;
  return {
    ...(scale ? { scaling: { ...(typeof scale.minReplicas === 'number' ? { minInstanceCount: scale.minReplicas } : {}), ...(typeof scale.maxReplicas === 'number' ? { maxInstanceCount: scale.maxReplicas } : {}) } } : {}),
    containers: (template?.containers ?? []).map(
      (container): RunContainerSpec => ({
        name: container.name,
        image: container.image,
        command: container.command,
        args: container.args,
        env: (container.env ?? []).map((item): EnvVar => (item.secretRef ? { name: item.name, valueSource: { secretKeyRef: { secret: item.secretRef, version: 'latest' } } } : { name: item.name, value: item.value ?? '' })),
        resources: { limits: { ...(container.resources?.cpu ? { cpu: String(container.resources.cpu) } : {}), ...(container.resources?.memory ? { memory: container.resources.memory } : {}) } },
      }),
    ),
  };
}

/** The template of the next revision of a container app by a plan. */
export function appWithPlan(template: AppTemplate, plan: DeployPlan, options: { consumption: boolean; now: Date }): { template: AppTemplate; changes: TemplateChange[] } {
  const base = appRunTemplate(template);
  const next = structuredClone(template);
  delete next.revisionSuffix;
  if (plan.revisionSuffix) next.revisionSuffix = plan.revisionSuffix;
  const [main] = next.containers ?? [];
  if (!main) throw new Error('The template has no container to change.');
  if (plan.image) main.image = plan.image;
  for (const change of plan.env ?? []) {
    const rest = (main.env ?? []).filter((item) => item.name !== change.name);
    main.env = change.remove ? rest : [...rest, { name: change.name, value: change.value ?? '' }];
  }
  if (plan.cpu || plan.memory) {
    const cores = plan.cpu ? cpuCores(plan.cpu) : (main.resources?.cpu ?? null);
    const memory = plan.memory ? memoryBytes(plan.memory) : memoryBytes(main.resources?.memory);
    if (cores === null || memory === null) throw new Error('The size is not one Azure understands.');
    const size = options.consumption && (next.containers?.length ?? 0) === 1 ? consumptionSize(cores, memory) : { cpu: cores, memory: `${Number((memory / GIB).toFixed(2))}Gi` };
    if (!size) throw new Error('On the consumption plan a container app has at most 4 vCPUs and 8 GiB of memory.');
    main.resources = { cpu: size.cpu, memory: size.memory };
  }
  if (plan.minInstances !== undefined || plan.maxInstances !== undefined) {
    next.scale = { ...next.scale, ...(plan.minInstances === undefined ? {} : { minReplicas: plan.minInstances }), ...(plan.maxInstances === undefined ? {} : { maxReplicas: plan.maxInstances }) };
  }
  return { template: next, changes: diffTemplates(base, appRunTemplate(next)) };
}

const APP_GOOD = new Set(['Running', 'RunningAtMaxScale', 'ScaledToZero', 'Activating', 'Processing']);

export function appRows(revisions: readonly AppRevision[], app: ContainerApp): RevisionRow[] {
  const traffic = app.properties?.configuration?.ingress?.traffic ?? [];
  const latest = app.properties?.latestReadyRevisionName;
  return revisions.map((revision) => {
    const name = revision.name ?? '';
    const properties = revision.properties ?? {};
    const limits = appLimits(properties.template);
    const bad = properties.provisioningState === 'Failed' || properties.healthState === 'Unhealthy' || properties.runningState === 'Failed' || properties.runningState === 'Degraded';
    return {
      name,
      created: properties.createdTime ?? null,
      sharePct: properties.trafficWeight ?? 0,
      tags: traffic.filter((item) => item.label && (item.revisionName === name || (item.latestRevision && name === latest))).map((item) => item.label!),
      ready: bad ? false : properties.active === false ? null : properties.healthState === 'Healthy' || APP_GOOD.has(properties.runningState ?? '') ? true : null,
      image: properties.template?.containers?.[0]?.image ?? '',
      current: name === latest,
      detail: joined([properties.active === false ? 'inactive' : `${properties.replicas ?? 0} replicas`, limits.cores !== null && `${limits.cores} CPU`, limits.memory !== null && memoryWord(limits.memory), properties.provisioningError]),
      config: revisionConfig(appRunTemplate(properties.template)),
      deletable: false,
    };
  });
}

export const PRODUCTION_SLOT = 'production';

export interface SlotState {
  name: string;
  state: string | null;
  image: string | null;
  changed: string | null;
  host: string | null;
}

/** App Service keeps slots instead of revisions: one is in production, and another can take its place. */
export function slotRows(slots: readonly SlotState[], shares: ReadonlyMap<string, number>): RevisionRow[] {
  const elsewhere = [...shares.values()].reduce((sum, value) => sum + value, 0);
  return slots.map((slot) => ({
    name: slot.name,
    created: slot.changed,
    sharePct: Math.round((slot.name === PRODUCTION_SLOT ? 100 - elsewhere : (shares.get(slot.name) ?? 0)) * 100) / 100,
    tags: [],
    ready: slot.state === null ? null : slot.state === 'Running',
    image: slot.image ?? '',
    current: slot.name === PRODUCTION_SLOT,
    detail: joined([slot.state !== 'Running' && slot.state, slot.host]),
    config: null,
    deletable: false,
  }));
}
