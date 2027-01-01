import type { ProxySnapshot } from '@/core/proxies/derive';
import type { EndpointConfig, ProxyConfig, ProxySecret } from '@/core/resources/kinds';
import { HTTP_AUTH_DEFAULT } from '@/core/resources/kinds';
import { summarizeHits } from '@/core/web/traffic';
import { probeEndpoint } from '@/services/endpoints/probe';
import { hostPlatform } from '@/services/hosts/platform';
import type { ResourceRecord } from '@/services/resources/repo';
import { lineDelay, nextLogWindow, noteLogWindow, readWebLog, webLogReadable } from '@/services/weblogs/read';
import { readProxyStatus } from './status';

export function siteCheck(config: Pick<ProxyConfig, 'siteTls' | 'timeoutMs' | 'latencyMs'>, site: ProxyConfig['sites'][number]): EndpointConfig {
  return { target: site.url, method: 'GET', expectStatus: site.expectStatus, bodyContains: '', auth: HTTP_AUTH_DEFAULT, headers: [], tls: config.siteTls, timeoutMs: config.timeoutMs, slowMs: config.latencyMs };
}

export async function readProxy(resource: ResourceRecord, secret: ProxySecret): Promise<ProxySnapshot> {
  const config = resource.config as ProxyConfig;
  const at = Date.now();
  const delay = lineDelay(config.host);
  const window = nextLogWindow(resource.id, at - (delay ?? 0), resource.intervalSec);
  const withLog = config.accessLog && delay !== null && webLogReadable(resource);
  const [status, platform, sites, log] = await Promise.all([
    readProxyStatus(config, secret, at),
    hostPlatform('proxy', config, resource.credentialId, secret),
    Promise.all(config.sites.map(async (site) => ({ url: site.url, ...(await probeEndpoint(siteCheck(config, site), {})) }))),
    withLog ? readWebLog(resource, window) : Promise.resolve(null),
  ]);
  if (log && !log.error) noteLogWindow(resource.id, window.to);
  return {
    at,
    reading: status.reading,
    statusError: status.error,
    statusLatencyMs: status.latencyMs,
    sites,
    log: log && !log.error ? { windowSec: Math.max(1, (window.to - window.from) / 1000), delaySec: (delay ?? 0) / 1000, summary: summarizeHits(log.hits), unread: log.unread, truncated: log.truncated } : null,
    logError: log?.error ?? null,
    platform,
  };
}
