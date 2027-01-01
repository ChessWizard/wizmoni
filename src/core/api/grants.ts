import type { Claims } from '../auth/claims';
import { allows } from '../auth/claims';
import type { Feature } from '../auth/features';
import type { ApiScope } from './keys';
import { API_SCOPES } from './keys';

/** What someone must be able to do in the console before they may hand it to a key. */
export const SCOPE_FEATURE: Record<ApiScope, Feature | null> = {
  'bots:read': null,
  'bots:ask': 'bots.try',
  'sessions:write': null,
  'conversations:read': 'bots.conversations',
  'conversations:write': 'bots.conversations.reply',
  'conversations:delete': 'bots.conversations.delete',
  'storage:read': 'bots.storage',
  'storage:write': 'bots.storage',
  'whatsapp:send': 'bots.conversations.reply',
  'slack:send': 'bots.channels',
  'tickets:read': 'bots.conversations',
  'tickets:write': 'bots.conversations.reply',
  'meetings:read': 'bots.meetings',
  'meetings:write': 'bots.meetings.run',
  'events:read': null,
};

export function grantableScopes(access: { claims: Claims }): ApiScope[] {
  return API_SCOPES.filter((scope) => {
    const feature = SCOPE_FEATURE[scope];
    return feature === null || allows(access, feature);
  });
}

/** Scopes that would let a key do more than the person who gives them. What the key already had may stay. */
export function scopesAbove(access: { claims: Claims }, wanted: readonly string[], held: readonly string[] = []): string[] {
  const own = new Set<string>([...grantableScopes(access), ...held]);
  return wanted.filter((scope) => !own.has(scope));
}
