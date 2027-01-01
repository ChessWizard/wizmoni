import type { ApiScope, KeyKind } from '@/core/api/keys';
import { grantableScopes } from '@/core/api/grants';
import type { Access } from '@/core/auth/claims';
import { signedContact } from '@/core/webchat/model';
import { audit } from '@/services/audit/log';
import { createApiKey } from '@/services/api/keys';
import { openSession } from '@/services/api/sessions';
import { siteOf } from '@/services/api/sites';
import { prisma } from '@/services/db/client';

export const TRIAL_MS = 2 * 3_600_000;
const ENOUGH_MS = 30 * 60_000;
const NAME = 'SDK simulator';

export interface Tester {
  id: string;
  access: Access;
}

const held = new Map<string, { key: string; until: number }>();

async function make(kind: KeyKind, tester: Tester, botId: string, { scopes = [], origins = [] }: { scopes?: ApiScope[]; origins?: string[] }) {
  const { key, row } = await createApiKey({ kind, name: NAME, allBots: false, botIds: [botId], scopes, origins, networks: [], expiresInDays: null }, tester.id, { trialMs: TRIAL_MS });
  await audit('apiKey.created', { id: row.id, kind, name: NAME, key: `${row.prefix}…${row.last4}`, bots: [botId], scopes, origins, trial: true, expiresAt: row.expiresAt?.toISOString() ?? null }, { userId: tester.id });
  return { key, row };
}

/** The key with which the simulator shows a real bot in the browser of one person. It works only from the console and ends after two hours. */
export async function trialPageKey(tester: Tester, botId: string, origin: string, now = Date.now()): Promise<{ id: string; key: string; expiresAt: number }> {
  const rows = await prisma.apiKey.findMany({ where: { trial: true, kind: 'publishable', createdById: tester.id, revokedAt: null, botIds: { has: botId }, expiresAt: { gt: new Date(now + ENOUGH_MS) } }, orderBy: { expiresAt: 'desc' }, take: 20 });
  const own = rows.find((row) => row.value && row.origins.length === 1 && row.origins[0] === origin);
  if (own?.value) return { id: own.id, key: own.value, expiresAt: Number(own.expiresAt) };
  const { key, row } = await make('publishable', tester, botId, { origins: [origin] });
  return { id: row.id, key, expiresAt: Number(row.expiresAt) };
}

/** The key the console uses for calls to a real bot. It stays in the memory of this server and can do no more than the person who asked. */
export async function trialServerKey(tester: Tester, botId: string, now = Date.now()): Promise<string> {
  const scopes = grantableScopes(tester.access);
  const name = [tester.id, botId, ...scopes].join(' ');
  const own = held.get(name);
  if (own && own.until > now + ENOUGH_MS) return own.key;
  for (const [other, { until }] of held) if (until <= now) held.delete(other);
  const { key } = await make('secret', tester, botId, { scopes });
  held.set(name, { key, until: now + TRIAL_MS });
  return key;
}

export function forgetTrialKeys(): void {
  held.clear();
}

/** A made-up person signed in to a real bot. They get a name of their own, so nobody opens the chat of a real customer this way. */
export async function trialSession(tester: Tester, botId: string, page: { id: string }, person: { id: string; name: string }, now = Date.now()): Promise<{ token: string; expiresAt: string } | null> {
  const site = await siteOf(botId);
  if (!site) return null;
  const contactKey = signedContact(`sdk-simulator:${tester.id}:${person.id}`.slice(0, 128));
  const { token, row } = await openSession({ botId, channelId: site.channel.id, keyId: page.id, openedById: null, contactKey, name: person.name, email: '', attributes: null, origin: '', ttlMs: TRIAL_MS }, now);
  return { token, expiresAt: row.expiresAt.toISOString() };
}
