import { z } from 'zod';
import { parseRange, rangeText, readRanges } from '../net/cidr';

export const PLACE_KINDS = ['proxy', 'list', 'gcp_firewall', 'cloud_armor', 'aws_waf', 'aws_acl', 'azure_waf', 'azure_nsg'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const BLOCK_METHODS = [...PLACE_KINDS, 'manual'] as const;
export type BlockMethod = (typeof BLOCK_METHODS)[number];

export const BLOCK_STATUSES = ['WAITING', 'ACTIVE', 'ENDING', 'FAILED', 'REMOVED', 'EXPIRED'] as const;
export type BlockStatus = (typeof BLOCK_STATUSES)[number];

export const WANTED_STATUSES = ['WAITING', 'ACTIVE'] as const satisfies readonly BlockStatus[];
export const OPEN_STATUSES = [...WANTED_STATUSES, 'ENDING'] as const satisfies readonly BlockStatus[];

export function isWanted(status: BlockStatus): boolean {
  return (WANTED_STATUSES as readonly BlockStatus[]).includes(status);
}

export function isOpen(status: BlockStatus): boolean {
  return (OPEN_STATUSES as readonly BlockStatus[]).includes(status);
}

export const BLOCK_ORIGINS = ['user', 'flow', 'assistant'] as const;
export type BlockOrigin = (typeof BLOCK_ORIGINS)[number];

export const BLOCK_NOTE = 'Addresses blocked by wizmoni';
export const FIREWALL_ADDRESSES_MAX = 256;
export const ARMOR_ADDRESSES_MAX = 10;
export const ARMOR_FIRST_PRIORITY = 100;
export const ARMOR_LAST_PRIORITY = 999;
export const WAF_ADDRESSES_MAX = 10_000;
export const ACL_ADDRESSES_MAX = 40;
export const NSG_ADDRESSES_MAX = 6_000;
export const AZURE_RULE_ADDRESSES_MAX = 500;
export const AZURE_WAF_RULES_MAX = 10;
export const BLOCK_HOURS_MAX = 24 * 365;
export const BLOCK_ADDRESSES_MAX = 25;

export const gcpName = z
  .string()
  .trim()
  .regex(/^[a-z]([-a-z0-9]{0,61}[a-z0-9])?$/, 'security.block.error.gcpName');

export const gcpAccount = z
  .string()
  .trim()
  .regex(/^[a-z][-a-z0-9:.]{4,62}[a-z0-9]$/, 'security.block.error.account');

export const blockingSchema = z.object({
  hours: z.number().int().min(0).max(BLOCK_HOURS_MAX).default(24),
  perHour: z.number().int().min(1).max(200).default(20),
});
export type BlockingSettings = z.output<typeof blockingSchema>;

export const blockTargetSchema = z.object({
  credentialId: z.string().nullable().default(null),
  account: z.string().default(''),
  network: z.string().default(''),
  policy: z.string().default(''),
  priority: z.number().int().nullable().default(null),
});
export type BlockTarget = z.output<typeof blockTargetSchema>;

export function readTarget(value: unknown): BlockTarget {
  const parsed = blockTargetSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : blockTargetSchema.parse({});
}

export function cidrText(address: string): string {
  const range = parseRange(address);
  if (!range) return address;
  const text = rangeText(range);
  return text.includes('/') ? text : `${text}/${range.version === 4 ? 32 : 128}`;
}

export function firewallName(network: string, version: 4 | 6): string {
  return `wizmoni-blocked-ipv${version}-${network}`.slice(0, 63).replace(/-+$/, '');
}

export const SNIPPETS = ['nginx', 'traefik', 'caddy', 'haproxy', 'apache', 'envoy', 'ufw', 'iptables'] as const;
export type SnippetKind = (typeof SNIPPETS)[number];

export interface Snippet {
  kind: SnippetKind;
  file: string;
  body: string;
}

function ranges(addresses: readonly string[]): { all: string[]; four: string[]; six: string[] } {
  const parsed = readRanges(addresses);
  const text = (version: 4 | 6) => parsed.filter((range) => range.version === version).map((range) => rangeText(range));
  return { all: [...text(4), ...text(6)], four: text(4), six: text(6) };
}

export function blockSnippets(addresses: readonly string[]): Snippet[] {
  const { all, four, six } = ranges(addresses);
  if (!all.length) return [];
  const lines = (items: readonly string[], make: (address: string) => string) => items.map(make).join('\n');
  return [
    { kind: 'nginx', file: 'conf.d/blocked.conf', body: `${lines(all, (address) => `deny ${address};`)}\n` },
    {
      kind: 'traefik',
      file: 'dynamic/blocked.yml',
      body: `http:\n  routers:\n${['blocked', 'blocked-tls'].map((name) => `    ${name}:\n      rule: "${all.map((address) => `ClientIP(\`${address}\`)`).join(' || ')}"\n      priority: 100000\n      service: noop@internal\n      middlewares: [blocked]\n${name === 'blocked' ? '' : '      tls: {}\n'}`).join('')}  middlewares:\n    blocked:\n      ipAllowList:\n        sourceRange: ["127.0.0.1/32"]\n`,
    },
    { kind: 'caddy', file: 'Caddyfile', body: `@blocked remote_ip ${all.join(' ')}\nabort @blocked\n` },
    { kind: 'haproxy', file: 'haproxy.cfg', body: `acl blocked src ${all.join(' ')}\nhttp-request deny if blocked\n` },
    { kind: 'apache', file: 'conf-enabled/blocked.conf', body: `<If "${all.map((address) => `-R '${address}'`).join(' || ')}">\n    Require all denied\n</If>\n` },
    {
      kind: 'envoy',
      file: 'envoy.yaml',
      body: `- name: envoy.filters.http.rbac\n  typed_config:\n    "@type": type.googleapis.com/envoy.extensions.filters.http.rbac.v3.RBAC\n    rules:\n      action: DENY\n      policies:\n        blocked:\n          permissions: [{ any: true }]\n          principals:\n${lines(all, (address) => {
        const [prefix, bits] = cidrText(address).split('/');
        return `            - remote_ip: { address_prefix: "${prefix}", prefix_len: ${bits} }`;
      })}\n`,
    },
    { kind: 'ufw', file: '', body: `${lines(all, (address) => `sudo ufw prepend deny from ${address}`)}\n` },
    { kind: 'iptables', file: '', body: `${[...four.map((address) => `sudo iptables -I INPUT -s ${address} -j DROP\nsudo iptables -I DOCKER-USER -s ${address} -j DROP`), ...six.map((address) => `sudo ip6tables -I INPUT -s ${address} -j DROP\nsudo ip6tables -I DOCKER-USER -s ${address} -j DROP`)].join('\n')}\n` },
  ];
}
