'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { EMBEDDING_MODELS, EMBEDDING_PROVIDERS } from '@/core/knowledge/embeddings';
import { describeError } from '@/core/format/errors';
import { cosine } from '@/core/knowledge/rank';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { downloadLocalModel, embedderFor, removeLocalModel } from '@/services/knowledge/embedder';
import { forgetKnowledgeCache } from '@/services/knowledge/store';
import type { SearchView } from '@/services/knowledge/view';
import { searchView } from '@/services/knowledge/view';
import { embeddingSettings, saveEmbeddingSettings } from '@/services/settings/settings';
import type { FormResult } from './actions';

const inputSchema = z.object({
  provider: z.enum(EMBEDDING_PROVIDERS),
  model: z.string().max(80).nullable(),
  apiKey: z.string().trim().max(400).nullable(),
  clearKey: z.boolean().default(false),
  semanticWeight: z.number().min(0).max(3),
});

export async function saveSearchAction(input: z.input<typeof inputSchema>): Promise<FormResult> {
  const user = await requirePermission('admin');
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: 'search.error.invalid' };
  const form = parsed.data;
  if (form.model && !EMBEDDING_MODELS.some((model) => model.id === form.model && model.provider === form.provider)) return { error: 'search.error.invalid' };
  const current = await embeddingSettings();
  if ((form.provider === 'voyage' || form.provider === 'openai') && !form.apiKey && (form.clearKey || !current.apiKey || current.provider !== form.provider)) return { error: 'search.error.key' };
  await saveEmbeddingSettings({ provider: form.provider, model: form.model, semanticWeight: form.semanticWeight, ...(form.apiKey ? { apiKey: form.apiKey } : form.clearKey ? { apiKey: null } : {}) });
  forgetKnowledgeCache();
  await audit('settings.search', { provider: form.provider, model: form.model, keyChanged: Boolean(form.apiKey) || form.clearKey }, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'form.saved' };
}

export async function searchViewAction(): Promise<SearchView> {
  await requirePermission('admin');
  return searchView();
}

export async function downloadModelAction(): Promise<FormResult> {
  const user = await requirePermission('admin');
  void downloadLocalModel().catch(() => undefined);
  await audit('settings.search.download', {}, { userId: user.id });
  return { ok: 'search.local.started' };
}

export async function removeModelAction(): Promise<FormResult> {
  const user = await requirePermission('admin');
  await removeLocalModel();
  await audit('settings.search.remove', {}, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'search.local.removed' };
}

export async function reindexAction(): Promise<FormResult> {
  const user = await requirePermission('admin');
  const result = await prisma.knowledgeChunk.updateMany({ data: { model: null } });
  forgetKnowledgeCache();
  await audit('settings.search.reindex', { chunks: result.count }, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'search.reindex.started', detail: String(result.count) };
}

export async function testSearchAction(left: string, right: string): Promise<{ result: FormResult; similarity: number | null }> {
  await requirePermission('admin');
  const a = left.trim().slice(0, 500);
  const b = right.trim().slice(0, 500);
  if (!a || !b) return { result: { error: 'search.test.empty' }, similarity: null };
  const embedder = await embedderFor();
  if (!embedder) return { result: { error: 'search.test.unavailable' }, similarity: null };
  try {
    const [query] = await embedder.embed([a], 'query');
    const [passage] = await embedder.embed([b], 'passage');
    return { result: undefined, similarity: Math.round(cosine(query, passage) * 1000) / 1000 };
  } catch (error) {
    return { result: { error: 'search.test.failed', detail: describeError(error) }, similarity: null };
  }
}
