import type { ApiConfig, ClickHouseConfig, EndpointConfig, NatsConfig, RedisConfig, ResourceConfig, ResourceKind, TlsConfig } from '../resources/kinds';
import type { CertificateCheck } from './types';

/**
 * The TLS addresses of a resource whose certificates wizmoni checks: the NATS monitoring
 * address and client port, a `rediss://` Redis, an `https://` ClickHouse, an API's health
 * check and an endpoint's address. `starttls` is the NATS way: the server says hello in plain
 * text and the client switches to TLS when the server offers it.
 */
export interface CertificateTarget {
  host: string;
  port: number;
  role: CertificateCheck['role'];
  protocol: 'tls' | 'nats';
  tls: TlsConfig;
  /** Which secret field holds the private key of the client certificate, when one is configured. */
  keyField: 'monitorKey' | 'clientKey' | 'key' | 'healthKey';
}

function parse(value: string, defaultPort: number): { host: string; port: number } | null {
  try {
    const url = new URL(value);
    if (!url.hostname) return null;
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) || defaultPort };
  } catch {
    return null;
  }
}

function natsServers(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (/^[a-z]+:\/\//i.test(item) ? item : `nats://${item}`));
}

export function certificateTargets(kind: ResourceKind, config: ResourceConfig): CertificateTarget[] {
  const targets: CertificateTarget[] = [];
  const add = (address: { host: string; port: number } | null, target: Omit<CertificateTarget, 'host' | 'port'>) => {
    if (address && !targets.some((item) => item.host === address.host && item.port === address.port)) targets.push({ ...address, ...target });
  };
  switch (kind) {
    case 'nats': {
      const nats = config as NatsConfig;
      if (/^https:/i.test(nats.monitorUrl)) add(parse(nats.monitorUrl, 443), { role: 'monitor', protocol: 'tls', tls: nats.monitorTls, keyField: 'monitorKey' });
      for (const server of natsServers(nats.serverUrl)) add(parse(server, 4222), { role: 'client', protocol: 'nats', tls: nats.clientTls, keyField: 'clientKey' });
      break;
    }
    case 'redis': {
      const redis = config as RedisConfig;
      if (/^rediss:/i.test(redis.address)) add(parse(redis.address, 6379), { role: 'client', protocol: 'tls', tls: redis.tls, keyField: 'key' });
      break;
    }
    case 'clickhouse': {
      const clickhouse = config as ClickHouseConfig;
      if (/^https:/i.test(clickhouse.url)) add(parse(clickhouse.url, 8443), { role: 'http', protocol: 'tls', tls: clickhouse.tls, keyField: 'key' });
      break;
    }
    case 'api': {
      const api = config as ApiConfig;
      if (/^https:/i.test(api.health.target)) add(parse(api.health.target, 443), { role: 'health', protocol: 'tls', tls: api.health.tls, keyField: 'healthKey' });
      break;
    }
    case 'endpoint': {
      const endpoint = config as EndpointConfig;
      if (/^https:/i.test(endpoint.target)) add(parse(endpoint.target, 443), { role: 'endpoint', protocol: 'tls', tls: endpoint.tls, keyField: 'key' });
      break;
    }
    default:
      break;
  }
  return targets;
}
