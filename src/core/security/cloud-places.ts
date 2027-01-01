import { readArn } from '../aws/places';
import { readAzureId } from '../azure/places';
import { overlaps, parseRange } from '../net/cidr';
import type { CloudId } from '../providers/registry';
import type { PlaceKind } from './blocks';

export type CloudPlaceKind = Exclude<PlaceKind, 'proxy' | 'list'>;

export const CLOUD_PLACES: Record<CloudPlaceKind, { cloud: CloudId; field: 'network' | 'policy' }> = {
  gcp_firewall: { cloud: 'gcp', field: 'network' },
  cloud_armor: { cloud: 'gcp', field: 'policy' },
  aws_waf: { cloud: 'aws', field: 'policy' },
  aws_acl: { cloud: 'aws', field: 'network' },
  azure_waf: { cloud: 'azure', field: 'policy' },
  azure_nsg: { cloud: 'azure', field: 'network' },
};

export function isCloudPlace(kind: PlaceKind): kind is CloudPlaceKind {
  return kind in CLOUD_PLACES;
}

const WEB_ACL = /^(regional|global)\/webacl\/([\w-]{1,128})\/([0-9a-f-]{1,64})$/;

export interface WebAcl {
  arn: string;
  region: string;
  scope: 'REGIONAL' | 'CLOUDFRONT';
  name: string;
  id: string;
}

export function readWebAcl(arn: string): WebAcl | null {
  const parts = readArn(arn);
  const found = parts?.service === 'wafv2' ? WEB_ACL.exec(parts.resource) : null;
  return parts && found ? { arn, region: parts.region, scope: found[1] === 'global' ? 'CLOUDFRONT' : 'REGIONAL', name: found[2], id: found[3] } : null;
}

export const NETWORK_ACL = /^acl-[0-9a-f]{8,17}$/;

const NSG_TYPE = 'microsoft.network/networksecuritygroups';
const GATEWAY_WAF_TYPE = 'microsoft.network/applicationgatewaywebapplicationfirewallpolicies';
const FRONT_DOOR_WAF_TYPE = 'microsoft.network/frontdoorwebapplicationfirewallpolicies';

const typeOf = (id: string): string => readAzureId(id)?.type.toLowerCase() ?? '';

export function isNsgId(id: string): boolean {
  return typeOf(id) === NSG_TYPE;
}

export function isWafPolicyId(id: string): boolean {
  return [GATEWAY_WAF_TYPE, FRONT_DOOR_WAF_TYPE].includes(typeOf(id));
}

/** A policy of Azure Front Door has another shape and another API than one of an Application Gateway. */
export function isFrontDoorPolicy(id: string): boolean {
  return typeOf(id) === FRONT_DOOR_WAF_TYPE;
}

/** What a place in a cloud is called on the screen: where it is, and the short name of the thing itself. */
export function cloudPlaceName(kind: CloudPlaceKind, account: string, value: string): string {
  if (kind === 'aws_waf') {
    const acl = readWebAcl(value);
    return acl ? `${acl.scope === 'CLOUDFRONT' ? 'CloudFront' : acl.region} · ${acl.name}` : `${account} · ${value}`;
  }
  const azure = CLOUD_PLACES[kind].cloud === 'azure' ? readAzureId(value) : null;
  return azure ? `${azure.group} · ${azure.name}` : `${account} · ${value}`;
}

export interface Seats {
  own: number[];
  moved: Map<number, number>;
}

/**
 * Numbers for new rules of the block list: in front of everybody else's, or right behind the ones it already has.
 * Rules that stand in the way move back as little as possible and keep their order; null when that leads past the last number.
 */
export function seatsInFront(others: readonly number[], kept: readonly number[], count: number, lowest: number, highest = Number.MAX_SAFE_INTEGER): Seats | null {
  const start = kept.length ? Math.max(...kept) + 1 : lowest;
  const moved = new Map<number, number>();
  let next = start + count;
  for (const at of others.filter((item) => item >= start).sort((a, b) => a - b)) {
    const to = Math.max(at, next);
    if (to !== at) moved.set(at, to);
    next = to + 1;
  }
  if (count && Math.max(start + count - 1, ...moved.values()) > highest) return null;
  return { own: Array.from({ length: count }, (_, index) => start + index), moved };
}

/** Free numbers in front of the first rule that would let somebody in; null when there are too few. */
export function freeInFront(taken: readonly number[], first: number, count: number, lowest: number): number[] | null {
  const held = new Set(taken);
  const free: number[] = [];
  for (let at = lowest; at < first && free.length < count; at += 1) if (!held.has(at)) free.push(at);
  return free.length < count ? null : free;
}

const PUBLIC_TAG = /^(?:\*|any|internet)$/i;

/** Whether a rule for this source could let one of the addresses in: `*`, `Internet`, or a range that holds it. */
export function letsIn(source: string, addresses: readonly string[]): boolean {
  if (PUBLIC_TAG.test(source)) return true;
  const range = parseRange(source);
  return range !== null && addresses.some((address) => {
    const other = parseRange(address);
    return other !== null && overlaps(range, other);
  });
}

export function inPortions<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}
