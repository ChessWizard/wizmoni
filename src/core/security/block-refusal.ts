import type { AddressRange } from '../net/cidr';
import { overlaps, parseRange, publicRange, rangeText, readRanges } from '../net/cidr';
import fronts from './data/fronts.json';

export const BLOCK_REFUSALS = ['invalid', 'wide', 'private', 'own', 'front', 'allowed', 'already'] as const;
export type BlockRefusal = (typeof BLOCK_REFUSALS)[number];

export const WIDEST = { 4: 20, 6: 40 } as const;

const FRONTS = (fronts.networks as [string, string[]][]).map(([name, ranges]) => ({ name, ranges: readRanges(ranges) }));

/** The network in front of sites that an address belongs to: whoever comes through it would be locked out with it. */
export function frontOf(range: AddressRange): string | null {
  return FRONTS.find((front) => front.ranges.some((item) => overlaps(item, range)))?.name ?? null;
}

/** An address or range the way blocks keep it, whatever way it was written. */
export function plainAddress(address: string): string {
  const range = parseRange(address);
  return range ? rangeText(range) : address.trim();
}

export interface BlockAnswer {
  range: AddressRange | null;
  refusal: BlockRefusal | null;
  front?: string;
}

/** Why an address must not be blocked, if there is a reason: it is not one, takes in too many, belongs to the project or the person asking, or stands for everyone behind a network in front of the site. */
export function blockRefusal(address: string, known: { allow: readonly string[]; active?: readonly string[]; own?: string | null }): BlockAnswer {
  const range = parseRange(address);
  if (!range) return { range: null, refusal: 'invalid' };
  if (range.bits < WIDEST[range.version]) return { range, refusal: 'wide' };
  if (!publicRange(range)) return { range, refusal: 'private' };
  const own = parseRange(known.own ?? '');
  if (own && overlaps(own, range)) return { range, refusal: 'own' };
  const front = frontOf(range);
  if (front) return { range, refusal: 'front', front };
  if (readRanges(known.allow).some((item) => overlaps(item, range))) return { range, refusal: 'allowed' };
  return { range, refusal: known.active?.includes(rangeText(range)) ? 'already' : null };
}
