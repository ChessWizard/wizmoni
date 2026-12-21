'use server';

import { revalidatePath } from 'next/cache';
import { ingestTokenInputSchema } from '@/core/ingest/tokens';
import { traceSettingsSchema } from '@/core/traces/model';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { createIngestToken, revokeIngestToken } from '@/services/ingest/tokens';
import { saveTraceSettings } from '@/services/traces/settings';

async function projectExists(projectId: string): Promise<boolean> {
  return Boolean(await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } }));
}

function issue(messages: string[]): string {
  const message = messages[0] ?? '';
  return /^[a-z]+(\.[a-zA-Z0-9]+)+$/.test(message) ? message : 'form.error.invalid';
}

export async function createIngestTokenAction(projectId: string, input: unknown): Promise<{ token: string } | { error: string }> {
  const user = await requireAccess('settings', 'configure', projectId);
  const parsed = ingestTokenInputSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error.issues.map((item) => item.message)) };
  if (!(await projectExists(projectId))) return { error: 'form.error.invalid' };
  const { token, row } = await createIngestToken(projectId, parsed.data, user.id);
  await audit('ingestToken.created', { id: row.id, name: row.name, prefix: row.prefix, scopes: row.scopes, expiresAt: row.expiresAt?.toISOString() ?? null }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { token };
}

export async function revokeIngestTokenAction(projectId: string, id: string): Promise<{ ok: true } | { error: string }> {
  const user = await requireAccess('settings', 'configure', projectId, id ? { ingestToken: id } : null);
  const row = await revokeIngestToken(projectId, id);
  if (!row) return { error: 'ingest.error.missing' };
  await audit('ingestToken.revoked', { id: row.id, name: row.name, prefix: row.prefix }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: true };
}

export async function saveTraceSettingsAction(projectId: string, input: unknown): Promise<{ ok: true } | { error: string }> {
  const user = await requireAccess('settings', 'configure', projectId);
  const parsed = traceSettingsSchema.safeParse(input);
  if (!parsed.success) return { error: issue(parsed.error.issues.map((item) => item.message)) };
  if (!(await projectExists(projectId))) return { error: 'form.error.invalid' };
  const saved = await saveTraceSettings(projectId, parsed.data);
  await audit('traces.settings', { enabled: saved.enabled, sampleRate: saved.sampleRate, slowMs: saved.slowMs, retentionDays: saved.retentionDays, services: Object.keys(saved.services).length }, { projectId, userId: user.id });
  revalidatePath('/p', 'layout');
  return { ok: true };
}
