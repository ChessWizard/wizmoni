import type { ContainerApp } from '@/core/azure/container-apps';
import { AZURE_API, azureId, azureSiteId } from '@/core/azure/places';
import type { PlacedValue } from '@/core/environments/clouds';
import { appSecretName, appValues, settingSource, vaultSetting, withAppValues } from '@/core/environments/clouds';
import { containerAppTargetSchema, siteTargetSchema } from '@/core/environments/model';
import { omit } from '@/core/objects/omit';
import { azureCall, azureChange, azureResource } from '@/services/azure/client';
import { patchContainerApp } from '@/services/azure/container-apps';
import { reachable } from '@/services/hosts/access';
import type { ResourceRecord } from '@/services/resources/repo';
import { EnvError } from '../errors';
import { printOf } from '../prints';
import { remoteValues } from './aws';
import type { OutValue, TargetAdapter, TargetRow } from './types';

interface AppPlace {
  credentialId: string | null;
  kind: 'containerApp' | 'containerJob';
  target: { subscription: string; group: string; name: string };
}

interface AppSecret {
  name?: string;
  value?: string;
  keyVaultUrl?: string;
  identity?: string;
}

const version = AZURE_API.app;
const fromVault = (item: OutValue): boolean => /^https:\/\/[^/]+\/secrets\//.test(item.reference ?? '');

async function placeOf(row: TargetRow): Promise<AppPlace> {
  if (!row.resource) throw new EnvError('env.error.resource');
  const { host, credentialId } = await reachable(row.resource as unknown as ResourceRecord);
  if (host.type !== 'azure_container_app' && host.type !== 'azure_container_job') throw new EnvError('env.error.resource');
  return { credentialId, kind: host.type === 'azure_container_app' ? 'containerApp' : 'containerJob', target: { subscription: host.subscription, group: host.group, name: host.name } };
}

const appOf = (place: AppPlace): Promise<ContainerApp> => azureResource<ContainerApp>(place.credentialId, place.kind, place.target, { version });
const secretsOf = async (place: AppPlace): Promise<AppSecret[]> => (await azureResource<{ value?: AppSecret[] }>(place.credentialId, place.kind, place.target, { method: 'POST', version, child: '/listSecrets' })).value ?? [];

export const containerAppEnvTarget: TargetAdapter = {
  async read(row) {
    const place = await placeOf(row);
    const config = containerAppTargetSchema.parse(row.config);
    const app = await appOf(place);
    const found = appValues(app.properties?.template?.containers ?? [], config.container);
    if (!found) throw new EnvError('env.error.container');
    const kept = new Map(found.some((item) => item.source) ? (await secretsOf(place)).map((item) => [item.name ?? '', item]) : []);
    const values = remoteValues(found, config.secretMode === 'plain').map((item) => {
      const secret = kept.get(item.reference ?? '');
      if (!secret) return item;
      return secret.keyVaultUrl ? { ...item, reference: secret.keyVaultUrl } : { ...item, reference: undefined, value: secret.value ?? null, print: secret.value === undefined ? null : printOf(secret.value) };
    });
    const pinned = app.properties?.configuration?.activeRevisionsMode === 'Multiple' && !(app.properties.configuration.ingress?.traffic ?? []).some((item) => item.latestRevision);
    return { exists: true, warnings: pinned ? ['env.warning.pinnedTraffic'] : [], values };
  },

  async apply(row, input) {
    const place = await placeOf(row);
    const config = containerAppTargetSchema.parse(row.config);
    const app = await appOf(place);
    const { template = {}, configuration = {} } = app.properties ?? {};
    const secrets = config.secretMode === 'reference' ? input.set.filter((item) => item.kind === 'secret') : [];
    const names = new Map(secrets.map((item) => [item.name, appSecretName(item.name)]));
    if (new Set(names.values()).size < names.size) throw new EnvError('env.error.secretNames');
    const placed: PlacedValue[] = input.set.map((item) => ({ name: item.name, value: item.value, source: names.get(item.name) }));
    const containers = withAppValues(template.containers ?? [], config.container, placed, input.remove.map((item) => item.name));
    const next = { ...omit(template, 'revisionSuffix'), containers };
    const linked = secrets.filter((item) => config.identity && fromVault(item));
    if (input.dryRun) return { detail: { validated: true, kind: place.kind }, warnings: linked.length ? ['env.warning.vaultAccess'] : [] };
    const others = omit(configuration, 'secrets');
    const text = JSON.stringify([others, next]);
    const own = new Set([...names.values(), ...input.remove.map((item) => appSecretName(item.name)).filter((name) => !text.includes(`"${name}"`))]);
    const kept = (await secretsOf(place)).filter((item) => !own.has(item.name ?? ''));
    const written = secrets.map((item): AppSecret => (linked.includes(item) ? { name: names.get(item.name), keyVaultUrl: item.reference!, identity: config.identity } : { name: names.get(item.name), value: item.value }));
    const all = [...kept, ...written];
    const holds = all.length || configuration.secrets?.length ? { secrets: all } : null;
    if (place.kind === 'containerApp') await patchContainerApp(place.credentialId, place.target, { template: { ...next, revisionSuffix: `env-${Date.now().toString(36)}` }, ...(holds ? { configuration: holds } : {}) });
    else await azureChange(place.credentialId, azureId('containerJob', place.target), { method: 'PATCH', version, body: { properties: { template: next, ...(holds ? { configuration: { ...others, ...holds } } : {}) } }, timeoutMs: 60_000 });
    return { detail: { kind: place.kind, name: place.target.name }, warnings: [], references: new Map(linked.map((item) => [item.name, item.reference!])) };
  },
};

async function siteOf(row: TargetRow) {
  if (!row.resource) throw new EnvError('env.error.resource');
  const { host, credentialId } = await reachable(row.resource as unknown as ResourceRecord);
  if (host.type !== 'azure_app_service') throw new EnvError('env.error.resource');
  const path = `${azureSiteId(host)}/config/appsettings`;
  const { properties = {} } = await azureCall<{ properties?: Record<string, string> }>(credentialId, `${path}/list`, { method: 'POST', version: AZURE_API.web });
  return { credentialId, path, settings: properties, name: host.name };
}

export const appServiceEnvTarget: TargetAdapter = {
  async read(row) {
    const { settings } = await siteOf(row);
    const kind = siteTargetSchema.parse(row.config).secretMode === 'plain' ? null : ('variable' as const);
    return {
      exists: true,
      warnings: [],
      values: Object.entries(settings).map(([name, value]) => {
        const source = settingSource(value);
        return source ? { name, kind: 'secret' as const, value: null, print: null, updatedAt: null, reference: source } : { name, kind, value, print: printOf(value), updatedAt: null };
      }),
    };
  },

  async apply(row, input) {
    const { credentialId, path, settings, name } = await siteOf(row);
    const { secretMode } = siteTargetSchema.parse(row.config);
    const secrets = secretMode === 'reference' ? input.set.filter((item) => item.kind === 'secret') : [];
    if (!secrets.every(fromVault)) throw new EnvError('env.error.keyVault');
    if (input.dryRun) return { detail: { validated: true, app: name }, warnings: secrets.length ? ['env.warning.vaultAccess'] : [] };
    const gone = new Set(input.remove.map((item) => item.name));
    const next = { ...Object.fromEntries(Object.entries(settings).filter(([key]) => !gone.has(key))), ...Object.fromEntries(input.set.map((item) => [item.name, secrets.includes(item) ? vaultSetting(item.reference!) : item.value])) };
    await azureChange(credentialId, path, { method: 'PUT', version: AZURE_API.web, body: { properties: next }, timeoutMs: 60_000 });
    return { detail: { app: name }, warnings: [], references: new Map(secrets.map((item) => [item.name, item.reference!])) };
  },
};
