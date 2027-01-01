import type { CloudId } from '../providers/registry';
export const PORT_RISKS = ['critical', 'high'] as const;
export type PortRisk = (typeof PORT_RISKS)[number];

export interface KnownPort {
  from: number;
  to: number;
  service: string;
  risk: PortRisk;
}

function known(from: number, service: string, risk: PortRisk, to = from): KnownPort {
  return { from, to, service, risk };
}

export const KNOWN_PORTS: readonly KnownPort[] = [
  known(22, 'ssh', 'high'),
  known(3389, 'rdp', 'high'),
  known(2375, 'docker', 'critical'),
  known(2376, 'dockerTls', 'high'),
  known(2379, 'etcd', 'critical', 2380),
  known(6443, 'kubeApi', 'high'),
  known(10250, 'kubelet', 'critical'),
  known(4222, 'natsClient', 'high'),
  known(6222, 'natsCluster', 'critical'),
  known(7422, 'natsLeaf', 'high'),
  known(8222, 'natsMonitor', 'critical'),
  known(6379, 'redis', 'critical', 6380),
  known(16379, 'redisBus', 'critical'),
  known(26379, 'redisSentinel', 'critical'),
  known(8123, 'clickhouseHttp', 'high'),
  known(9000, 'clickhouseNative', 'critical'),
  known(9440, 'clickhouseNativeTls', 'high'),
  known(9009, 'clickhouseInterserver', 'critical'),
  known(5432, 'postgres', 'high'),
  known(6432, 'pgbouncer', 'high'),
  known(3306, 'mysql', 'high'),
  known(27017, 'mongodb', 'critical'),
  known(9200, 'elasticsearch', 'critical'),
  known(11211, 'memcached', 'critical'),
  known(9090, 'prometheus', 'high'),
  known(9100, 'nodeExporter', 'high'),
];

export const PORT_SERVICES = [...new Set([...KNOWN_PORTS.map((item) => item.service), 'declared', 'allPorts'])];

export interface PortRange {
  from: number;
  to: number;
}

export function parsePorts(ports: string[] | undefined): PortRange[] {
  if (!ports || !ports.length) return [{ from: 0, to: 65535 }];
  return ports.flatMap((spec) => {
    const match = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(spec.trim());
    if (!match) return [];
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    return from <= to && to <= 65535 ? [{ from, to }] : [];
  });
}

export function isWorldRange(range: string): boolean {
  const value = range.trim();
  return value === '0.0.0.0/0' || value === '::/0';
}

export interface FirewallEntry {
  IPProtocol: string;
  ports?: string[];
}

export interface GceFirewall {
  name: string;
  /** What a command needs to name the rule, for clouds where its name is not enough. */
  reference?: string;
  network?: string;
  direction?: string;
  priority?: number;
  disabled?: boolean;
  sourceRanges?: string[];
  targetTags?: string[];
  targetServiceAccounts?: string[];
  allowed?: FirewallEntry[];
  denied?: FirewallEntry[];
}

export interface ExposedInstance {
  name: string;
  /** What its cloud calls the machine, when that is not its name. */
  id?: string;
  /** The key the ports of a resource on this machine are declared under, when it is not made of project, zone and name. */
  declaredAs?: string;
  zone?: string;
  status?: string;
  tags?: { items?: string[] };
  serviceAccounts?: { email?: string }[];
  networkInterfaces?: { network?: string; accessConfigs?: { natIP?: string }[]; ipv6AccessConfigs?: { externalIpv6?: string }[] }[];
}

export interface DeclaredPort {
  port: number;
  resourceId: string;
  resourceName: string;
  risk: PortRisk;
}

export interface ExposedPort {
  from: number;
  to: number;
  service: string;
  risk: PortRisk;
  resource: string | null;
}

export interface Exposure {
  key: string;
  cloud: CloudId;
  project: string;
  zone: string;
  instance: string;
  machine: string;
  status: string;
  rule: string;
  reference: string;
  network: string;
  priority: number;
  sources: string[];
  externalIps: string[];
  allPorts: boolean;
  ports: ExposedPort[];
  risk: PortRisk;
  resourceIds: string[];
}

export function lastSegment(url: string | undefined): string {
  if (!url) return '';
  const parts = url.split('/');
  return parts[parts.length - 1] ?? url;
}

function networkPath(url: string | undefined): string {
  if (!url) return '';
  const index = url.indexOf('projects/');
  return index >= 0 ? url.slice(index) : url;
}

function sameNetwork(rule: string | undefined, nic: string | undefined): boolean {
  if (!rule || !nic) return true;
  const left = networkPath(rule);
  const right = networkPath(nic);
  if (left.startsWith('projects/') && right.startsWith('projects/')) return left === right;
  return lastSegment(rule) === lastSegment(nic);
}

function tcpCoverage(entries: FirewallEntry[] | undefined): { ranges: PortRange[]; all: boolean } {
  const ranges: PortRange[] = [];
  let all = false;
  for (const entry of entries ?? []) {
    const protocol = entry.IPProtocol.toLowerCase();
    if (protocol === 'all') {
      all = true;
      continue;
    }
    if (protocol !== 'tcp' && protocol !== '6') continue;
    const parsed = parsePorts(entry.ports);
    ranges.push(...parsed);
    if (parsed.some((range) => range.from <= 1 && range.to >= 65535)) all = true;
  }
  return { ranges, all };
}

function overlaps(coverage: { ranges: PortRange[]; all: boolean }, port: PortRange): boolean {
  if (coverage.all) return true;
  return coverage.ranges.some((range) => range.from <= port.to && port.from <= range.to);
}

export function targets(rule: GceFirewall, instance: ExposedInstance, network: string | undefined): boolean {
  if (!sameNetwork(rule.network, network)) return false;
  if (rule.targetTags?.length) {
    const tags = instance.tags?.items ?? [];
    return rule.targetTags.some((tag) => tags.includes(tag));
  }
  if (rule.targetServiceAccounts?.length) {
    const accounts = (instance.serviceAccounts ?? []).map((item) => item.email ?? '');
    return rule.targetServiceAccounts.some((email) => accounts.includes(email));
  }
  return true;
}

function worldOpen(rule: GceFirewall): boolean {
  return (rule.direction ?? 'INGRESS') === 'INGRESS' && !rule.disabled && (rule.sourceRanges ?? []).some(isWorldRange);
}

export function instanceKey(project: string, zone: string, instance: string): string {
  return `${project}/${zone}/${instance}`;
}

export function exposuresOf(project: string, firewalls: GceFirewall[], instances: ExposedInstance[], declared: Map<string, DeclaredPort[]> = new Map(), cloud: CloudId = 'gcp'): Exposure[] {
  const allows = firewalls.filter((rule) => worldOpen(rule) && rule.allowed?.length);
  const denies = firewalls.filter((rule) => worldOpen(rule) && rule.denied?.length);
  const out: Exposure[] = [];
  for (const instance of instances) {
    const zone = lastSegment(instance.zone);
    const own = declared.get(instance.declaredAs ?? instanceKey(project, zone, instance.name)) ?? [];
    for (const nic of instance.networkInterfaces ?? []) {
      const externalIps = [...(nic.accessConfigs ?? []).map((item) => item.natIP ?? ''), ...(nic.ipv6AccessConfigs ?? []).map((item) => item.externalIpv6 ?? '')].filter(Boolean);
      if (!externalIps.length) continue;
      for (const rule of allows) {
        if (!targets(rule, instance, nic.network)) continue;
        const coverage = tcpCoverage(rule.allowed);
        const priority = rule.priority ?? 1000;
        const blockers = denies.filter((deny) => (deny.priority ?? 1000) <= priority && targets(deny, instance, nic.network)).map((deny) => tcpCoverage(deny.denied));
        const blocked = (range: PortRange) => blockers.some((deny) => overlaps(deny, range));
        const candidates: ExposedPort[] = [
          ...KNOWN_PORTS.map((item) => ({ from: item.from, to: item.to, service: item.service, risk: item.risk, resource: null })),
          ...own.map((item) => {
            const match = KNOWN_PORTS.find((entry) => entry.from <= item.port && item.port <= entry.to);
            return { from: item.port, to: item.port, service: match?.service ?? 'declared', risk: match?.risk === 'critical' ? 'critical' : item.risk, resource: item.resourceName } satisfies ExposedPort;
          }),
        ];
        const seen = new Set<string>();
        const ports = candidates.filter((item) => {
          if (!overlaps(coverage, item) || blocked(item)) return false;
          const key = `${item.from}-${item.to}-${item.resource ?? ''}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        const allPorts = coverage.all && !blockers.some((deny) => deny.all);
        if (!ports.length && !allPorts) continue;
        ports.sort((a, b) => a.from - b.from);
        out.push({
          key: `open-port:${project}/${zone}/${instance.name}/${rule.name}`,
          cloud,
          project,
          zone,
          instance: instance.name,
          machine: instance.id ?? '',
          status: instance.status ?? '',
          rule: rule.name,
          reference: rule.reference ?? rule.name,
          network: lastSegment(rule.network ?? nic.network),
          priority,
          sources: (rule.sourceRanges ?? []).filter(isWorldRange),
          externalIps,
          allPorts,
          ports,
          risk: allPorts || ports.some((item) => item.risk === 'critical') ? 'critical' : 'high',
          resourceIds: [...new Set(own.map((item) => item.resourceId))],
        });
      }
    }
  }
  return out;
}

const URL_PORT = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/\s]*@)?(\[[^\]]+\]|[^/\s:?#]+):(\d{1,5})/i;
const HOST_PORT = /^(\[[^\]]+\]|[a-z0-9.-]+):(\d{1,5})$/i;

export function portsInConfig(value: unknown, path = ''): { port: number; field: string }[] {
  if (typeof value === 'string') {
    const match = URL_PORT.exec(value.trim()) ?? HOST_PORT.exec(value.trim());
    const port = match ? Number(match[2]) : NaN;
    return Number.isInteger(port) && port > 0 && port <= 65535 ? [{ port, field: path }] : [];
  }
  if (Array.isArray(value)) return value.flatMap((item, index) => portsInConfig(item, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
      const field = path ? `${path}.${key}` : key;
      if (key === 'port' && typeof item === 'number' && Number.isInteger(item) && item > 0 && item <= 65535) return [{ port: item, field }];
      return portsInConfig(item, field);
    });
  }
  return [];
}

export function declaredRisk(field: string): PortRisk {
  return /monitor|metrics|admin|cluster|route/i.test(field) ? 'critical' : 'high';
}

export function portLabel(port: ExposedPort): string {
  return port.from === port.to ? String(port.from) : `${port.from}-${port.to}`;
}
