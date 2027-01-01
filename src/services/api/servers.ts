import { prisma } from '@/services/db/client';
import { pruneEvents } from './events';
import { apiDigest, pruneTrialKeys } from './keys';
import { pruneRates } from './rates';
import { pruneRequests } from './requests';
import { pruneSessions } from './sessions';

export const SERVER_BEAT_MS = 30_000;
const SEEN_MS = 100_000;

/** Tells whether two processes hold the same AUTH_SECRET without telling what it is. */
function fingerprint(): string {
  return apiDigest('server').slice(0, 16);
}

export async function beat(server: { id: string; version: string; startedAt: Date }, now = new Date()): Promise<void> {
  await prisma.apiServer.upsert({ where: { id: server.id }, create: { ...server, fingerprint: fingerprint(), seenAt: now }, update: { seenAt: now } });
}

export async function leave(id: string): Promise<void> {
  await prisma.apiServer.deleteMany({ where: { id } });
}

export interface ApiServers {
  count: number;
  versions: string[];
  since: number | null;
  strangers: number;
}

/** The API servers that reported in lately. A stranger holds another AUTH_SECRET than this process, so it knows none of the keys made here. */
export async function liveApiServers(now = Date.now()): Promise<ApiServers> {
  const rows = await prisma.apiServer.findMany({ where: { seenAt: { gt: new Date(now - SEEN_MS) } }, orderBy: { startedAt: 'asc' } });
  const own = fingerprint();
  return { count: rows.length, versions: [...new Set(rows.map((row) => row.version))], since: rows[0]?.startedAt.getTime() ?? null, strangers: rows.filter((row) => row.fingerprint !== own).length };
}

export async function sweepApi(now = Date.now()): Promise<void> {
  await Promise.allSettled([pruneSessions(now), pruneRates(now), pruneRequests(now), pruneEvents(now), pruneTrialKeys(now), prisma.apiServer.deleteMany({ where: { seenAt: { lt: new Date(now - 86_400_000) } } })]);
}
