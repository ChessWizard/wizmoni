import type { ApiConfig, ResourceKind, ServerHostConfig, WebappConfig, WorkerConfig } from './kinds';
import { API_PLATFORMS, configSchemaFor, isHttpAddress, SERVER_HOST_DEFAULT, WORKER_PLATFORMS } from './kinds';

type Place = Pick<WorkerConfig, 'platform' | 'cloudRun' | 'kubernetes' | 'docker'>;

const EMPTY: Place = {
  platform: 'none',
  cloudRun: { project: '', region: '', name: '' },
  kubernetes: { ...SERVER_HOST_DEFAULT.kubernetes },
  docker: SERVER_HOST_DEFAULT.docker,
};

const PLATFORM = ['worker', 'api', 'webapp'];
const HOSTED = ['proxy', 'zitadel'];
const LIMITED = ['api', 'webapp', 'proxy'];
const ONE_AT_A_TIME = 1;

function placeOf(kind: ResourceKind, config: Record<string, unknown>): Place {
  if (PLATFORM.includes(kind)) {
    const { platform, cloudRun, kubernetes, docker } = config as Partial<Place>;
    return { platform: platform ?? 'none', cloudRun: cloudRun ?? EMPTY.cloudRun, kubernetes: kubernetes ?? EMPTY.kubernetes, docker: docker ?? EMPTY.docker };
  }
  if (HOSTED.includes(kind)) {
    const { host, kubernetes, docker } = config as Partial<ServerHostConfig>;
    return { ...EMPTY, platform: host === 'docker' || host === 'kubernetes' ? host : 'none', kubernetes: kubernetes ?? EMPTY.kubernetes, docker: docker ?? EMPTY.docker };
  }
  return EMPTY;
}

function platformFields(place: Place, to: ResourceKind): Record<string, unknown> {
  const known: readonly string[] = to === 'worker' ? WORKER_PLATFORMS : API_PLATFORMS;
  const cron = to !== 'worker' && place.kubernetes.workload === 'cronjob';
  const platform = known.includes(place.platform) && !(cron && place.platform === 'kubernetes') ? place.platform : 'none';
  return { platform, cloudRun: place.cloudRun, kubernetes: cron ? { ...place.kubernetes, workload: 'deployment' } : place.kubernetes, docker: place.docker };
}

function hostFields(place: Place): Record<string, unknown> {
  const cron = place.kubernetes.workload === 'cronjob';
  const host = place.platform === 'docker' ? 'docker' : place.platform === 'kubernetes' && !cron ? 'kubernetes' : 'other';
  return { host, docker: place.docker, kubernetes: cron ? { ...place.kubernetes, workload: 'deployment' } : place.kubernetes };
}

function addressOf(kind: ResourceKind, config: Record<string, unknown>): string {
  const text = (value: unknown) => (typeof value === 'string' && isHttpAddress(value) ? value : '');
  switch (kind) {
    case 'webapp':
      return text((config as Partial<WebappConfig>).url) || text((config as Partial<WebappConfig>).health?.target);
    case 'api':
      return text((config as Partial<ApiConfig>).health?.target);
    case 'proxy':
      return text((config as { sites?: { url?: unknown }[] }).sites?.[0]?.url);
    case 'zitadel':
      return text(config.url);
    default:
      return '';
  }
}

function originOf(address: string): string {
  return address ? new URL(address).origin : '';
}

export function convertConfig(from: ResourceKind, config: unknown, to: ResourceKind): Record<string, unknown> {
  const own = (config ?? {}) as Record<string, unknown>;
  if (from === to) return own;
  const place = placeOf(from, own);
  const address = addressOf(from, own);
  const capacity = PLATFORM.includes(from) ? { ...(own.concurrency === undefined || own.concurrency === ONE_AT_A_TIME ? {} : { concurrency: own.concurrency }), ...(own.perInstanceRate === undefined ? {} : { perInstanceRate: own.perInstanceRate }) } : {};
  const limits = LIMITED.includes(from) ? { latencyMs: own.latencyMs, errorPct: own.errorPct } : {};
  const health = from === 'api' || from === 'webapp' ? { health: own.health } : {};
  const nats = PLATFORM.includes(from) && typeof own.natsConnectionName === 'string' ? { natsConnectionName: own.natsConnectionName } : {};
  switch (to) {
    case 'worker':
      return { ...platformFields(place, to), ...nats, ...capacity };
    case 'api':
      return { ...platformFields(place, to), ...nats, ...capacity, ...limits, ...health, ...(from === 'webapp' || !address ? {} : { health: { target: address } }) };
    case 'webapp':
      return { ...platformFields(place, to), ...nats, ...capacity, ...limits, ...health, url: originOf(address) };
    case 'proxy':
      return { ...hostFields(place), ...limits, sites: address ? [{ url: address, expectStatus: '200-399' }] : [] };
    case 'zitadel':
      return { ...hostFields(place), url: originOf(address) };
    default:
      return own;
  }
}

export function convertible(from: ResourceKind, config: unknown, to: ResourceKind, extra: Record<string, unknown> = {}): Record<string, unknown> | null {
  const parsed = configSchemaFor(to).safeParse({ ...convertConfig(from, config, to), ...extra });
  return parsed.success ? (parsed.data as Record<string, unknown>) : null;
}
