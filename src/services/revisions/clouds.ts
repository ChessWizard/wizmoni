import type { EcsService, EcsTaskDefinition } from '@/core/aws/ecs';
import { onFargate } from '@/core/aws/ecs';
import { lambdaName } from '@/core/aws/lambda';
import { arnName } from '@/core/aws/places';
import type { AppRevision, ContainerApp, TrafficWeight } from '@/core/azure/container-apps';
import { onConsumption } from '@/core/azure/container-apps';
import type { WebSite } from '@/core/azure/app-service';
import { siteImage } from '@/core/azure/app-service';
import { AZURE_API, azureSiteId } from '@/core/azure/places';
import { describeError } from '@/core/format/errors';
import type { HostTarget } from '@/core/hosts/target';
import type { AwsTarget, AzureTarget } from '@/core/resources/kinds';
import type { AliasState } from '@/core/revisions/clouds';
import { appRows, appRunTemplate, appWithPlan, ecsRows, ecsTemplate, ecsWithPlan, lambdaRows, lambdaTemplate, PRODUCTION_SLOT, slotRows } from '@/core/revisions/clouds';
import type { SplitEntry } from '@/core/revisions/split';
import type { DeployPlan, SplitTarget, TemplateChange } from '@/core/revisions/template';
import { CURRENT_TEMPLATE, diffTemplates } from '@/core/revisions/template';
import type { RevisionsView } from '@/core/revisions/view';
import { NO_REVISION_ABILITIES } from '@/core/revisions/view';
import { ecsService, placeOf, releaseEcs, restartEcs, taskDefinition, taskDefinitions, runEcsRevision } from '@/services/aws/ecs';
import type { LambdaAlias } from '@/services/aws/lambda';
import { lambdaAliases, lambdaFunction, lambdaVersions, pointLambdaAlias, publishLambda, setLambdaImage, setLambdaVariables, waitForLambda } from '@/services/aws/lambda';
import { siteAction, siteConfig, webSite } from '@/services/azure/app-service';
import { azureChange, azurePages } from '@/services/azure/client';
import { appRevisions, changeRevision, containerApp, patchContainerApp, setAppTraffic } from '@/services/azure/container-apps';

export type CloudRevisionHost = Extract<HostTarget, { type: 'aws_ecs' | 'aws_lambda' | 'azure_container_app' | 'azure_app_service' }>;

const TYPES = new Set<HostTarget['type']>(['aws_ecs', 'aws_lambda', 'azure_container_app', 'azure_app_service']);
const SHOWN = 30;

export function isCloudRevisions(host: HostTarget): host is CloudRevisionHost {
  return TYPES.has(host.type);
}

export interface CloudOutcome {
  operation: string | null;
  newRevision: string | null;
  changes: TemplateChange[];
  split: SplitTarget[];
  previousImage: string | null;
}

type Loaded = Omit<RevisionsView, 'platform' | 'error' | 'resourceName'>;

const isMultiple = (app: ContainerApp): boolean => app.properties?.configuration?.activeRevisionsMode === 'Multiple';

async function ecsView(credentialId: string | null, target: AwsTarget): Promise<Loaded> {
  const place = placeOf(credentialId, target);
  const service = await ecsService(place, target);
  const current = service.taskDefinition ? await taskDefinition(place, service.taskDefinition) : null;
  const family = current?.definition.family ?? arnName(service.taskDefinition).split(':')[0];
  const known = family ? await taskDefinitions(place, family, SHOWN) : [];
  const serving = (service.deployments ?? []).flatMap((item) => item.taskDefinition ?? []).filter((arn) => !known.some((item) => item.definition.taskDefinitionArn === arn));
  const older = await Promise.all(serving.map((arn) => taskDefinition(place, arn)));
  return { kind: 'service', rows: ecsRows([...known, ...older].map((item) => item.definition), service), latestReady: arnName(service.taskDefinition) || null, paused: false, abilities: { ...NO_REVISION_ABILITIES, shares: 'instances', deploy: true, restart: true, undo: true }, note: null };
}

function aliasState(alias: LambdaAlias): AliasState {
  return { name: alias.Name ?? '', version: alias.FunctionVersion ?? '', others: Object.entries(alias.RoutingConfig?.AdditionalVersionWeights ?? {}).map(([version, share]) => ({ version, share })) };
}

async function lambdaView(credentialId: string | null, target: AwsTarget): Promise<Loaded> {
  const place = placeOf(credentialId, target);
  const { name, qualifier } = lambdaName(target.name);
  const [versions, aliases, found] = await Promise.all([lambdaVersions(place, name), lambdaAliases(place, name), lambdaFunction(place, { name })]);
  const states = aliases.map(aliasState);
  const alias = states.find((item) => item.name === qualifier);
  const rows = lambdaRows(versions, states, qualifier).slice(0, SHOWN * 2);
  const image = found.Code?.ImageUri;
  return {
    kind: 'function',
    rows: rows.map((row) => (row.name === '$LATEST' && image ? { ...row, image } : row)),
    latestReady: rows.find((row) => row.current)?.name ?? null,
    paused: false,
    abilities: { ...NO_REVISION_ABILITIES, shares: 'traffic', split: Boolean(alias), deploy: found.Configuration?.PackageType === 'Image', undo: Boolean(alias) },
    note: alias ? null : 'revisions.note.lambdaAlias',
  };
}

async function appView(credentialId: string | null, target: AzureTarget): Promise<Loaded> {
  const [app, revisions] = await Promise.all([containerApp(credentialId, target), appRevisions(credentialId, target, true)]);
  const multiple = isMultiple(app);
  const asked = Boolean(app.properties?.configuration?.ingress);
  return { kind: 'service', rows: appRows(revisions.slice(0, SHOWN * 2), app), latestReady: app.properties?.latestReadyRevisionName ?? null, paused: false, abilities: { ...NO_REVISION_ABILITIES, shares: 'traffic', split: multiple && asked, deploy: true, restart: true, undo: true }, note: multiple || !asked ? null : 'revisions.note.singleRevision' };
}

const slotOf = (site: WebSite): string => (site.name ?? '').split('/')[1] ?? '';

interface RampUp {
  name?: string;
  actionHostName?: string;
  reroutePercentage?: number;
}

const production = (target: AzureTarget): AzureTarget => ({ ...target, name: target.name.split('/')[0] });

async function rampUp(credentialId: string | null, target: AzureTarget): Promise<RampUp[]> {
  return ((await siteConfig(credentialId, production(target))).experiments as { rampUpRules?: RampUp[] } | undefined)?.rampUpRules ?? [];
}

async function slotsView(credentialId: string | null, target: AzureTarget): Promise<Loaded> {
  const main = production(target);
  const [site, config, slots, rules] = await Promise.all([webSite(credentialId, main), siteConfig(credentialId, main), azurePages<WebSite>(credentialId, `${azureSiteId(main)}/slots`, { version: AZURE_API.web }), rampUp(credentialId, main)]);
  const configs = await Promise.all(slots.map((slot) => siteConfig(credentialId, { ...main, name: `${main.name}/${slotOf(slot)}` }).catch(() => undefined)));
  const state = (item: WebSite, name: string, own: Parameters<typeof siteImage>[1]) => ({ name, state: item.properties?.state ?? null, image: siteImage(item, own), changed: item.properties?.lastModifiedTimeUtc ? `${item.properties.lastModifiedTimeUtc.replace(/Z?$/, 'Z')}` : null, host: item.properties?.defaultHostName ?? null });
  const byHost = new Map(slots.map((slot) => [slot.properties?.defaultHostName ?? '', slotOf(slot)]));
  const shares = new Map(rules.flatMap((rule) => (rule.reroutePercentage ? [[byHost.get(rule.actionHostName ?? '') || (rule.name ?? ''), rule.reroutePercentage] as const] : [])));
  const rows = slotRows([state(site, PRODUCTION_SLOT, config), ...slots.map((slot, index) => state(slot, slotOf(slot), configs[index]))], shares);
  return { kind: 'slots', rows, latestReady: PRODUCTION_SLOT, paused: false, abilities: { ...NO_REVISION_ABILITIES, shares: 'traffic', split: slots.length > 0, deploy: /^docker\|/i.test(config.linuxFxVersion ?? ''), restart: true, undo: slots.length > 0 }, note: slots.length ? null : 'revisions.note.noSlots' };
}

function viewOf(credentialId: string | null, host: CloudRevisionHost): Promise<Loaded> {
  switch (host.type) {
    case 'aws_ecs':
      return ecsView(credentialId, host);
    case 'aws_lambda':
      return lambdaView(credentialId, host);
    case 'azure_container_app':
      return appView(credentialId, host);
    case 'azure_app_service':
      return slotsView(credentialId, host);
  }
}

export async function cloudRevisions(credentialId: string | null, host: CloudRevisionHost): Promise<RevisionsView> {
  const kind = host.type === 'aws_lambda' ? 'function' : host.type === 'azure_app_service' ? 'slots' : 'service';
  try {
    return { platform: host.type, resourceName: host.name, error: null, ...(await viewOf(credentialId, host)) };
  } catch (error) {
    return { platform: host.type, resourceName: host.name, kind, rows: [], latestReady: null, paused: false, abilities: NO_REVISION_ABILITIES, note: null, error: describeError(error) };
  }
}

async function ownAlias(credentialId: string | null, target: AwsTarget): Promise<{ name: string; alias: LambdaAlias }> {
  const { name, qualifier } = lambdaName(target.name);
  const alias = (await lambdaAliases(placeOf(credentialId, target), name)).find((item) => item.Name === qualifier);
  if (!alias) throw new Error('revisions.note.lambdaAlias');
  return { name, alias };
}

async function splitLambda(credentialId: string | null, target: AwsTarget, split: readonly SplitEntry[], dryRun: boolean): Promise<unknown> {
  const { name, alias } = await ownAlias(credentialId, target);
  const parts = split.filter((entry) => entry.percent > 0).sort((a, b) => b.percent - a.percent);
  if (parts.length > 2) throw new Error('revisions.error.twoVersions');
  if (parts.length === 2 && parts.some((entry) => entry.revision === '$LATEST')) throw new Error('revisions.error.latestSplit');
  const [main, second] = parts;
  if (!dryRun) await pointLambdaAlias(placeOf(credentialId, target), name, alias, main.revision, second ? { version: second.revision, share: second.percent / 100 } : undefined);
  return aliasState(alias);
}

async function splitSlots(credentialId: string | null, target: AzureTarget, split: readonly SplitEntry[], dryRun: boolean): Promise<unknown> {
  const main = production(target);
  const [slots, previous] = await Promise.all([azurePages<WebSite>(credentialId, `${azureSiteId(main)}/slots`, { version: AZURE_API.web }), rampUp(credentialId, main)]);
  const rampUpRules = split
    .filter((entry) => entry.percent > 0 && entry.revision !== PRODUCTION_SLOT)
    .map((entry): RampUp => {
      const host = slots.find((slot) => slotOf(slot) === entry.revision)?.properties?.defaultHostName;
      if (!host) throw new Error(`There is no deployment slot "${entry.revision}".`);
      return { name: entry.revision, actionHostName: host, reroutePercentage: entry.percent };
    });
  if (!dryRun) await azureChange(credentialId, `${azureSiteId(main)}/config/web`, { method: 'PATCH', version: AZURE_API.web, body: { properties: { experiments: { rampUpRules } } } });
  return previous;
}

/** Share the requests out between revisions; without `dryRun` false nothing is changed. */
export async function splitCloud(credentialId: string | null, host: CloudRevisionHost, split: readonly SplitEntry[], dryRun: boolean): Promise<{ field: string; previous: unknown; operation: string | null }> {
  if (host.type === 'aws_ecs') throw new Error('revisions.error.ecsSplit');
  if (host.type === 'aws_lambda') return { field: 'RoutingConfig', previous: await splitLambda(credentialId, host, split, dryRun), operation: null };
  if (host.type === 'azure_app_service') return { field: 'experiments.rampUpRules', previous: await splitSlots(credentialId, host, split, dryRun), operation: null };
  const app = await containerApp(credentialId, host);
  if (!isMultiple(app)) throw new Error('revisions.note.singleRevision');
  const labels = new Map((app.properties?.configuration?.ingress?.traffic ?? []).flatMap((item) => (item.label && item.revisionName ? [[item.revisionName, item.label] as const] : [])));
  const kept = split.filter((entry) => entry.percent > 0 || entry.tag || labels.has(entry.revision));
  const traffic = kept.map((entry): TrafficWeight => {
    const label = entry.tag || labels.get(entry.revision);
    return { ...(entry.revision === 'LATEST' ? { latestRevision: true } : { revisionName: entry.revision }), weight: entry.percent, ...(label ? { label } : {}) };
  });
  for (const [revisionName, label] of labels) if (!kept.some((entry) => entry.revision === revisionName)) traffic.push({ revisionName, weight: 0, label });
  if (dryRun) return { field: 'ingress.traffic', previous: app.properties?.configuration?.ingress?.traffic ?? [], operation: null };
  return { field: 'ingress.traffic', previous: (await setAppTraffic(credentialId, host, traffic)).previous, operation: null };
}

async function rollLambda(credentialId: string | null, target: AwsTarget, revision: string, dryRun: boolean): Promise<Record<string, unknown>> {
  const { name, alias } = await ownAlias(credentialId, target);
  const place = placeOf(credentialId, target);
  await lambdaFunction(place, { name: `${name}:${revision}` });
  if (!dryRun) await pointLambdaAlias(place, name, alias, revision);
  return { alias: alias.Name, revision, from: aliasState(alias) };
}

async function appRevision(credentialId: string | null, target: AzureTarget, revision: string): Promise<AppRevision> {
  const found = (await appRevisions(credentialId, target, true)).find((item) => item.name === revision);
  if (!found?.properties?.template) throw new Error(`Revision ${revision} is not in the history of the container app.`);
  return found;
}

/** Back to an earlier revision: with several revisions it gets all requests again, with one its template becomes the newest. */
async function rollApp(credentialId: string | null, target: AzureTarget, revision: string, dryRun: boolean): Promise<Record<string, unknown>> {
  const [app, chosen] = await Promise.all([containerApp(credentialId, target), appRevision(credentialId, target, revision)]);
  const from = app.properties?.latestReadyRevisionName ?? null;
  if (dryRun) return { revision, from };
  if (isMultiple(app) && app.properties?.configuration?.ingress) {
    if (chosen.properties?.active === false) await changeRevision(credentialId, target, revision, 'activate');
    const { previous } = await setAppTraffic(credentialId, target, [{ revisionName: revision, weight: 100 }]);
    return { revision, from, previous };
  }
  const template = chosen.properties!.template!;
  await patchContainerApp(credentialId, target, { template: { ...template, revisionSuffix: `back-${Date.now().toString(36)}` } });
  return { revision, from };
}

export async function rollCloud(credentialId: string | null, host: CloudRevisionHost, action: 'restart' | 'pause' | 'resume' | 'undo', revision: string | null, dryRun: boolean): Promise<Record<string, unknown>> {
  if (action === 'restart') {
    switch (host.type) {
      case 'aws_ecs':
        if (dryRun) return { service: (await ecsService(placeOf(credentialId, host), host)).serviceName };
        return { ...(await restartEcs(credentialId, host)) };
      case 'azure_container_app': {
        const serving = (await appRevisions(credentialId, host, false)).filter((item) => item.name && (item.properties?.replicas ?? 0) > 0);
        if (!dryRun) for (const item of serving) await changeRevision(credentialId, host, item.name!, 'restart');
        return { revisions: serving.map((item) => item.name) };
      }
      case 'azure_app_service':
        if (dryRun) return { app: (await webSite(credentialId, host)).name };
        await siteAction(credentialId, host, 'restart');
        return { restartedAt: new Date().toISOString() };
      default:
        throw new Error('A function has nothing to restart: every call gets a fresh or an idle instance.');
    }
  }
  if (action !== 'undo' || !revision) throw new Error('This platform has no rollout to pause.');
  switch (host.type) {
    case 'aws_ecs': {
      if (!dryRun) return { ...(await runEcsRevision(credentialId, host, revision)) };
      const { definition } = await taskDefinition(placeOf(credentialId, host), revision);
      return { taskDefinition: definition.taskDefinitionArn };
    }
    case 'aws_lambda':
      return rollLambda(credentialId, host, revision, dryRun);
    case 'azure_container_app':
      return rollApp(credentialId, host, revision, dryRun);
    case 'azure_app_service': {
      const main = production(host);
      if (revision === PRODUCTION_SLOT) throw new Error('That slot is in production already.');
      const slot = await webSite(credentialId, { ...main, name: `${main.name}/${revision}` });
      if (!dryRun) await azureChange(credentialId, `${azureSiteId(main)}/slotsswap`, { method: 'POST', version: AZURE_API.web, body: { targetSlot: revision, preserveVnet: true }, timeoutMs: 60_000 });
      return { slot: slot.name, swappedWith: PRODUCTION_SLOT };
    }
  }
}

const NONE: CloudOutcome = { operation: null, newRevision: null, changes: [], split: [], previousImage: null };

async function deployLambda(credentialId: string | null, target: AwsTarget, plan: DeployPlan, dryRun: boolean): Promise<CloudOutcome> {
  const place = placeOf(credentialId, target);
  const { name, qualifier } = lambdaName(target.name);
  const found = await lambdaFunction(place, { name });
  const current = found.Configuration ?? {};
  const variables = { ...current.Environment?.Variables };
  for (const change of plan.env ?? []) {
    if (change.remove) delete variables[change.name];
    else variables[change.name] = change.value ?? '';
  }
  const image = found.Code?.ImageUri ?? '';
  const changes = diffTemplates(lambdaTemplate(current, image), lambdaTemplate({ ...current, Environment: { Variables: variables } }, plan.image ?? image));
  if (dryRun) {
    if (plan.image) await setLambdaImage(place, name, plan.image, true);
    return { ...NONE, changes, previousImage: image || null };
  }
  if (plan.env?.length) await setLambdaVariables(place, name, variables, current.RevisionId);
  if (plan.env?.length && plan.image) await waitForLambda(place, name);
  if (plan.image) await setLambdaImage(place, name, plan.image, false);
  await waitForLambda(place, name);
  const version = (await publishLambda(place, name, plan.image ? `Image ${plan.image}` : 'Configuration')).Version ?? null;
  const alias = qualifier && plan.traffic === 'latest' && version ? (await lambdaAliases(place, name)).find((item) => item.Name === qualifier) : undefined;
  if (alias && version) await pointLambdaAlias(place, name, alias, version);
  return { ...NONE, changes, newRevision: version, previousImage: image || null };
}

async function deployEcs(credentialId: string | null, target: AwsTarget, plan: DeployPlan, dryRun: boolean, now: Date): Promise<CloudOutcome> {
  const place = placeOf(credentialId, target);
  const service = await ecsService(place, target);
  const from = plan.source === CURRENT_TEMPLATE ? service.taskDefinition : plan.source;
  const [{ definition: base }, { definition: current }] = await Promise.all([taskDefinition(place, from ?? ''), taskDefinition(place, service.taskDefinition ?? '')]);
  const next = (definition: EcsTaskDefinition, own: EcsService): EcsTaskDefinition => ecsWithPlan(definition, plan, { fargate: onFargate(definition, own), now }).definition;
  const changes = diffTemplates(ecsTemplate(current), ecsTemplate(next(base, service)));
  const outcome = { ...NONE, changes, previousImage: ecsTemplate(current).containers?.[0]?.image ?? null };
  if (dryRun) return outcome;
  const released = await releaseEcs(credentialId, target, next, from);
  return { ...outcome, newRevision: arnName(released.taskDefinition) };
}

async function deployApp(credentialId: string | null, target: AzureTarget, plan: DeployPlan, dryRun: boolean, now: Date): Promise<CloudOutcome> {
  const app = await containerApp(credentialId, target);
  const current = app.properties?.template ?? {};
  const base = plan.source === CURRENT_TEMPLATE ? current : ((await appRevision(credentialId, target, plan.source)).properties?.template ?? {});
  const suffix = plan.revisionSuffix ?? `r-${now.getTime().toString(36)}`;
  const { template } = appWithPlan(base, { ...plan, revisionSuffix: suffix }, { consumption: onConsumption(app), now });
  const outcome = { ...NONE, changes: diffTemplates(appRunTemplate(current), appRunTemplate(template)), newRevision: `${target.name}--${suffix}`, previousImage: current.containers?.[0]?.image ?? null };
  if (dryRun) return outcome;
  const ingress = app.properties?.configuration?.ingress;
  const pinned = isMultiple(app) && ingress && plan.traffic === 'none' && ingress.traffic?.some((item) => item.latestRevision);
  const latest = app.properties?.latestReadyRevisionName;
  const traffic = pinned && latest ? ingress.traffic!.map(({ latestRevision, ...item }) => (latestRevision ? { ...item, revisionName: latest } : item)) : isMultiple(app) && ingress && plan.traffic === 'latest' ? [{ latestRevision: true, weight: 100 }] : null;
  await patchContainerApp(credentialId, target, { template, ...(traffic ? { configuration: { ingress: { traffic } } } : {}) });
  return outcome;
}

async function deploySite(credentialId: string | null, target: AzureTarget, plan: DeployPlan, dryRun: boolean): Promise<CloudOutcome> {
  if (!plan.image) throw new Error('revisions.error.siteImage');
  const config = await siteConfig(credentialId, target);
  const previous = /^docker\|(.+)$/i.exec(config.linuxFxVersion ?? '')?.[1] ?? null;
  if (previous === null) throw new Error('revisions.error.siteImage');
  const changes: TemplateChange[] = previous === plan.image ? [] : [{ field: 'linuxFxVersion', before: `DOCKER|${previous}`, after: `DOCKER|${plan.image}` }];
  if (!dryRun) await azureChange(credentialId, `${azureSiteId(target)}/config/web`, { method: 'PATCH', version: AZURE_API.web, body: { properties: { linuxFxVersion: `DOCKER|${plan.image}` } } });
  return { ...NONE, changes, previousImage: previous };
}

/** A new revision from the current one or an earlier one, with the changes of the plan. A dry run only says what would change. */
export function deployCloud(credentialId: string | null, host: CloudRevisionHost, plan: DeployPlan, dryRun: boolean, now: Date): Promise<CloudOutcome> {
  switch (host.type) {
    case 'aws_ecs':
      return deployEcs(credentialId, host, plan, dryRun, now);
    case 'aws_lambda':
      return deployLambda(credentialId, host, plan, dryRun);
    case 'azure_container_app':
      return deployApp(credentialId, host, plan, dryRun, now);
    case 'azure_app_service':
      return deploySite(credentialId, host, plan, dryRun);
  }
}

/** What is different between an earlier revision and the one that runs now. */
export async function compareCloud(credentialId: string | null, host: CloudRevisionHost, revision: string): Promise<TemplateChange[]> {
  switch (host.type) {
    case 'aws_ecs': {
      const place = placeOf(credentialId, host);
      const [service, chosen] = await Promise.all([ecsService(place, host), taskDefinition(place, revision)]);
      return diffTemplates(ecsTemplate(chosen.definition), ecsTemplate((await taskDefinition(place, service.taskDefinition ?? '')).definition));
    }
    case 'aws_lambda': {
      const place = placeOf(credentialId, host);
      const { name } = lambdaName(host.name);
      const [chosen, current] = await Promise.all([lambdaFunction(place, { name: `${name}:${revision}` }), lambdaFunction(place, host)]);
      return diffTemplates(lambdaTemplate(chosen.Configuration ?? {}, chosen.Code?.ImageUri), lambdaTemplate(current.Configuration ?? {}, current.Code?.ImageUri));
    }
    case 'azure_container_app': {
      const [app, chosen] = await Promise.all([containerApp(credentialId, host), appRevision(credentialId, host, revision)]);
      return diffTemplates(appRunTemplate(chosen.properties?.template), appRunTemplate(app.properties?.template));
    }
    case 'azure_app_service':
      return [];
  }
}
