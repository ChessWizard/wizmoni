import { z } from 'zod';
import { parseNetwork } from '../dashboards/share';
import { normalizeOrigin } from './origins';

export const KEY_KINDS = ['secret', 'publishable'] as const;
export type KeyKind = (typeof KEY_KINDS)[number];

export const SECRET_PREFIX = 'wzsk_';
export const PUBLISHABLE_PREFIX = 'wzpk_';
export const SESSION_PREFIX = 'wzcs_';
export const KEY_PREFIX: Record<KeyKind, string> = { secret: SECRET_PREFIX, publishable: PUBLISHABLE_PREFIX };
export const PUBLISHABLE_HEADER = 'x-wizmoni-key';

export const API_SCOPES = [
  'bots:read',
  'bots:ask',
  'sessions:write',
  'conversations:read',
  'conversations:write',
  'conversations:delete',
  'storage:read',
  'storage:write',
  'whatsapp:send',
  'slack:send',
  'tickets:read',
  'tickets:write',
  'meetings:read',
  'meetings:write',
  'events:read',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const SCOPE_SETS = {
  chat: ['bots:read', 'sessions:write'],
  whatsapp: ['bots:read', 'conversations:read', 'conversations:write', 'whatsapp:send', 'events:read'],
  slack: ['bots:read', 'slack:send', 'tickets:read', 'tickets:write', 'events:read'],
  meet: ['bots:read', 'meetings:read', 'meetings:write', 'events:read'],
  read: ['bots:read', 'conversations:read', 'storage:read', 'tickets:read', 'meetings:read', 'events:read'],
  all: API_SCOPES,
} as const satisfies Record<string, readonly ApiScope[]>;
export type ScopeSet = keyof typeof SCOPE_SETS;

export const KEY_EXPIRY_DAYS = [30, 90, 180, 365] as const;
export const KEY_NAME_MAX = 80;
export const MAX_KEY_BOTS = 100;
export const MAX_KEY_ORIGINS = 50;
export const MAX_KEY_NETWORKS = 50;

const origin = z
  .string()
  .trim()
  .max(300, 'api.error.origin')
  .transform((value, context) => {
    const clean = normalizeOrigin(value);
    if (clean) return clean;
    context.addIssue({ code: 'custom', message: 'api.error.origin' });
    return z.NEVER;
  });

const network = z
  .string()
  .trim()
  .max(64, 'api.error.network')
  .refine((value) => parseNetwork(value) !== null, 'api.error.network');

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];

export const apiKeyInputSchema = z
  .object({
    kind: z.enum(KEY_KINDS),
    name: z.string().trim().min(1, 'api.error.name').max(KEY_NAME_MAX, 'api.error.name'),
    allBots: z.boolean().default(false),
    botIds: z.array(z.string().trim().min(1).max(64)).max(MAX_KEY_BOTS, 'api.error.bots').default([]).transform(unique),
    scopes: z.array(z.enum(API_SCOPES)).default([]).transform((values) => API_SCOPES.filter((scope) => values.includes(scope))),
    origins: z.array(origin).max(MAX_KEY_ORIGINS, 'api.error.origins').default([]).transform(unique),
    networks: z.array(network).max(MAX_KEY_NETWORKS, 'api.error.networks').default([]).transform(unique),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]).nullable().default(null),
  })
  .superRefine((input, context) => {
    if (!input.allBots && !input.botIds.length) context.addIssue({ code: 'custom', path: ['botIds'], message: 'api.error.noBots' });
    if (input.kind === 'secret' && !input.scopes.length) context.addIssue({ code: 'custom', path: ['scopes'], message: 'api.error.noScopes' });
    if (input.kind === 'publishable' && !input.origins.length) context.addIssue({ code: 'custom', path: ['origins'], message: 'api.error.noOrigins' });
  })
  .transform((input) => ({
    ...input,
    botIds: input.allBots ? [] : input.botIds,
    scopes: input.kind === 'secret' ? input.scopes : [],
    origins: input.kind === 'publishable' ? input.origins : [],
    networks: input.kind === 'secret' ? input.networks : [],
  }));
export type ApiKeyInput = z.input<typeof apiKeyInputSchema>;
export type ApiKeyData = z.infer<typeof apiKeyInputSchema>;

export type KeyState = 'active' | 'expired' | 'revoked';

export function keyState(key: { revokedAt: Date | number | null; expiresAt: Date | number | null }, now = Date.now()): KeyState {
  if (key.revokedAt !== null) return 'revoked';
  return key.expiresAt !== null && Number(key.expiresAt) <= now ? 'expired' : 'active';
}

export function keyReaches(key: { allBots: boolean; botIds: readonly string[] }, botId: string): boolean {
  return key.allBots || key.botIds.includes(botId);
}

export function keyHint(key: { prefix: string; last4: string }): string {
  return `${key.prefix}…${key.last4}`;
}

export function looksLike(kind: KeyKind | 'session', value: string): boolean {
  const prefix = kind === 'session' ? SESSION_PREFIX : KEY_PREFIX[kind];
  return value.startsWith(prefix) && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value);
}

export function bearerOf(header: string | null | undefined): string | null {
  const [scheme, value, ...rest] = (header ?? '').trim().split(/\s+/);
  return scheme?.toLowerCase() === 'bearer' && value && !rest.length ? value : null;
}
