import type { PlatformInfo } from '../workers/derive';
import { EMPTY_PLATFORM } from '../workers/derive';
import type { InstanceState, PlatformInstance, PlatformNote } from '../workers/instances';
import { coresText, EMPTY_INSTANCE, memoryText, shareOf, summarizeInstances } from '../workers/instances';

const GIB = 1024 ** 3;

/** Cores and memory of one instance by the size of its plan, as Azure publishes them. */
const PLAN_SIZES: Record<string, readonly [cores: number, gib: number]> = {
  B1: [1, 1.75], B2: [2, 3.5], B3: [4, 7],
  S1: [1, 1.75], S2: [2, 3.5], S3: [4, 7],
  P1v2: [1, 3.5], P2v2: [2, 7], P3v2: [4, 14],
  P0v3: [1, 4], P1v3: [2, 8], P2v3: [4, 16], P3v3: [8, 32],
  P1mv3: [2, 16], P2mv3: [4, 32], P3mv3: [8, 64], P4mv3: [16, 128], P5mv3: [32, 256],
  P0v4: [1, 4], P1v4: [2, 8], P2v4: [4, 16], P3v4: [8, 32],
  P1mv4: [2, 16], P2mv4: [4, 32], P3mv4: [8, 64], P4mv4: [16, 128], P5mv4: [32, 256],
  I1v2: [2, 8], I2v2: [4, 16], I3v2: [8, 32], I4v2: [16, 64], I5v2: [32, 128], I6v2: [64, 256],
  I1mv2: [2, 16], I2mv2: [4, 32], I3mv2: [8, 64], I4mv2: [16, 128], I5mv2: [32, 256],
  EP1: [1, 3.5], EP2: [2, 7], EP3: [4, 14],
};
const SIZES = new Map(Object.entries(PLAN_SIZES).map(([name, size]) => [name.toLowerCase(), size]));

export function planSize(sku: string | undefined): { cores: number | null; memory: number | null } {
  const size = SIZES.get((sku ?? '').toLowerCase());
  return size ? { cores: size[0], memory: size[1] * GIB } : { cores: null, memory: null };
}

/** `P1v3`, `P2v3` and `P0v3` are one family, `P1mv3` is another; an app moves between the sizes of its own. */
const familyOf = (sku: string): string => sku.replace(/\d+/, '#').toLowerCase();

/** The smallest plan of the same family that has at least the cores and memory asked for. */
export function planFor(sku: string, cores: number, bytes: number): string | null {
  const fitting = Object.entries(PLAN_SIZES).filter(([name, [has, gib]]) => familyOf(name) === familyOf(sku) && has >= cores && gib * GIB >= bytes);
  return fitting.sort((a, b) => a[1][0] - b[1][0] || a[1][1] - b[1][1])[0]?.[0] ?? null;
}

export interface WebSite {
  id?: string;
  name?: string;
  kind?: string;
  location?: string;
  properties?: {
    state?: string;
    enabled?: boolean;
    availabilityState?: string;
    defaultHostName?: string;
    hostNames?: string[];
    serverFarmId?: string;
    httpsOnly?: boolean;
    lastModifiedTimeUtc?: string;
    siteConfig?: SiteConfig;
    functionAppConfig?: { runtime?: { name?: string; version?: string }; scaleAndConcurrency?: { maximumInstanceCount?: number; instanceMemoryMB?: number } };
    [field: string]: unknown;
  };
}

export interface SiteConfig {
  numberOfWorkers?: number;
  linuxFxVersion?: string;
  windowsFxVersion?: string;
  netFrameworkVersion?: string;
  alwaysOn?: boolean;
  healthCheckPath?: string;
  minTlsVersion?: string;
  ftpsState?: string;
  remoteDebuggingEnabled?: boolean;
  publicNetworkAccess?: string;
  minimumElasticInstanceCount?: number;
  functionAppScaleLimit?: number;
  [field: string]: unknown;
}

export interface AppPlan {
  id?: string;
  name?: string;
  sku?: { name?: string; tier?: string; capacity?: number };
  properties?: { numberOfWorkers?: number; maximumNumberOfWorkers?: number; elasticScaleEnabled?: boolean; maximumElasticWorkerCount?: number; perSiteScaling?: boolean; numberOfSites?: number };
}

export interface SiteInstance {
  name?: string;
  properties?: { state?: string; physicalZone?: string };
}

export interface SiteUsage {
  cores: Map<string, number>;
  memory: Map<string, number>;
}

const STATES: Record<string, InstanceState> = { READY: 'running', STOPPED: 'stopped' };

export function siteImage(site: WebSite, config: SiteConfig | undefined): string | null {
  const version = config?.linuxFxVersion || config?.windowsFxVersion || '';
  if (/^docker\|/i.test(version)) return version.slice('docker|'.length);
  if (version) return version.replace('|', ' ');
  const runtime = site.properties?.functionAppConfig?.runtime;
  return runtime?.name ? [runtime.name, runtime.version].filter(Boolean).join(' ') : config?.netFrameworkVersion ? `.NET ${config.netFrameworkVersion}` : null;
}

export function siteUrl(site: WebSite): string | null {
  const host = site.properties?.defaultHostName;
  return host ? `https://${host}` : null;
}

/** Azure names an instance with a long hash; its beginning tells it apart. */
function instanceOf(instance: SiteInstance, size: { cores: number | null; memory: number | null }, usage: SiteUsage | null, image: string, node: string): PlatformInstance {
  const id = instance.name ?? '';
  const read = (from: Map<string, number> | undefined): number | null => [...(from ?? new Map<string, number>())].find(([name]) => name && (id.startsWith(name) || name.startsWith(id)))?.[1] ?? null;
  const cores = read(usage?.cores);
  const memory = read(usage?.memory);
  return {
    ...EMPTY_INSTANCE,
    id,
    name: id.slice(0, 12),
    state: STATES[instance.properties?.state ?? ''] ?? 'unknown',
    cores,
    cpuLimit: size.cores,
    cpuShare: shareOf(cores, size.cores),
    memory,
    memoryLimit: size.memory,
    memoryShare: shareOf(memory, size.memory),
    image,
    node: [node, instance.properties?.physicalZone].filter(Boolean).join(' · '),
  };
}

function siteNote(site: WebSite): PlatformNote | null {
  const properties = site.properties ?? {};
  if (properties.state && properties.state !== 'Running') return { code: 'stopped', detail: properties.state };
  if (properties.enabled === false) return { code: 'stopped', detail: 'disabled' };
  return properties.availabilityState && properties.availabilityState !== 'Normal' ? { code: 'partly', detail: properties.availabilityState } : null;
}

/** An app or a function app of App Service. Its instances are those of the plan it runs on, which it may share with other apps. */
export function appServicePlatform(input: { site: WebSite; config?: SiteConfig; plan: AppPlan | null; instances: SiteInstance[]; usage: SiteUsage | null }): PlatformInfo {
  const { site, plan, usage } = input;
  const config = input.config ?? site.properties?.siteConfig;
  const flex = site.properties?.functionAppConfig?.scaleAndConcurrency;
  const known = planSize(plan?.sku?.name);
  const size = flex?.instanceMemoryMB ? { cores: null, memory: flex.instanceMemoryMB * 1024 ** 2 } : known;
  const image = siteImage(site, config);
  const summary = summarizeInstances(input.instances.map((instance) => instanceOf(instance, size, usage, image ?? '', plan?.sku?.name ?? '')));
  const elastic = plan?.properties?.elasticScaleEnabled === true || /^(?:Dynamic|FlexConsumption|ElasticPremium)$/i.test(plan?.sku?.tier ?? '');
  const note = siteNote(site) ?? (input.instances.length || !elastic ? (input.instances.length ? summary.note : null) : { code: 'zero' as const, detail: '' });
  const planned = plan?.sku?.capacity ?? null;
  const apps = plan?.properties?.numberOfSites ?? 0;
  return {
    ...EMPTY_PLATFORM,
    ...summary,
    instances: input.instances.length ? summary.instances : elastic ? 0 : planned,
    reachable: true,
    minInstances: elastic ? (config?.minimumElasticInstanceCount ?? 0) : planned,
    maxInstances: flex?.maximumInstanceCount ?? (elastic ? (config?.functionAppScaleLimit || plan?.properties?.maximumElasticWorkerCount || null) : (plan?.properties?.maximumNumberOfWorkers ?? null)),
    manualInstances: elastic ? null : planned,
    scalingMode: elastic ? 'AUTOMATIC' : 'MANUAL',
    ready: note === null ? true : note.code === 'zero' ? null : false,
    revision: site.properties?.lastModifiedTimeUtc ?? null,
    image,
    cpuLimit: coresText(size.cores),
    memoryLimit: memoryText(size.memory),
    url: siteUrl(site),
    note,
    ...(plan && apps > 1 ? { shared: { plan: plan.name ?? '', apps } } : {}),
  };
}
