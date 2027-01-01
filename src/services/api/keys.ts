import { createHmac, randomBytes } from 'node:crypto';
import type { ApiKey } from '@prisma/client';
import type { ApiKeyData, KeyKind } from '@/core/api/keys';
import { KEY_PREFIX, keyState } from '@/core/api/keys';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';

export const KEY_CACHE_MS = 5_000;
export const MAX_ACTIVE_KEYS = 200;
const TOUCH_EVERY_MS = 60_000;
const MAX_CACHED = 2_000;

/** A small memory for rows read on every request. Short enough that a revoked key stops working within seconds on every server. */
export class ShortCache<T> {
  private readonly rows = new Map<string, { value: T; until: number }>();

  constructor(private readonly ms = KEY_CACHE_MS) {}

  async get(key: string, load: () => Promise<T>, now = Date.now()): Promise<T> {
    const hit = this.rows.get(key);
    if (hit && hit.until > now) return hit.value;
    const value = await load();
    if (this.rows.size >= MAX_CACHED) this.rows.clear();
    this.rows.set(key, { value, until: now + this.ms });
    return value;
  }

  drop(key?: string): void {
    if (key === undefined) this.rows.clear();
    else this.rows.delete(key);
  }
}

export function apiDigest(value: string): string {
  return createHmac('sha256', serverSecret()).update(`api:${value}`).digest('base64url');
}

export function randomToken(prefix: string): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`;
}

const keys = new ShortCache<ApiKey | null>();
const touched = new Map<string, number>();

export function forgetApiKeys(): void {
  keys.drop();
}

/** A key. With `trialMs` it is one the console makes for its own simulator: it ends by itself soon after. */
export async function createApiKey(input: ApiKeyData, userId: string | null, { now = Date.now(), trialMs }: { now?: number; trialMs?: number } = {}): Promise<{ key: string; row: ApiKey }> {
  const key = randomToken(KEY_PREFIX[input.kind]);
  const row = await prisma.apiKey.create({
    data: {
      kind: input.kind,
      name: input.name,
      keyHash: apiDigest(key),
      prefix: key.slice(0, KEY_PREFIX[input.kind].length + 4),
      last4: key.slice(-4),
      value: input.kind === 'publishable' ? key : null,
      scopes: input.scopes,
      allBots: input.allBots,
      botIds: input.botIds,
      origins: input.origins,
      networks: input.networks,
      createdById: userId,
      expiresAt: trialMs ? new Date(now + trialMs) : input.expiresInDays ? new Date(now + input.expiresInDays * 86_400_000) : null,
      trial: Boolean(trialMs),
    },
  });
  return { key, row };
}

export async function updateApiKey(id: string, input: Pick<ApiKeyData, 'name' | 'scopes' | 'allBots' | 'botIds' | 'origins' | 'networks'>): Promise<ApiKey | null> {
  const { count } = await prisma.apiKey.updateMany({ where: { id, revokedAt: null }, data: { name: input.name, scopes: input.scopes, allBots: input.allBots, botIds: input.botIds, origins: input.origins, networks: input.networks } });
  keys.drop();
  return count ? prisma.apiKey.findUnique({ where: { id } }) : null;
}

export async function revokeApiKey(id: string, now = new Date()): Promise<ApiKey | null> {
  const { count } = await prisma.apiKey.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } });
  keys.drop();
  if (!count) return null;
  await prisma.apiSession.updateMany({ where: { revokedAt: null, OR: [{ keyId: id }, { openedById: id }] }, data: { revokedAt: now } });
  return prisma.apiKey.findUnique({ where: { id } });
}

export async function activeApiKeys(now = new Date()): Promise<number> {
  return prisma.apiKey.count({ where: { revokedAt: null, trial: false, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } });
}

export async function apiKeyById(id: string): Promise<ApiKey | null> {
  return prisma.apiKey.findUnique({ where: { id } });
}

export async function findApiKey(kind: KeyKind, value: string): Promise<ApiKey | null> {
  const hash = apiDigest(value);
  const row = await keys.get(hash, () => prisma.apiKey.findUnique({ where: { keyHash: hash } }));
  return row?.kind === kind ? row : null;
}

export async function touchApiKey(id: string, now = Date.now()): Promise<void> {
  if (now - (touched.get(id) ?? 0) < TOUCH_EVERY_MS) return;
  if (touched.size > MAX_CACHED) touched.clear();
  touched.set(id, now);
  await prisma.apiKey.updateMany({ where: { id }, data: { lastUsedAt: new Date(now) } }).catch(() => undefined);
}

export interface ApiKeyRow {
  id: string;
  kind: KeyKind;
  name: string;
  prefix: string;
  last4: string;
  value: string | null;
  scopes: string[];
  allBots: boolean;
  botIds: string[];
  origins: string[];
  networks: string[];
  state: 'active' | 'expired' | 'revoked';
  trial: boolean;
  createdBy: string | null;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  lastUsedAt: number | null;
}

export async function apiKeyRows(now = Date.now()): Promise<ApiKeyRow[]> {
  const rows = await prisma.apiKey.findMany({ orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: MAX_ACTIVE_KEYS + 50 });
  const people = [...new Set(rows.flatMap((row) => (row.createdById ? [row.createdById] : [])))];
  const users = people.length ? await prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } }) : [];
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind === 'publishable' ? 'publishable' : 'secret',
    name: row.name,
    prefix: row.prefix,
    last4: row.last4,
    value: row.value,
    scopes: row.scopes,
    allBots: row.allBots,
    botIds: row.botIds,
    origins: row.origins,
    networks: row.networks,
    state: keyState(row, now),
    trial: row.trial,
    createdBy: users.find((user) => user.id === row.createdById)?.name ?? null,
    createdAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,
  }));
}

export async function publishableKeysFor(botId: string, now = Date.now()): Promise<{ id: string; name: string; value: string; origins: string[] }[]> {
  const rows = await prisma.apiKey.findMany({ where: { kind: 'publishable', trial: false, revokedAt: null, OR: [{ allBots: true }, { botIds: { has: botId } }] }, orderBy: { createdAt: 'desc' }, take: 50 });
  return rows.flatMap((row) => (row.value && keyState(row, now) === 'active' ? [{ id: row.id, name: row.name, value: row.value, origins: row.origins }] : []));
}

/** Keys the simulator made end by themselves; a day later nothing is left of them. */
export async function pruneTrialKeys(now = Date.now()): Promise<number> {
  const { count } = await prisma.apiKey.deleteMany({ where: { trial: true, expiresAt: { lt: new Date(now - 86_400_000) } } });
  return count;
}
