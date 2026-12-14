import type { IngestToken } from '@prisma/client';
import type { IngestScope } from '@/core/ingest/tokens';
import { INGEST_SCOPES } from '@/core/ingest/tokens';
import { decryptJson, encryptSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import { describeKeyFile, forgetGcpToken } from '@/services/gcp/auth';
import { createIngestToken } from '@/services/ingest/tokens';

export const ROTATION_GRACE_MS = 24 * 3_600_000;
const LIFETIMES = [30, 90, 180, 365] as const;

function lifetimeOf(token: IngestToken): (typeof LIFETIMES)[number] | null {
  if (!token.expiresAt) return null;
  const days = (token.expiresAt.getTime() - token.createdAt.getTime()) / 86_400_000;
  return LIFETIMES.reduce((best, item) => (Math.abs(item - days) < Math.abs(best - days) ? item : best), LIFETIMES[0]);
}

export async function rotateIngestToken(projectId: string, id: string, userId: string | null, now = Date.now()): Promise<{ token: string; row: IngestToken; previous: IngestToken; graceUntil: number } | null> {
  const previous = await prisma.ingestToken.findFirst({ where: { id, projectId, revokedAt: null } });
  if (!previous) return null;
  const { token, row } = await createIngestToken(projectId, { name: previous.name, scopes: previous.scopes.filter((scope): scope is IngestScope => (INGEST_SCOPES as readonly string[]).includes(scope)), expiresInDays: lifetimeOf(previous) }, userId, now);
  const graceUntil = Math.min(previous.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY, now + ROTATION_GRACE_MS);
  await prisma.ingestToken.update({ where: { id: previous.id }, data: { expiresAt: new Date(graceUntil) } });
  return { token, row, previous, graceUntil };
}

export type KeyReplaceResult = { ok: true; email: string } | { error: 'security.rotate.error.missing' | 'security.rotate.error.kind' | 'security.rotate.error.file' | 'security.rotate.error.account' | 'security.rotate.error.same' };

export async function replaceServiceAccountKey(projectId: string, credentialId: string, keyText: string, now = Date.now()): Promise<KeyReplaceResult> {
  const credential = await prisma.credential.findFirst({ where: { id: credentialId, projectId } });
  if (!credential) return { error: 'security.rotate.error.missing' };
  if (credential.kind !== 'gcp-service-account') return { error: 'security.rotate.error.kind' };
  const text = keyText.trim();
  let described: ReturnType<typeof describeKeyFile>;
  let parsed: { private_key_id?: string };
  try {
    described = describeKeyFile(text);
    parsed = JSON.parse(text) as { private_key_id?: string };
  } catch {
    return { error: 'security.rotate.error.file' };
  }
  if (described.kind !== 'gcp-service-account') return { error: 'security.rotate.error.file' };
  const meta = (credential.meta ?? {}) as Record<string, unknown>;
  if (meta.label && meta.label !== described.label) return { error: 'security.rotate.error.account' };
  const current = decryptJson<{ private_key_id?: string }>(credential.secret);
  if (parsed.private_key_id && current?.private_key_id === parsed.private_key_id) return { error: 'security.rotate.error.same' };
  await prisma.credential.update({
    where: { id: credential.id },
    data: { secret: encryptSecret(text), meta: { ...meta, label: described.label, project: described.project ?? meta.project ?? null }, secretChangedAt: new Date(now) },
  });
  forgetGcpToken(credential.id);
  return { ok: true, email: described.label };
}
