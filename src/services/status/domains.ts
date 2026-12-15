import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { prisma } from '@/services/db/client';

export const DOMAIN_TOKEN_PATH = '/.well-known/wizmoni-status';

export interface DomainRoute {
  slug: string;
  token: string;
}

export type ProbeResult = 'ok' | 'other' | 'error';

export interface DomainCheck {
  domain: string;
  addresses: string[];
  https: ProbeResult;
  http: ProbeResult | 'skipped';
  detail: string | null;
}

const TTL_MS = 30_000;
const RETRY_MS = 5_000;
const PROBE_MS = 6_000;
const KEY = Symbol.for('wizmoni.statusDomains');

interface Store {
  at: number;
  map: Map<string, DomainRoute>;
  loading: Promise<Map<string, DomainRoute>> | null;
}

function store(): Store {
  const holder = globalThis as unknown as Record<symbol, Store | undefined>;
  holder[KEY] ??= { at: 0, map: new Map(), loading: null };
  return holder[KEY];
}

export function domainToken(pageId: string): string {
  return createHash('sha256').update(`${pageId}:domain`).digest('hex').slice(0, 32);
}

async function load(): Promise<Map<string, DomainRoute>> {
  const rows = await prisma.statusPage.findMany({ where: { domain: { not: null } }, select: { id: true, slug: true, domain: true } });
  const map = new Map<string, DomainRoute>();
  for (const row of rows) if (row.domain) map.set(row.domain, { slug: row.slug, token: domainToken(row.id) });
  return map;
}

export async function statusDomains(now = Date.now()): Promise<Map<string, DomainRoute>> {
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

export function forgetStatusDomains(): void {
  store().at = 0;
}

async function probe(url: string, token: string): Promise<{ result: ProbeResult; detail: string | null }> {
  try {
    const response = await fetch(url, { redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(PROBE_MS), headers: { accept: 'text/plain' } });
    const body = (await response.text()).slice(0, 200).trim();
    if (response.ok && body === token) return { result: 'ok', detail: null };
    return { result: 'other', detail: `HTTP ${response.status}` };
  } catch (error) {
    const cause = error instanceof Error ? ((error.cause as { code?: string } | undefined)?.code ?? error.name) : 'error';
    return { result: 'error', detail: cause };
  }
}

export async function checkStatusDomain(pageId: string, domain: string): Promise<DomainCheck> {
  return checkDomain(domain, domainToken(pageId));
}

export async function checkDomain(domain: string, token: string): Promise<DomainCheck> {
  const addresses = await lookup(domain, { all: true })
    .then((rows) => rows.map((row) => row.address))
    .catch(() => [] as string[]);
  if (!addresses.length) return { domain, addresses, https: 'error', http: 'skipped', detail: 'dns' };
  const secure = await probe(`https://${domain}${DOMAIN_TOKEN_PATH}`, token);
  if (secure.result === 'ok') return { domain, addresses, https: 'ok', http: 'skipped', detail: null };
  const plain = await probe(`http://${domain}${DOMAIN_TOKEN_PATH}`, token);
  return { domain, addresses, https: secure.result, http: plain.result, detail: secure.detail };
}
