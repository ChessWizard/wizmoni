import { z } from 'zod';
import { isValidDomain, normalizeDomain } from '@/core/status/design';

export const SHARE_ACCESS = ['off', 'organization', 'network', 'public'] as const;
export type ShareAccess = (typeof SHARE_ACCESS)[number];
export const MAX_NETWORKS = 32;

export function isShareAccess(value: unknown): value is ShareAccess {
  return typeof value === 'string' && (SHARE_ACCESS as readonly string[]).includes(value);
}
export const SHARE_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
export const SHARE_DOMAIN_HEADER = 'x-wizmoni-dashboard-domain';
export const SHARE_EXPIRY_DAYS = [0, 1, 7, 30, 90, 365] as const;
export const SHARE_PASSWORD_MIN = 8;
export const SHARE_PASSWORD_MAX = 128;
export const SHARE_UNLOCK_SECONDS = 12 * 3600;

export interface IpAddress {
  family: 4 | 6;
  bytes: number[];
}

export interface Network extends IpAddress {
  prefix: number;
}

function ipv4(text: string): number[] | null {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value > 255 || (part.length > 1 && part.startsWith('0'))) return null;
    bytes.push(value);
  }
  return bytes;
}

function ipv6(text: string): number[] | null {
  let source = text.toLowerCase();
  const zone = source.indexOf('%');
  if (zone >= 0) source = source.slice(0, zone);
  let tail: number[] = [];
  const lastColon = source.lastIndexOf(':');
  if (source.includes('.') && lastColon >= 0) {
    const four = ipv4(source.slice(lastColon + 1));
    if (!four) return null;
    tail = four;
    source = `${source.slice(0, lastColon + 1)}0:0`;
  }
  const halves = source.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(':') : []);
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array.from({ length: halves.length === 2 ? missing : 0 }, () => '0'), ...rest];
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

export function parseIp(text: string | null | undefined): IpAddress | null {
  const value = (text ?? '').trim().replace(/^\[|\]$/g, '');
  if (!value) return null;
  const four = ipv4(value);
  if (four) return { family: 4, bytes: four };
  const six = value.includes(':') ? ipv6(value) : null;
  if (!six) return null;
  const mapped = six.slice(0, 10).every((byte) => byte === 0) && six[10] === 0xff && six[11] === 0xff;
  return mapped ? { family: 4, bytes: six.slice(12) } : { family: 6, bytes: six };
}

export function parseNetwork(text: string): Network | null {
  const value = text.trim();
  const slash = value.indexOf('/');
  const address = parseIp(slash >= 0 ? value.slice(0, slash) : value);
  if (!address) return null;
  const max = address.family === 4 ? 32 : 128;
  if (slash < 0) return { ...address, prefix: max };
  const prefixText = value.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixText)) return null;
  const prefix = Number(prefixText);
  return prefix <= max ? { ...address, prefix } : null;
}

export function inNetwork(address: IpAddress, network: Network): boolean {
  if (address.family !== network.family) return false;
  let bits = network.prefix;
  for (let index = 0; bits > 0; index += 1, bits -= 8) {
    const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
    if ((address.bytes[index] & mask) !== (network.bytes[index] & mask)) return false;
  }
  return true;
}

export function inNetworks(ip: string | null, networks: readonly string[]): boolean {
  const address = parseIp(ip);
  if (!address) return false;
  return networks.some((text) => {
    const network = parseNetwork(text);
    return network ? inNetwork(address, network) : false;
  });
}

export function clientIp(headers: { get(name: string): string | null }): string | null {
  const real = parseIp(headers.get('x-real-ip'));
  if (real) return headers.get('x-real-ip')?.trim() ?? null;
  const forwarded = (headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const last = forwarded[forwarded.length - 1];
  return last && parseIp(last) ? last : null;
}

export const shareInputSchema = z
  .object({
    access: z.enum(SHARE_ACCESS),
    networks: z.array(z.string().trim().max(64)).max(MAX_NETWORKS, 'dashboards.share.error.networks').default([]),
    domain: z
      .string()
      .max(300, 'dashboards.share.error.domain')
      .nullable()
      .default(null)
      .transform((value) => (value ? normalizeDomain(value) : null) || null)
      .refine((value) => value === null || isValidDomain(value), { message: 'dashboards.share.error.domain' }),
    expiresAt: z.number().int().positive().nullable().default(null),
    allowRange: z.boolean().default(true),
    allowExport: z.boolean().default(false),
    password: z
      .string()
      .min(SHARE_PASSWORD_MIN, 'dashboards.share.error.passwordShort')
      .max(SHARE_PASSWORD_MAX, 'dashboards.share.error.passwordLong')
      .nullable()
      .optional(),
  })
  .transform((input) => ({ ...input, networks: [...new Set(input.networks.filter(Boolean))] }))
  .refine((input) => input.networks.every((text) => parseNetwork(text) !== null), { message: 'dashboards.share.error.network', path: ['networks'] })
  .refine((input) => input.access !== 'network' || input.networks.length > 0, { message: 'dashboards.share.error.noNetworks', path: ['networks'] })
  .refine((input) => input.domain === null || input.access === 'network' || input.access === 'public', { message: 'dashboards.share.error.domainAccess', path: ['domain'] });

export type ShareInput = z.infer<typeof shareInputSchema>;

export type ShareDenial = 'off' | 'expired' | 'signIn' | 'network' | 'password';

function accessDenial(share: { access: string; networks: readonly string[] }, viewer: { signedIn: boolean; ip: string | null }): ShareDenial | null {
  if (share.access === 'public' || viewer.signedIn) return null;
  if (share.access === 'organization') return 'signIn';
  return inNetworks(viewer.ip, share.networks) ? null : 'network';
}

export function shareDecision(
  share: { access: string; expiresAt: Date | null; networks: readonly string[]; locked?: boolean },
  viewer: { signedIn: boolean; ip: string | null; unlocked?: boolean },
  now = Date.now(),
): ShareDenial | null {
  if (share.access === 'off' || !(SHARE_ACCESS as readonly string[]).includes(share.access)) return 'off';
  if (share.expiresAt && share.expiresAt.getTime() <= now) return 'expired';
  const denied = accessDenial(share, viewer);
  if (denied) return denied;
  return share.locked && !viewer.unlocked ? 'password' : null;
}

export function networksOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
