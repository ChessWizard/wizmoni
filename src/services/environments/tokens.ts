import { createHash, createHmac, randomBytes } from 'node:crypto';
import type { EnvEntry, EnvToken } from '@prisma/client';
import { inNetworks } from '@/core/dashboards/share';
import type { EnvTokenInput } from '@/core/environments/model';
import { ENV_TOKEN_PREFIX } from '@/core/environments/model';
import { serverSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';
import type { EnvironmentWithStore, HeldValue } from './values';
import { currentValues } from './values';

const DAY = 86_400_000;

function digest(token: string): string {
  return createHmac('sha256', serverSecret()).update(token).digest('base64url');
}

export async function createEnvToken(environment: { id: string; projectId: string }, input: EnvTokenInput, actor: string | null, now = Date.now()): Promise<{ token: string; row: EnvToken }> {
  const token = `${ENV_TOKEN_PREFIX}${randomBytes(30).toString('base64url')}`;
  const row = await prisma.envToken.create({
    data: { projectId: environment.projectId, environmentId: environment.id, name: input.name, tokenHash: digest(token), prefix: token.slice(0, ENV_TOKEN_PREFIX.length + 6), keys: input.keys, networks: input.networks, createdBy: actor, expiresAt: input.expiresInDays ? new Date(now + input.expiresInDays * DAY) : null },
  });
  return { token, row };
}

export async function revokeEnvToken(projectId: string, id: string): Promise<EnvToken | null> {
  const row = await prisma.envToken.findFirst({ where: { id, projectId } });
  if (!row || row.revokedAt) return null;
  return prisma.envToken.update({ where: { id }, data: { revokedAt: new Date() } });
}

export type TokenRefusal = 'unknown' | 'expired' | 'network';
export type OpenToken = EnvToken & { environment: EnvironmentWithStore };

export async function openEnvToken(token: string | null, address: string | null, now = Date.now()): Promise<{ row: OpenToken } | { refused: TokenRefusal; row: EnvToken | null }> {
  if (!token || !token.startsWith(ENV_TOKEN_PREFIX) || token.length > 200) return { refused: 'unknown', row: null };
  const row = await prisma.envToken.findUnique({ where: { tokenHash: digest(token) }, include: { environment: { include: { store: true } } } });
  if (!row || row.revokedAt) return { refused: 'unknown', row };
  if (row.expiresAt && row.expiresAt.getTime() <= now) return { refused: 'expired', row };
  if (row.networks.length && !inNetworks(address, row.networks)) return { refused: 'network', row };
  return { row };
}

export function pullEntries(row: OpenToken): Promise<EnvEntry[]> {
  return prisma.envEntry.findMany({ where: { environmentId: row.environmentId, version: { gt: 0 }, ...(row.keys.length ? { key: { in: row.keys } } : {}) }, orderBy: { key: 'asc' } });
}

export function pullValues(row: OpenToken, entries: readonly EnvEntry[]): Promise<HeldValue[]> {
  return currentValues(row.environment, entries);
}

export function etagOf(entries: readonly Pick<EnvEntry, 'key' | 'print'>[], format: string): string {
  const hash = createHash('sha256').update(`${format}\n${entries.map((entry) => `${entry.key}:${entry.print}`).join('\n')}`).digest('base64url');
  return `"${hash.slice(0, 27)}"`;
}

const TOUCH_EVERY_MS = 60_000;

export async function markUsed(row: EnvToken, address: string | null, now = Date.now()): Promise<void> {
  if (row.lastUsedAt && row.lastUsedFrom === address && now - row.lastUsedAt.getTime() < TOUCH_EVERY_MS) return;
  await prisma.envToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now), lastUsedFrom: address, uses: { increment: 1 } } });
}
