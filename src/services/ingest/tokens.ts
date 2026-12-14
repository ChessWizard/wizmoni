import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IngestToken } from '@prisma/client';
import type { IngestScope, IngestTokenInput } from '@/core/ingest/tokens';
import { TOKEN_PREFIX, tokenUsable } from '@/core/ingest/tokens';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';

const TOUCH_EVERY_MS = 60_000;
const touched = new Map<string, number>();

function digest(token: string): string {
  return createHmac('sha256', serverSecret()).update(token).digest('base64url');
}

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function createIngestToken(projectId: string, input: IngestTokenInput, userId: string | null, now = Date.now()): Promise<{ token: string; row: IngestToken }> {
  const token = `${TOKEN_PREFIX}${randomBytes(30).toString('base64url')}`;
  const row = await prisma.ingestToken.create({
    data: {
      projectId,
      name: input.name,
      tokenHash: digest(token),
      prefix: token.slice(0, TOKEN_PREFIX.length + 6),
      scopes: input.scopes,
      createdById: userId,
      expiresAt: input.expiresInDays ? new Date(now + input.expiresInDays * 86_400_000) : null,
    },
  });
  return { token, row };
}

export async function tokenOwner(token: string | null, scope: IngestScope): Promise<IngestToken | null> {
  if (!token || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
  const hash = digest(token);
  const row = await prisma.ingestToken.findUnique({ where: { tokenHash: hash } });
  if (!row || !same(row.tokenHash, hash) || !tokenUsable(row, scope)) return null;
  const last = touched.get(row.id) ?? 0;
  if (Date.now() - last > TOUCH_EVERY_MS) {
    touched.set(row.id, Date.now());
    await prisma.ingestToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  }
  return row;
}

export async function revokeIngestToken(projectId: string, id: string): Promise<IngestToken | null> {
  const row = await prisma.ingestToken.findFirst({ where: { id, projectId } });
  if (!row || row.revokedAt) return null;
  return prisma.ingestToken.update({ where: { id }, data: { revokedAt: new Date() } });
}

export interface IngestTokenRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
}

export async function ingestTokenRows(projectId: string): Promise<IngestTokenRow[]> {
  const rows = await prisma.ingestToken.findMany({ where: { projectId }, orderBy: [{ revokedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }] });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes,
    createdAt: row.createdAt.getTime(),
    lastUsedAt: row.lastUsedAt?.getTime() ?? null,
    expiresAt: row.expiresAt?.getTime() ?? null,
    revokedAt: row.revokedAt?.getTime() ?? null,
  }));
}
