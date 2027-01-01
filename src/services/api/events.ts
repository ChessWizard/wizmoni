import type { ApiEvent } from '@prisma/client';
import type { EventType } from '@/core/api/contract';
import { prisma } from '@/services/db/client';
import { ShortCache } from './keys';

export const EVENT_DAYS = 7;
export const EVENT_LAG_MS = 1_000;
const FOLLOWED_MS = 30_000;

const followed = new ShortCache<boolean>(FOLLOWED_MS);

export function forgetFollowers(): void {
  followed.drop();
}

/** Events are written only while some secret key may read them, so an installation that does not use them pays nothing. */
async function someoneFollows(now: number): Promise<boolean> {
  return followed.get('any', async () => Boolean(await prisma.apiKey.findFirst({ where: { kind: 'secret', revokedAt: null, scopes: { has: 'events:read' }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date(now) } }] }, select: { id: true } })), now);
}

export interface NewEvent {
  type: EventType;
  botId: string;
  channel?: string;
  subjectId: string;
  partId?: string | null;
}

export async function recordEvents(events: readonly NewEvent[], now = Date.now()): Promise<void> {
  try {
    if (!events.length || !(await someoneFollows(now))) return;
    await prisma.apiEvent.createMany({ data: events.map((event) => ({ type: event.type, botId: event.botId, channel: event.channel ?? '', subjectId: event.subjectId, partId: event.partId ?? null })) });
  } catch {
  }
}

export async function recordEvent(event: NewEvent, now = Date.now()): Promise<void> {
  await recordEvents([event], now);
}

export interface EventRead {
  after: bigint;
  bots: readonly string[] | null;
  types: readonly EventType[] | null;
  limit: number;
}

/** Events in the order they were written. The last second is held back, so one that is still being saved is never skipped. */
export async function readEvents(input: EventRead, now = Date.now()): Promise<ApiEvent[]> {
  return prisma.apiEvent.findMany({
    where: { id: { gt: input.after }, createdAt: { lte: new Date(now - EVENT_LAG_MS) }, ...(input.bots ? { botId: { in: [...input.bots] } } : {}), ...(input.types?.length ? { type: { in: [...input.types] } } : {}) },
    orderBy: { id: 'asc' },
    take: input.limit,
  });
}

export async function lastEventId(): Promise<bigint> {
  const row = await prisma.apiEvent.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
  return row?.id ?? BigInt(0);
}

export async function pruneEvents(now = Date.now()): Promise<number> {
  const { count } = await prisma.apiEvent.deleteMany({ where: { createdAt: { lt: new Date(now - EVENT_DAYS * 86_400_000) } } });
  return count;
}
