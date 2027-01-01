import { Prisma } from '@prisma/client';
import { prisma } from '@/services/db/client';

const KEEP_MS = 24 * 3_600_000;
const ABANDONED_MS = 3 * 60_000;

export type RequestClaim = { state: 'new' } | { state: 'replay'; status: number; body: unknown } | { state: 'running' } | { state: 'mismatch' };

/** Claim an Idempotency-Key. The first request with a key runs; the ones after it get the same answer back. */
export async function claimRequest(keyId: string, key: string, fingerprint: string, now = Date.now()): Promise<RequestClaim> {
  const where = { keyId_key: { keyId, key } };
  const data = { keyId, key, fingerprint, createdAt: new Date(now), expiresAt: new Date(now + KEEP_MS) };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await prisma.apiRequest.create({ data });
      return { state: 'new' };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    }
    const row = await prisma.apiRequest.findUnique({ where });
    if (!row) continue;
    const abandoned = row.status === null && now - row.createdAt.getTime() > ABANDONED_MS;
    if (row.expiresAt.getTime() <= now || abandoned) {
      await prisma.apiRequest.deleteMany({ where: { keyId, key, createdAt: row.createdAt } });
      continue;
    }
    if (row.fingerprint !== fingerprint) return { state: 'mismatch' };
    return row.status === null ? { state: 'running' } : { state: 'replay', status: row.status, body: row.body };
  }
  return { state: 'running' };
}

export async function finishRequest(keyId: string, key: string, status: number, body: unknown): Promise<void> {
  await prisma.apiRequest.updateMany({ where: { keyId, key }, data: { status, body: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue } });
}

export async function dropRequest(keyId: string, key: string): Promise<void> {
  await prisma.apiRequest.deleteMany({ where: { keyId, key } });
}

export async function pruneRequests(now = Date.now()): Promise<number> {
  const { count } = await prisma.apiRequest.deleteMany({ where: { expiresAt: { lt: new Date(now) } } });
  return count;
}
