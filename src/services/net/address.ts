import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const PRIVATE_V4: [number, number][] = [
  [0x0a000000, 8],
  [0xac100000, 12],
  [0xc0a80000, 16],
  [0x7f000000, 8],
  [0xa9fe0000, 16],
  [0x64400000, 10],
];

function v4ToInt(address: string): number {
  return address.split('.').reduce((total, part) => (total << 8) + Number(part), 0) >>> 0;
}

export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const value = v4ToInt(address);
    return PRIVATE_V4.some(([base, bits]) => (value >>> (32 - bits)) === (base >>> (32 - bits)));
  }
  const lower = address.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

const cache = new Map<string, { at: number; value: boolean | null }>();

/**
 * Whether a URL's host resolves to a public address. A monitoring port reachable on a
 * public address is reachable by anyone who can route to it — which is the point of
 * asking. Cached for ten minutes; null when the name does not resolve.
 */
export async function isPublicHost(url: string): Promise<boolean | null> {
  let host: string;
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
  const cached = cache.get(host);
  if (cached && Date.now() - cached.at < 600_000) return cached.value;
  let value: boolean | null;
  try {
    const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    value = addresses.some((entry) => !isPrivateAddress(entry.address));
  } catch {
    value = null;
  }
  cache.set(host, { at: Date.now(), value });
  return value;
}
