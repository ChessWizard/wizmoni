import { z } from 'zod';

export const INGEST_SCOPES = ['traces', 'deploys', 'loadtests'] as const;
export type IngestScope = (typeof INGEST_SCOPES)[number];
export const TOKEN_PREFIX = 'wzi_';
export const TOKEN_EXPIRY_DAYS = [30, 90, 180, 365] as const;

export const ingestTokenInputSchema = z.object({
  name: z.string().trim().min(1, 'ingest.error.name').max(80, 'ingest.error.name'),
  scopes: z.array(z.enum(INGEST_SCOPES)).min(1, 'ingest.error.scopes'),
  expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]).nullable().default(null),
});
export type IngestTokenInput = z.infer<typeof ingestTokenInputSchema>;

export function tokenUsable(token: { revokedAt: Date | null; expiresAt: Date | null; scopes: string[] }, scope: IngestScope, now = Date.now()): boolean {
  if (token.revokedAt) return false;
  if (token.expiresAt && token.expiresAt.getTime() <= now) return false;
  return token.scopes.includes(scope);
}

export function tokenFromHeaders(get: (name: string) => string | null): string | null {
  const authorization = get('authorization');
  if (authorization) {
    const [scheme, value] = authorization.split(' ');
    if (scheme?.toLowerCase() === 'bearer' && value?.trim()) return value.trim();
  }
  const header = get('x-wizmoni-token');
  return header?.trim() ? header.trim() : null;
}
