import type { CheckOutcome, ScanDepth } from '@/core/security/checks';
import { SCAN_AGENT } from '@/core/security/sites';
import type { Reachable } from '@/services/hosts/access';
import { isPublicHost } from '@/services/net/address';
import { isTunnelledUrl } from '@/services/net/dial';

export interface GatherContext {
  target: Reachable;
  now: number;
  depth: ScanDepth;
  marker: string;
  chosen: ReadonlySet<string>;
}

export interface Gatherer {
  keys: readonly string[];
  run: (context: GatherContext) => Promise<CheckOutcome[]>;
}

export function scanAgent(context: Pick<GatherContext, 'marker'>): string {
  return `${SCAN_AGENT}/${context.marker}`;
}

export async function outsideOf(url: string): Promise<boolean | null> {
  if (isTunnelledUrl(url)) return false;
  return isPublicHost(url);
}
