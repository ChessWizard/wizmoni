import { parseRange } from '@/core/net/cidr';
import { cidrText } from '@/core/security/blocks';
import type { BlockNote } from '@/core/proxies/blocking/model';
import type { PlaceLook, PlannedChange } from './model';

export const VERSIONS = [4, 6] as const;
export type IpVersion = (typeof VERSIONS)[number];

export function rangesFor(addresses: readonly string[], version: IpVersion): string[] {
  return [...new Set(addresses.filter((address) => parseRange(address)?.version === version).map(cidrText))];
}

export function sameRanges(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}

/** What a place holds afterwards: what was there, without what has ended, and what is new. */
export function nextRanges(before: readonly string[], wanted: readonly string[], gone: readonly string[]): { after: string[]; added: string[] } {
  const [held, drop] = [new Set(before), new Set(gone)];
  const added = wanted.filter((range) => !held.has(range));
  return { after: [...before.filter((range) => !drop.has(range)), ...added], added };
}

export function cloudLook(where: string, changes: PlannedChange[], notes: BlockNote[] = []): PlaceLook {
  return { where: [where], problem: null, notes, changes, test: null, reload: null };
}
