'use server';

import type { ApiKey } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import type { ApiKeyData } from '@/core/api/keys';
import { apiKeyInputSchema } from '@/core/api/keys';
import { scopesAbove } from '@/core/api/grants';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { MAX_ACTIVE_KEYS, activeApiKeys, apiKeyById, createApiKey, revokeApiKey, updateApiKey } from '@/services/api/keys';
import type { FormResult } from './actions';

function issue(messages: string[]): string {
  return messages.find((message) => message.startsWith('api.error.')) ?? 'form.error.invalid';
}

async function botsExist(ids: readonly string[]): Promise<boolean> {
  return !ids.length || (await prisma.bot.count({ where: { id: { in: [...ids] } } })) === ids.length;
}

function told(row: ApiKey) {
  return { id: row.id, kind: row.kind, name: row.name, key: `${row.prefix}…${row.last4}`, bots: row.allBots ? 'all' : row.botIds, scopes: row.scopes, origins: row.origins, networks: row.networks, expiresAt: row.expiresAt?.toISOString() ?? null };
}

function refresh(): void {
  revalidatePath('/settings');
  revalidatePath('/bots', 'layout');
}

async function checked(input: unknown, access: Parameters<typeof scopesAbove>[0], held: readonly string[] = []): Promise<ApiKeyData | { error: string }> {
  const parsed = apiKeyInputSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error.issues.map((item) => item.message)) };
  if (!(await botsExist(parsed.data.botIds))) return { error: 'bots.error.missing' };
  if (scopesAbove(access, parsed.data.scopes, held).length) return { error: 'api.error.scopeAbove' };
  return parsed.data;
}

export async function createApiKeyAction(input: unknown): Promise<{ key: string } | { error: string }> {
  const user = await requireFeature('bots.api');
  const data = await checked(input, user.access);
  if ('error' in data) return data;
  if ((await activeApiKeys()) >= MAX_ACTIVE_KEYS) return { error: 'api.error.tooMany' };
  const { key, row } = await createApiKey(data, user.id);
  await audit('apiKey.created', told(row), { userId: user.id });
  refresh();
  return { key };
}

export async function updateApiKeyAction(id: string, input: unknown): Promise<FormResult> {
  const user = await requireFeature('bots.api');
  const stored = await apiKeyById(id);
  if (!stored || stored.revokedAt) return { error: 'api.error.missing' };
  const data = await checked({ ...(input && typeof input === 'object' ? input : {}), kind: stored.kind }, user.access, stored.scopes);
  if ('error' in data) return data;
  const row = await updateApiKey(id, data);
  if (!row) return { error: 'api.error.missing' };
  await audit('apiKey.updated', { ...told(row), before: { name: stored.name, bots: stored.allBots ? 'all' : stored.botIds, scopes: stored.scopes, origins: stored.origins, networks: stored.networks } }, { userId: user.id });
  refresh();
  return { ok: 'form.saved' };
}

export async function revokeApiKeyAction(id: string): Promise<FormResult> {
  const user = await requireFeature('bots.api');
  const row = await revokeApiKey(id);
  if (!row) return { error: 'api.error.missing' };
  await audit('apiKey.revoked', told(row), { userId: user.id });
  refresh();
  return { ok: 'apiKeys.revoked' };
}
