import type { ApiConfig, ClickHouseConfig, EndpointConfig, NatsConfig, PostgresConfig, ProxyConfig, RedisConfig, ResourceConfig, ResourceKind, TlsConfig, WebappConfig, ZitadelConfig } from '../resources/kinds';
import type { CertificateCheck } from './types';

export type CertificateProtocol = 'tls' | 'nats' | 'postgres';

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
  protocol: CertificateProtocol;
  tls: TlsConfig;
  /** Which secret field holds the private key of the client certificate, when one is configured. */
  keyField: 'monitorKey' | 'clientKey' | 'key' | 'healthKey';
  verify: boolean;
  required: boolean;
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
  const add = (address: { host: string; port: number } | null, target: Omit<CertificateTarget, 'host' | 'port' | 'verify' | 'required'> & { verify?: boolean; required?: boolean }) => {
    if (!address || targets.some((item) => item.host === address.host && item.port === address.port)) return;
    targets.push({ ...address, ...target, verify: target.verify ?? !target.tls.insecure, required: target.required ?? true });
  };
  switch (kind) {
    case 'nats': {
      const nats = config as NatsConfig;
      if (/^https:/i.test(nats.monitorUrl)) add(parse(nats.monitorUrl, 443), { role: 'monitor', protocol: 'tls', tls: nats.monitorTls, keyField: 'monitorKey' });
      for (const server of natsServers(nats.serverUrl)) {
        add(parse(server, 4222), { role: 'client', protocol: 'nats', tls: nats.clientTls, keyField: 'clientKey', required: /^tls:/i.test(server) });
      }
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
    case 'postgres': {
      const postgres = config as PostgresConfig;
      if (postgres.sslMode !== 'disable' && postgres.address) {
        add(
          { host: postgres.address.replace(/^\[|\]$/g, ''), port: postgres.port },
          { role: 'client', protocol: 'postgres', tls: postgres.tls, keyField: 'key', verify: postgres.sslMode === 'verify-full' && !postgres.tls.insecure, required: postgres.sslMode !== 'prefer' },
        );
      }
      break;
    }
    case 'api': {
      const api = config as ApiConfig;
      if (/^https:/i.test(api.health.target)) add(parse(api.health.target, 443), { role: 'health', protocol: 'tls', tls: api.health.tls, keyField: 'healthKey' });
      break;
    }
    case 'webapp': {
      const web = config as WebappConfig;
      if (/^https:/i.test(web.health.target)) add(parse(web.health.target, 443), { role: 'health', protocol: 'tls', tls: web.health.tls, keyField: 'healthKey' });
      if (/^https:/i.test(web.url)) add(parse(web.url, 443), { role: web.health.target ? 'http' : 'health', protocol: 'tls', tls: web.health.tls, keyField: 'healthKey' });
      break;
    }
    case 'proxy': {
      const proxy = config as ProxyConfig;
      for (const site of proxy.sites) if (/^https:/i.test(site.url)) add(parse(site.url, 443), { role: 'http', protocol: 'tls', tls: proxy.siteTls, keyField: 'key' });
      if (/^https:/i.test(proxy.statusUrl)) add(parse(proxy.statusUrl, 443), { role: 'monitor', protocol: 'tls', tls: proxy.statusTls, keyField: 'key' });
      break;
    }
    case 'zitadel': {
      const zitadel = config as ZitadelConfig;
      if (/^https:/i.test(zitadel.url)) add(parse(zitadel.url, 443), { role: 'http', protocol: 'tls', tls: zitadel.tls, keyField: 'key' });
      if (/^https:/i.test(zitadel.internalUrl)) add(parse(zitadel.internalUrl, 443), { role: 'http', protocol: 'tls', tls: zitadel.tls, keyField: 'key' });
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

export function isIpAddress(host: string): boolean {
  const value = host.replace(/^\[|\]$/g, '');
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return value.split('.').every((part) => Number(part) <= 255);
  return value.includes(':') && /^[0-9a-f:.]+$/i.test(value);
}

export function identityOf(target: Pick<CertificateTarget, 'host' | 'tls'>): { name: string; ip: boolean; sni: string | null } {
  const name = (target.tls.serverName || target.host).trim().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const ip = isIpAddress(name);
  return { name, ip, sni: ip ? null : name };
}

export function addressOf(target: Pick<CertificateTarget, 'host' | 'port'>): string {
  return target.host.includes(':') ? `[${target.host}]:${target.port}` : `${target.host}:${target.port}`;
}
