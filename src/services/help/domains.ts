import { createHash } from 'node:crypto';
import { prisma } from '@/services/db/client';
import type { DomainCheck } from '@/services/status/domains';
import { checkDomain } from '@/services/status/domains';

export interface HelpDomainRoute {
  slug: string;
  token: string;
}

const TTL_MS = 30_000;
const RETRY_MS = 5_000;
const KEY = Symbol.for('wizmoni.helpDomains');

interface Store {
  at: number;
  map: Map<string, HelpDomainRoute>;
  loading: Promise<Map<string, HelpDomainRoute>> | null;
}

function store(): Store {
  const holder = globalThis as unknown as Record<symbol, Store | undefined>;
  holder[KEY] ??= { at: 0, map: new Map(), loading: null };
  return holder[KEY];
}

export function helpDomainToken(centerId: string): string {
  return createHash('sha256').update(`${centerId}:help-domain`).digest('hex').slice(0, 32);
}

async function load(): Promise<Map<string, HelpDomainRoute>> {
  const rows = await prisma.helpCenter.findMany({ where: { domain: { not: null }, enabled: true }, select: { id: true, slug: true, domain: true } });
  const map = new Map<string, HelpDomainRoute>();
  for (const row of rows) if (row.domain) map.set(row.domain, { slug: row.slug, token: helpDomainToken(row.id) });
  return map;
}

export async function helpDomains(now = Date.now()): Promise<Map<string, HelpDomainRoute>> {
  const current = store();
  if (current.at && now - current.at < TTL_MS) return current.map;
  current.loading ??= load()
    .then((map) => {
      current.map = map;
      current.at = Date.now();
      return map;
    })
    .catch(() => {
      current.at = Date.now() - TTL_MS + RETRY_MS;
      return current.map;
    })
    .finally(() => {
      current.loading = null;
    });
  return current.at ? current.map : current.loading;
}

export function forgetHelpDomains(): void {
  store().at = 0;
}

export async function checkHelpDomain(centerId: string, domain: string): Promise<DomainCheck> {
  return checkDomain(domain, helpDomainToken(centerId));
}
