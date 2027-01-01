import type { Severity } from '../rules/types';
import type { CheckOutcome } from './checks';
import { failed, passed, skipped, worstOf } from './checks';
import data from './data/vulnerabilities.json';
import { listed } from './stores';
import type { VersionProduct } from './versions';
import { compareVersions, versionParts } from './versions';

export const RATINGS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type Rating = (typeof RATINGS)[number];

export const VULNERABILITIES_AS_OF = data.asOf;
export const VULNERABILITY_SOURCES: readonly string[] = data.sources;

type Range = readonly [from: string, to: string, inclusive: number];
type Row = readonly [id: string, rating: Rating, text: string, ranges: readonly Range[], exploited: number];

export interface KnownVulnerability {
  id: string;
  rating: Rating;
  text: string;
  fixed: string | null;
  exploited: boolean;
  url: string;
}

const PRODUCTS = data.products as unknown as Partial<Record<VersionProduct, readonly Row[]>>;

export function vulnerabilityUrl(id: string): string {
  if (/^CVE-\d{4}-\d+$/.test(id)) return `https://nvd.nist.gov/vuln/detail/${id}`;
  if (/^GHSA-/.test(id)) return `https://github.com/advisories/${id}`;
  return `https://osv.dev/vulnerability/${encodeURIComponent(id)}`;
}

function inside(version: string, [from, to, inclusive]: Range): boolean {
  const upper = compareVersions(version, to);
  return compareVersions(version, from) >= 0 && (inclusive ? upper <= 0 : upper < 0);
}

export function knownVulnerabilities(product: VersionProduct, version: string): KnownVulnerability[] {
  return (PRODUCTS[product] ?? []).flatMap(([id, rating, text, ranges, exploited]) => {
    const range = ranges.find((item) => inside(version, item));
    return range ? [{ id, rating, text, fixed: range[2] ? null : range[1], exploited: exploited === 1, url: vulnerabilityUrl(id) }] : [];
  });
}

export function fixedVersion(product: VersionProduct, version: string): string | null {
  let candidate = version;
  for (let step = 0; step < 12; step += 1) {
    const found = knownVulnerabilities(product, candidate);
    if (!found.length) return candidate === version ? null : candidate;
    const next = found.reduce<string | null>((highest, item) => (item.fixed && (!highest || compareVersions(item.fixed, highest) > 0) ? item.fixed : highest), null);
    if (!next || compareVersions(next, candidate) <= 0) return null;
    candidate = next;
  }
  return null;
}

export function ratingSeverity(rating: Rating, exploited = false): Severity {
  if (rating === 'CRITICAL' || exploited) return 'CRIT';
  return rating === 'HIGH' ? 'WARN' : 'INFO';
}

export function byRating<T extends { rating: Rating; exploited?: boolean }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => Number(b.exploited ?? false) - Number(a.exploited ?? false) || RATINGS.indexOf(a.rating) - RATINGS.indexOf(b.rating));
}

const EXACT_PARTS: Partial<Record<VersionProduct, number>> = { postgres: 2 };

export function vulnerableOutcome(product: VersionProduct | null, version: string | null): CheckOutcome {
  const key = 'security.version.vulnerable';
  if (!product) return skipped(key, 'unknownProduct');
  if (!version || versionParts(version).length < (EXACT_PARTS[product] ?? 3)) return skipped(key, 'noVersion');
  const found = byRating(knownVulnerabilities(product, version));
  if (!found.length) return passed(key, { product, version, asOf: VULNERABILITIES_AS_OF });
  const count = (rating: Rating) => found.filter((item) => item.rating === rating).length;
  const fixed = fixedVersion(product, version);
  return failed(
    key,
    worstOf(found.map((item) => ratingSeverity(item.rating, item.exploited))) ?? 'INFO',
    { product: `msg:scan.product.${product}`, version, count: found.length, critical: count('CRITICAL'), high: count('HIGH'), exploited: found.filter((item) => item.exploited).length, items: listed(found.map((item) => item.id)), fixed: fixed ?? 'msg:scan.version.newest' },
    { product, version, fixed, asOf: VULNERABILITIES_AS_OF, vulnerabilities: found.slice(0, 40).map((item) => ({ id: item.id, rating: item.rating, fixed: item.fixed, exploited: item.exploited, text: item.text })) },
  );
}
