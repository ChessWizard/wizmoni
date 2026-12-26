'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import type { SourceFormInput, SourceUseKind } from '@/core/bots/sources';
import { SOURCE_USE_KINDS, hostOf, sourceFormSchema } from '@/core/bots/sources';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import { botById } from '@/services/bots/repo';
import type { SourceUseView } from '@/services/bots/source-log';
import { listSourceUses } from '@/services/bots/source-log';
import type { SourceHit } from '@/services/bots/sources';
import { SourceError, botSource, deleteSource, probeMcp, saveSource, setSourceEnabled, syncSource, testSearch } from '@/services/bots/sources';
import { prisma } from '@/services/db/client';
import type { FormResult } from '@/features/settings/actions';

type Saved = FormResult & { id?: string };

function refresh(botId: string): void {
  revalidatePath(`/bots/${botId}`);
}

function failure(error: unknown, fallback: string): { error: string; detail?: string } {
  if (error instanceof SourceError) return { error: error.key, ...(error.detail ? { detail: error.detail } : {}) };
  return { error: fallback, detail: describeError(error) };
}

function syncLater(sourceId: string): void {
  after(async () => {
    await syncSource(sourceId).catch((error: unknown) => console.error(`[wizmoni] source sync: ${describeError(error)}`));
  });
}

function firstIssue(error: z.ZodError): string {
  const message = error.issues[0]?.message ?? '';
  return message.startsWith('bots.sources.') ? message : 'bots.sources.error.invalid';
}

export async function saveSourceAction(botId: string, id: string | null, input: SourceFormInput): Promise<Saved> {
  const user = await requireFeature('bots.sources.manage');
  const parsed = sourceFormSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  try {
    const saved = await saveSource(botId, id, parsed.data);
    await audit(id ? 'bots.source.updated' : 'bots.source.created', { bot: bot.name, source: parsed.data.name, kind: parsed.data.kind, host: hostOf(parsed.data.kind === 'pages' ? (parsed.data.urls.split(/\s+/)[0] ?? '') : parsed.data.url) }, { userId: user.id });
    if (saved.sync) {
      await prisma.botSource.updateMany({ where: { id: saved.id, status: { not: 'syncing' } }, data: { status: 'pending' } });
      syncLater(saved.id);
    }
    refresh(botId);
    return { ok: 'bots.sources.saved', id: saved.id };
  } catch (error) {
    return failure(error, 'bots.sources.error.save');
  }
}

export interface ProbeResult {
  tools: { name: string; description: string }[];
}

export async function probeMcpAction(botId: string, id: string | null, input: SourceFormInput): Promise<ProbeResult | { error: string; detail?: string }> {
  await requireFeature('bots.sources.manage');
  const parsed = sourceFormSchema.safeParse({ ...input, kind: 'mcp', name: input.name?.trim() || 'mcp' });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  if (!(await botById(botId))) return { error: 'bots.error.missing' };
  try {
    return { tools: await probeMcp(botId, id, parsed.data) };
  } catch (error) {
    return failure(error, 'bots.sources.error.connect');
  }
}

export async function setSourceEnabledAction(botId: string, id: string, enabled: boolean): Promise<FormResult> {
  const user = await requireFeature('bots.sources.manage');
  const row = await setSourceEnabled(botId, id, enabled);
  if (!row) return { error: 'bots.sources.error.missing' };
  if (enabled && row.status === 'pending') syncLater(row.id);
  await audit('bots.source.enabled', { botId, source: row.name, enabled }, { userId: user.id });
  refresh(botId);
  return { ok: enabled ? 'bots.sources.enabledOn' : 'bots.sources.enabledOff' };
}

export async function syncSourceAction(botId: string, id: string): Promise<FormResult> {
  const user = await requireFeature('bots.sources.manage');
  const row = await botSource(botId, id);
  if (!row) return { error: 'bots.sources.error.missing' };
  if (row.status === 'syncing') return { error: 'bots.sources.error.busy' };
  await prisma.botSource.updateMany({ where: { id, status: { not: 'syncing' } }, data: { status: 'pending' } });
  syncLater(id);
  await audit('bots.source.synced', { botId, source: row.name }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.sources.syncStarted' };
}

export async function deleteSourceAction(botId: string, id: string): Promise<FormResult> {
  const user = await requireFeature('bots.sources.manage');
  const row = await deleteSource(botId, id);
  if (!row) return { error: 'bots.sources.error.missing' };
  await audit('bots.source.deleted', { botId, source: row.name, kind: row.kind }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.sources.deleted' };
}

const searchSchema = z.object({
  query: z.string().trim().min(1).max(500),
  language: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2,3}$/)
    .nullable()
    .default(null),
});

export async function searchSourcesAction(botId: string, input: { query: string; language?: string | null }): Promise<{ hits: SourceHit[] } | { error: string; detail?: string }> {
  await requireFeature('bots.sources.manage');
  const parsed = searchSchema.safeParse({ query: input.query, language: input.language || null });
  if (!parsed.success) return { error: 'bots.sources.error.query' };
  if (!(await botById(botId))) return { error: 'bots.error.missing' };
  try {
    const hits = await testSearch(botId, parsed.data.query, parsed.data.language);
    return { hits: hits.map((hit) => ({ ...hit, text: '' })) };
  } catch (error) {
    return failure(error, 'bots.sources.error.search');
  }
}

const useFilter = z.object({
  kind: z.enum(SOURCE_USE_KINDS).nullable().default(null),
  sourceId: z.string().trim().max(64).nullable().default(null),
  cursor: z.string().trim().max(64).nullable().default(null),
});

export async function listSourceUsesAction(botId: string, filter: { kind?: SourceUseKind | null; sourceId?: string | null; cursor?: string | null }): Promise<{ items: SourceUseView[]; next: string | null } | { error: string }> {
  await requireFeature('bots.sources');
  const parsed = useFilter.safeParse(filter);
  if (!parsed.success) return { error: 'bots.sources.error.invalid' };
  return listSourceUses(botId, { ...parsed.data, take: 30 });
}
