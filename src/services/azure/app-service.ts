import type { AppPlan, SiteConfig, SiteInstance, SiteUsage, WebSite } from '@/core/azure/app-service';
import { appServicePlatform, planFor } from '@/core/azure/app-service';
import type { AzureTarget } from '@/core/azure/places';
import { AZURE_API, azureSiteId } from '@/core/azure/places';
import type { PlatformInfo } from '@/core/workers/derive';
import { cpuCores, memoryBytes } from '@/core/workers/quantity';
import { cachedFor } from '@/services/platforms/cached';
import { azureCall, azureChange, azurePages } from './client';
import { AZURE_METRICS_TTL_MS, azureSeries, newestBy } from './metrics';

const version = AZURE_API.web;

/** `shop/staging` is the slot `staging` of the app `shop`. */
export const webSite = (credentialId: string | null, target: AzureTarget): Promise<WebSite> => azureCall<WebSite>(credentialId, azureSiteId(target), { version });

export async function siteConfig(credentialId: string | null, target: AzureTarget): Promise<SiteConfig> {
  return (await azureCall<{ properties?: SiteConfig }>(credentialId, `${azureSiteId(target)}/config/web`, { version })).properties ?? {};
}

/** The settings an app reads as environment variables, with their values. */
export async function siteSettings(credentialId: string | null, target: AzureTarget): Promise<Record<string, string>> {
  return (await azureCall<{ properties?: Record<string, string> }>(credentialId, `${azureSiteId(target)}/config/appsettings/list`, { method: 'POST', version })).properties ?? {};
}

export function planOf(credentialId: string | null, site: WebSite): Promise<AppPlan | null> {
  const id = site.properties?.serverFarmId;
  if (!id) return Promise.resolve(null);
  return cachedFor(`azure:plan:${credentialId}:${id}`, 60_000, () => azureCall<AppPlan>(credentialId, id, { version }));
}

function usageOf(credentialId: string | null, id: string): Promise<SiteUsage> {
  return cachedFor(`azure:usage:${credentialId}:${id}`, AZURE_METRICS_TTL_MS, async () => {
    const to = Math.floor(Date.now() / 60_000) * 60_000;
    const filter = "Instance eq '*'";
    const range = { from: to - 10 * 60_000, to, interval: 'PT1M' } as const;
    const [cpu, memory] = await Promise.allSettled([
      azureSeries(credentialId, id, { seconds: { name: 'CpuTime', stat: 'total', filter } }, range),
      azureSeries(credentialId, id, { bytes: { name: 'MemoryWorkingSet', stat: 'average', filter } }, range),
    ]);
    const seconds = cpu.status === 'fulfilled' ? newestBy(cpu.value.seconds, 'Instance') : new Map<string, number>();
    return { cores: new Map([...seconds].map(([name, value]) => [name, value / 60])), memory: memory.status === 'fulfilled' ? newestBy(memory.value.bytes, 'Instance') : new Map() };
  });
}

export async function appServiceInfo(credentialId: string | null, target: AzureTarget): Promise<PlatformInfo> {
  const id = azureSiteId(target);
  const [site, config, instances, usage] = await Promise.all([
    webSite(credentialId, target),
    siteConfig(credentialId, target).catch(() => undefined),
    azurePages<SiteInstance>(credentialId, `${id}/instances`, { version }).catch(() => [] as SiteInstance[]),
    usageOf(credentialId, id).catch(() => null),
  ]);
  return appServicePlatform({ site, config, plan: await planOf(credentialId, site).catch(() => null), instances, usage });
}

async function ownPlan(credentialId: string | null, target: AzureTarget): Promise<{ plan: AppPlan; id: string }> {
  const id = (await webSite(credentialId, target)).properties?.serverFarmId;
  if (!id) throw new Error('The app has no App Service plan of its own.');
  return { id, plan: await azureCall<AppPlan>(credentialId, id, { version }) };
}

/** The number of instances belongs to the plan, so every app on it gets as many. */
export async function setPlanInstances(credentialId: string | null, target: AzureTarget, instances: number): Promise<{ field: string; plan: string; previous: number | null; apps: number | null; unchanged?: true }> {
  const { plan, id } = await ownPlan(credentialId, target);
  if (/^(?:Free|Shared|Dynamic|FlexConsumption)$/i.test(plan.sku?.tier ?? '')) throw new Error(`An App Service plan of the ${plan.sku?.tier} tier has no number of instances to set.`);
  if (instances < 1) throw new Error('An App Service plan has at least one instance; stop the app instead.');
  const about = { field: 'sku.capacity', plan: plan.name ?? '', previous: plan.sku?.capacity ?? null, apps: plan.properties?.numberOfSites ?? null };
  if (about.previous === instances) return { ...about, unchanged: true };
  await azureChange(credentialId, id, { method: 'PATCH', version, body: { sku: { ...plan.sku, capacity: instances } }, timeoutMs: 60_000 });
  return about;
}

export async function setPlanSize(credentialId: string | null, target: AzureTarget, shape: { cpu: string; memory: string }): Promise<{ field: string; plan: string; previous: Record<string, string>; now: Record<string, string>; unchanged?: true }> {
  const { plan, id } = await ownPlan(credentialId, target);
  const cores = cpuCores(shape.cpu);
  const memory = memoryBytes(shape.memory);
  const current = plan.sku?.name ?? '';
  const next = cores === null || memory === null ? null : planFor(current, cores, memory);
  if (!next) throw new Error(`There is no size as big as that in the family of the plan's size (${current || 'unknown'}).`);
  const about = { field: 'sku.name', plan: plan.name ?? '', previous: { size: current }, now: { size: next } };
  if (next.toLowerCase() === current.toLowerCase()) return { ...about, unchanged: true };
  await azureChange(credentialId, id, { method: 'PUT', version, body: { ...plan, sku: { name: next, tier: plan.sku?.tier, capacity: plan.sku?.capacity } }, timeoutMs: 60_000 });
  return about;
}

export function siteAction(credentialId: string | null, target: AzureTarget, action: 'restart' | 'start' | 'stop'): Promise<{ status: number; watch: string | null }> {
  return azureChange(credentialId, `${azureSiteId(target)}/${action}`, { method: 'POST', version });
}
