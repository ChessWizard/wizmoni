import type { EndpointProbe } from '../endpoints/derive';
import { deriveEndpoint } from '../endpoints/derive';
import type { Percentiles } from '../metrics/percentiles';
import type { NatsDerived } from '../nats/derive';
import type { ApiConfig, ApiHealthConfig, EndpointConfig, ShownPlatform, WorkerConfig } from '../resources/kinds';
import { shownPlatform } from '../resources/kinds';
import type { ConsumePerf, PlatformInfo, ProducePerf, RelationInput, WorkerDerived } from '../workers/derive';
import { deriveWorker } from '../workers/derive';

export const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx'] as const;
export type StatusClass = (typeof STATUS_CLASSES)[number];

export const TRAFFIC_SOURCES = ['cloud_run', 'load_balancer', 'lambda', 'container_app', 'app_service'] as const;
export type TrafficSource = (typeof TRAFFIC_SOURCES)[number];

/** One minute of requests as the platform counted them; latency in milliseconds, and only the mean where the platform keeps no percentiles. */
export interface HttpTraffic {
  source: TrafficSource;
  at: number;
  requestRate: number;
  byClass: Record<StatusClass, number>;
  latency: { p50: number | null; p95: number | null; p99: number | null; mean: number | null };
  /** Per instance, the most requests it served at once during the minute. */
  concurrency: { p95: number | null; peak: number | null };
}

/** The last call of the API's own health check, made from where wizmoni runs. */
export interface ApiHealth {
  at: number;
  target: string;
  up: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  expected: string;
  error: string | null;
  certificate: { subject: string; issuer: string; validTo: number; daysLeft: number } | null;
  /** Response-time percentiles over the recent successful checks. */
  rolling: Percentiles;
}

export interface ApiCapacity {
  /** Requests one instance may serve at once: the platform's setting, else the one given by hand. */
  limit: number | null;
  used: number | null;
  peak: number | null;
  utilization: number | null;
  /** Requests being served at any moment, by Little's law: rate × mean latency. */
  inFlight: number | null;
  perInstanceRate?: number | null;
}

export interface ApiDerived {
  kind: 'api';
  at: number;
  platform: ShownPlatform;
  platformInfo: PlatformInfo;
  instances: number | null;
  instancesSource: WorkerDerived['instancesSource'];
  traffic: HttpTraffic | null;
  trafficError: string | null;
  errorShare: number | null;
  clientErrorShare: number | null;
  health: ApiHealth | null;
  capacity: ApiCapacity;
  slo: { latencyMs: number; errorPct: number };
  consumes: ConsumePerf[];
  produces: ProducePerf[];
}

export type ApiView = Omit<ApiDerived, 'kind'> & { kind: 'api' | 'webapp' };

export function apiView(derived: unknown): ApiView | null {
  const kind = (derived as { kind?: string } | null | undefined)?.kind;
  return kind === 'api' || kind === 'webapp' ? (derived as ApiView) : null;
}

/** The health check as an endpoint check, so both are made and judged the same way. */
export function healthEndpointConfig(health: ApiHealthConfig): EndpointConfig {
  return { ...health, slowMs: health.timeoutMs };
}

export function apiHealthFrom(health: ApiHealthConfig, probe: EndpointProbe, rolling: Percentiles = { p50: null, p95: null, p99: null, samples: 0 }): ApiHealth {
  const checked = deriveEndpoint(healthEndpointConfig(health), probe, rolling);
  return {
    at: checked.at,
    target: checked.target,
    up: checked.up,
    latencyMs: checked.latencyMs,
    statusCode: checked.statusCode,
    expected: checked.expected,
    error: checked.error,
    certificate: checked.certificate,
    rolling,
  };
}

function shareOf(traffic: HttpTraffic | null, item: StatusClass): number | null {
  if (!traffic || traffic.requestRate <= 0) return null;
  return traffic.byClass[item] / traffic.requestRate;
}

/** The API's platform fields read as a worker's, so instances and NATS relations are worked out once for every service. */
function asWorker(config: ApiConfig): WorkerConfig {
  return {
    platform: config.platform,
    cloudRun: config.cloudRun,
    kubernetes: config.kubernetes,
    docker: config.docker,
    aws: config.aws,
    azure: config.azure,
    natsConnectionName: config.natsConnectionName,
    concurrency: config.concurrency ?? 1,
  };
}

/**
 * An API seen from three sides: what its platform runs, what its traffic looked like in the
 * last minute the platform reported, and whether its health check answers from outside.
 * Any of them can be missing; the figures that need one stay unknown instead of zero.
 */
export function deriveApi(input: {
  at: number;
  config: ApiConfig;
  platform: PlatformInfo;
  relations: RelationInput[];
  nats: Record<string, NatsDerived | undefined>;
  targetUtilization: number;
  traffic: HttpTraffic | null;
  trafficError: string | null;
  health: ApiHealth | null;
}): ApiDerived {
  const { config, platform, traffic } = input;
  const base = deriveWorker({ at: input.at, config: asWorker(config), platform, relations: input.relations, nats: input.nats, targetUtilization: input.targetUtilization });
  const limit = platform.concurrencyLimit ?? config.concurrency ?? null;
  const used = traffic?.concurrency.p95 ?? null;
  return {
    kind: 'api',
    at: input.at,
    platform: shownPlatform(config),
    platformInfo: platform,
    instances: base.instances,
    instancesSource: base.instancesSource,
    traffic,
    trafficError: input.trafficError,
    errorShare: shareOf(traffic, '5xx'),
    clientErrorShare: shareOf(traffic, '4xx'),
    health: input.health,
    capacity: {
      limit,
      used,
      peak: traffic?.concurrency.peak ?? null,
      utilization: limit !== null && limit > 0 && used !== null ? used / limit : null,
      inFlight: traffic && traffic.latency.mean !== null ? (traffic.requestRate * traffic.latency.mean) / 1000 : null,
      perInstanceRate: config.perInstanceRate ?? null,
    },
    slo: { latencyMs: config.latencyMs, errorPct: config.errorPct },
    consumes: base.consumes,
    produces: base.produces,
  };
}
