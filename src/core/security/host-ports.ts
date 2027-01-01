import type { Severity } from '../rules/types';
import type { HeaderBag } from '../web/headers';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, worstOf } from './checks';
import { listed } from './stores';

export interface ScannedPort {
  port: number;
  service: string;
  severity: Severity;
}

const port = (number: number, service: string, severity: Severity): ScannedPort => ({ port: number, service, severity });

export const SCANNED_PORTS: readonly ScannedPort[] = [
  port(21, 'FTP', 'WARN'),
  port(22, 'SSH', 'INFO'),
  port(23, 'Telnet', 'CRIT'),
  port(111, 'rpcbind', 'WARN'),
  port(135, 'Windows RPC', 'WARN'),
  port(139, 'NetBIOS', 'WARN'),
  port(389, 'LDAP', 'WARN'),
  port(445, 'SMB', 'CRIT'),
  port(873, 'rsync', 'WARN'),
  port(1433, 'SQL Server', 'WARN'),
  port(1521, 'Oracle', 'WARN'),
  port(2049, 'NFS', 'CRIT'),
  port(2375, 'Docker', 'CRIT'),
  port(2376, 'Docker TLS', 'WARN'),
  port(2377, 'Docker Swarm', 'WARN'),
  port(2379, 'etcd', 'CRIT'),
  port(3306, 'MySQL', 'WARN'),
  port(3389, 'Remote Desktop', 'WARN'),
  port(4222, 'NATS', 'WARN'),
  port(5000, 'Container registry', 'WARN'),
  port(5432, 'PostgreSQL', 'WARN'),
  port(5601, 'Kibana', 'WARN'),
  port(5672, 'AMQP', 'WARN'),
  port(5900, 'VNC', 'CRIT'),
  port(5984, 'CouchDB', 'WARN'),
  port(6222, 'NATS cluster', 'CRIT'),
  port(6379, 'Redis', 'CRIT'),
  port(6432, 'PgBouncer', 'WARN'),
  port(6443, 'Kubernetes API', 'WARN'),
  port(8123, 'ClickHouse HTTP', 'WARN'),
  port(8200, 'Vault', 'WARN'),
  port(8222, 'NATS monitoring', 'CRIT'),
  port(8500, 'Consul', 'CRIT'),
  port(9000, 'ClickHouse', 'CRIT'),
  port(9009, 'ClickHouse replication', 'CRIT'),
  port(9090, 'Prometheus', 'WARN'),
  port(9092, 'Kafka', 'WARN'),
  port(9100, 'Node exporter', 'WARN'),
  port(9200, 'Elasticsearch', 'CRIT'),
  port(9443, 'Portainer', 'WARN'),
  port(10250, 'kubelet', 'CRIT'),
  port(11211, 'Memcached', 'CRIT'),
  port(15672, 'RabbitMQ management', 'WARN'),
  port(26379, 'Redis Sentinel', 'CRIT'),
  port(27017, 'MongoDB', 'CRIT'),
  port(50000, 'Jenkins agent', 'WARN'),
];

const SHARED_NAME = /(^|\.)(cloudflare(ssl)?\.(com|net)|cdn\.cloudflare\.net|cloudfront\.net|fastly\.net|fastlylb\.net|akamai(edge|zed)?\.net|edgekey\.net|edgesuite\.net|azureedge\.net|azurefd\.net|trafficmanager\.net|azurewebsites\.net|googlehosted\.com|run\.app|appspot\.com|web\.app|firebaseapp\.com|vercel(-dns)?(-\d+)?\.(com|app)|netlify\.(app|com)|herokuapp\.com|herokudns\.com|github\.io|gitlab\.io|pages\.dev|workers\.dev|onrender\.com|fly\.dev|railway\.app|elb\.amazonaws\.com|awsglobalaccelerator\.com|b-cdn\.net)$/i;
/** Names that Amazon and Azure hand out for services behind their own front doors. */
const CLOUD_NAME = /(^|\.)((elb|execute-api|s3|s3-website)([.-][a-z0-9-]+)?\.amazonaws\.com(\.cn)?|on\.aws|awsapprunner\.com|amplifyapp\.com|cloudfront\.cn|azurecontainerapps\.io|azurestaticapps\.net|azure-api\.net|(blob|web)\.core\.(windows\.net|chinacloudapi\.cn)|chinacloudsites\.cn|azurewebsites\.us)$/i;
const SHARED_HEADERS = ['cf-ray', 'x-vercel-id', 'x-amz-cf-id', 'x-nf-request-id', 'x-fastly-request-id', 'x-azure-ref', 'x-github-request-id', 'fly-request-id', 'x-cloud-trace-context'];

/** Whether an address belongs to a platform many customers share, so that its other ports are not the project's. */
export function sharedPlatform(names: readonly string[], headers: HeaderBag): boolean {
  const plain = names.map((name) => name.replace(/\.$/, ''));
  if (plain.some((name) => SHARED_NAME.test(name) || CLOUD_NAME.test(name))) return true;
  if (SHARED_HEADERS.some((name) => headers[name] !== undefined)) return true;
  const text = (name: string) => String(headers[name] ?? '');
  return /cloudflare|akamai|vercel|netlify/i.test(text('server')) || /\b1\.1 google\b|varnish|cloudfront/i.test(text('via'));
}

export interface HostPorts {
  host: string;
  skipped: 'private' | 'shared' | null;
  open: number[];
  asked: number;
}

export function hostPortsOutcome(hosts: readonly HostPorts[]): CheckOutcome {
  const key = 'security.host.ports';
  if (!hosts.length) return skipped(key, 'noAddress');
  const scanned = hosts.filter((host) => host.skipped === null);
  if (!scanned.length) return skipped(key, hosts.some((host) => host.skipped === 'shared') ? 'sharedPlatform' : 'privateAddress');
  const found = scanned.flatMap((host) => host.open.flatMap((number) => {
    const known = SCANNED_PORTS.find((item) => item.port === number);
    return known ? [{ host: host.host, ...known }] : [];
  }));
  const evidence = { hosts: scanned.map((host) => ({ host: host.host, asked: host.asked, open: host.open })) };
  if (!found.length) return passed(key, evidence);
  return failed(key, worstOf(found.map((item) => item.severity)) ?? 'WARN', { count: found.length, items: listed(found.map((item) => `${item.host}:${item.port} (${item.service})`), 4), host: found[0].host, port: found[0].port, service: found[0].service }, evidence);
}
