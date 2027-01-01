import { Prisma } from '@prisma/client';
import type { ApiKey, ApiSession, BotChannel } from '@prisma/client';
import { SESSION_PREFIX } from '@/core/api/keys';
import type { Attributes } from '@/core/webchat/model';
import { prisma } from '@/services/db/client';
import { ShortCache, apiDigest, randomToken } from './keys';

export const VISITOR_TTL_MS = 30 * 86_400_000;
const TOUCH_EVERY_MS = 60_000;
const RENEW_GRACE_MS = 60_000;

export type OpenSession = ApiSession & { key: ApiKey; openedBy: ApiKey | null; channel: BotChannel };

export interface SessionOpen {
  botId: string;
  channelId: string;
  keyId: string;
  openedById: string | null;
  contactKey: string;
  name: string;
  email: string;
  attributes: Attributes | null;
  origin: string;
  ttlMs: number;
}

const sessions = new ShortCache<OpenSession | null>();
const touched = new Map<string, number>();

export function forgetApiSessions(): void {
  sessions.drop();
}

export async function openSession(input: SessionOpen, now = Date.now()): Promise<{ token: string; row: ApiSession }> {
  const { ttlMs, attributes, ...rest } = input;
  const token = randomToken(SESSION_PREFIX);
  const row = await prisma.apiSession.create({ data: { ...rest, attributes: attributes ?? Prisma.JsonNull, tokenHash: apiDigest(token), createdAt: new Date(now), expiresAt: new Date(now + ttlMs) } });
  return { token, row };
}

export async function findSession(token: string): Promise<OpenSession | null> {
  const hash = apiDigest(token);
  return sessions.get(hash, () => prisma.apiSession.findUnique({ where: { tokenHash: hash }, include: { key: true, openedBy: true, channel: true } }));
}

export async function touchSession(id: string, now = Date.now()): Promise<void> {
  if (now - (touched.get(id) ?? 0) < TOUCH_EVERY_MS) return;
  if (touched.size > 5_000) touched.clear();
  touched.set(id, now);
  await prisma.apiSession.updateMany({ where: { id }, data: { lastUsedAt: new Date(now) } }).catch(() => undefined);
}

/** A new token for the same person. The old one keeps working for a minute, for requests already on their way and other tabs. */
export async function renewSession(row: ApiSession, ttlMs = VISITOR_TTL_MS, now = Date.now()): Promise<{ token: string; row: ApiSession }> {
  const next = await openSession(
    { botId: row.botId, channelId: row.channelId, keyId: row.keyId, openedById: row.openedById, contactKey: row.contactKey, name: row.name, email: row.email, attributes: (row.attributes as Attributes | null) ?? null, origin: row.origin, ttlMs },
    now,
  );
  await prisma.apiSession.updateMany({ where: { id: row.id, expiresAt: { gt: new Date(now + RENEW_GRACE_MS) } }, data: { expiresAt: new Date(now + RENEW_GRACE_MS) } });
  sessions.drop(row.tokenHash);
  return next;
}

export async function revokeSessions(where: { botId: string; id?: string; contactKey?: string }, now = new Date()): Promise<number> {
  const { count } = await prisma.apiSession.updateMany({ where: { ...where, revokedAt: null, expiresAt: { gt: now } }, data: { revokedAt: now } });
  sessions.drop();
  return count;
}

export async function pruneSessions(now = Date.now()): Promise<number> {
  const { count } = await prisma.apiSession.deleteMany({ where: { expiresAt: { lt: new Date(now - 86_400_000) } } });
  return count;
}
