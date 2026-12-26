import { describeError } from '@/core/format/errors';
import { parsePrometheus } from '@/core/metrics/prometheus';
import type { NginxPlusParts, ProxyReading, StatusAddress } from '@/core/proxies/status';
import { emptyReading, isCaddyMetric, isEnvoyMetric, isTraefikMetric, parseStubStatus, readApache, readCaddy, readEnvoy, readHaproxy, readNginxPlus, readTraefik, statusAddresses } from '@/core/proxies/status';
import type { ProxyConfig, ProxySecret } from '@/core/resources/kinds';
import type { HttpOptions } from '@/services/net/http';
import { httpCall } from '@/services/net/http';
import { authOf } from '@/services/endpoints/probe';

const MAX_BYTES = 16 * 1024 * 1024;

export function proxyHttp(config: ProxyConfig, secret: ProxySecret): HttpOptions {
  const { statusAuth: auth, statusTls: tls } = config;
  return {
    auth: authOf({ auth } as Parameters<typeof authOf>[0], { password: secret.password, token: secret.token, header: secret.header }),
    tls: { ca: tls.ca, cert: tls.cert, key: secret.key, serverName: tls.serverName, insecure: tls.insecure },
    timeoutMs: config.timeoutMs,
    maxBytes: MAX_BYTES,
  };
}

async function textOf(url: string, options: HttpOptions): Promise<{ body: string; latencyMs: number }> {
  const answer = await httpCall(url, options);
  if (answer.status < 200 || answer.status >= 300) throw new Error(`${new URL(url).pathname} answered ${answer.status}${answer.body.trim() ? `: ${answer.body.trim().replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
  return { body: answer.body, latencyMs: answer.latencyMs };
}

async function jsonOf<T>(url: string, options: HttpOptions): Promise<T | null> {
  try {
    return JSON.parse((await textOf(url, options)).body) as T;
  } catch {
    return null;
  }
}

async function plusParts(base: string, options: HttpOptions): Promise<{ parts: NginxPlusParts; latencyMs: number }> {
  const versioned = /\/\d+$/.test(base);
  const { body, latencyMs } = await textOf(versioned ? base : `${base}/`, options);
  const listed = JSON.parse(body) as unknown;
  const newest = !versioned && Array.isArray(listed) ? Math.max(...listed.map(Number).filter(Number.isFinite)) : null;
  if (!versioned && (newest === null || !Number.isFinite(newest))) throw new Error('The nginx Plus API did not list its versions.');
  const root = versioned ? base : `${base}/${newest}`;
  const [nginx, connections, requests, zones, upstreams] = await Promise.all([
    jsonOf<NonNullable<NginxPlusParts['nginx']>>(`${root}/nginx`, options),
    jsonOf<NonNullable<NginxPlusParts['connections']>>(`${root}/connections`, options),
    jsonOf<NonNullable<NginxPlusParts['requests']>>(`${root}/http/requests`, options),
    jsonOf<NonNullable<NginxPlusParts['zones']>>(`${root}/http/server_zones`, options),
    jsonOf<NonNullable<NginxPlusParts['upstreams']>>(`${root}/http/upstreams`, options),
  ]);
  if (!connections && !requests) throw new Error('The nginx Plus API answered without connection or request counters.');
  return { parts: { nginx, connections, requests, zones, upstreams }, latencyMs };
}

export interface StatusResult {
  reading: ProxyReading | null;
  error: string | null;
  latencyMs: number | null;
}

export async function readProxyStatus(config: ProxyConfig, secret: ProxySecret, now = Date.now()): Promise<StatusResult> {
  if (!config.statusUrl) return { reading: null, error: null, latencyMs: null };
  const options = proxyHttp(config, secret);
  try {
    const addresses = statusAddresses(config.engine, config.statusUrl);
    const main = addresses[0];
    const extra = (part: StatusAddress['part']) => addresses.find((address) => address.part === part)?.url;
    if (main.part === 'plus') {
      const { parts, latencyMs } = await plusParts(main.url, options);
      return { reading: readNginxPlus(parts, now), error: null, latencyMs };
    }
    const { body, latencyMs } = await textOf(main.url, options);
    let reading: ProxyReading | null = null;
    switch (config.engine) {
      case 'nginx':
        reading = parseStubStatus(body);
        break;
      case 'traefik': {
        const version = await jsonOf<{ Version?: string }>(extra('version') ?? '', options);
        const samples = parsePrometheus(body, isTraefikMetric);
        reading = samples.length ? readTraefik(samples, version?.Version ?? null, now) : null;
        break;
      }
      case 'caddy': {
        const upstreams = await jsonOf<{ address?: string; num_requests?: number; fails?: number }[]>(extra('upstreams') ?? '', options);
        const samples = parsePrometheus(body, isCaddyMetric);
        reading = samples.length ? readCaddy(samples, Array.isArray(upstreams) ? upstreams : null, now) : null;
        break;
      }
      case 'haproxy':
        reading = readHaproxy(body);
        break;
      case 'envoy': {
        const [clusters, info] = await Promise.all([jsonOf<Parameters<typeof readEnvoy>[1]>(extra('clusters') ?? '', options), jsonOf<{ version?: string }>(extra('info') ?? '', options)]);
        const samples = parsePrometheus(body, isEnvoyMetric);
        reading = samples.length ? readEnvoy(samples, clusters, info?.version?.split('/')[1] ?? info?.version ?? null, now) : null;
        break;
      }
      case 'apache':
        reading = readApache(body);
        break;
      default:
        reading = emptyReading(config.engine);
    }
    return reading ? { reading, error: null, latencyMs } : { reading: null, error: `${new URL(main.url).pathname} answered, but not with the status page of ${config.engine}.`, latencyMs };
  } catch (error) {
    return { reading: null, error: describeError(error), latencyMs: null };
  }
}
