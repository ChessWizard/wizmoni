import { prisma } from '@/services/db/client';
import { shareDomainToken, shareToken } from './share';

export interface ShareDomainRoute {
  share: string;
  token: string;
}

const TTL_MS = 30_000;
const RETRY_MS = 5_000;
const KEY = Symbol.for('wizmoni.shareDomains');

interface Store {
  at: number;
  map: Map<string, ShareDomainRoute>;
  loading: Promise<Map<string, ShareDomainRoute>> | null;
}

function store(): Store {
  const holder = globalThis as unknown as Record<symbol, Store | undefined>;
  holder[KEY] ??= { at: 0, map: new Map(), loading: null };
  return holder[KEY];
}

async function load(): Promise<Map<string, ShareDomainRoute>> {
  const rows = await prisma.dashboardShare.findMany({ where: { domain: { not: null }, access: { in: ['network', 'public'] } }, select: { id: true, domain: true, tokenSealed: true } });
  const map = new Map<string, ShareDomainRoute>();
  for (const row of rows) {
    const token = shareToken(row);
    if (row.domain && token) map.set(row.domain, { share: token, token: shareDomainToken(row.id) });
  }
  return map;
}

export async function shareDomains(now = Date.now()): Promise<Map<string, ShareDomainRoute>> {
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

export function forgetShareDomains(): void {
  store().at = 0;
}
