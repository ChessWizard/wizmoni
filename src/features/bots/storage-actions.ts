'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ConversationStatus } from '@/core/bots/model';
import { CONVERSATION_STATUSES } from '@/core/bots/model';
import type { BotStorageForm } from '@/core/bots/storage';
import { botStorageSchema, storageSchema, storageTold } from '@/core/bots/storage';
import type { StoreForm, StoreSize } from '@/core/bots/stores/model';
import { STORE_NAMES, originOf } from '@/core/bots/stores/built-in';
import { storeFormSchema, storePlace } from '@/core/bots/stores/model';
import { describeError } from '@/core/format/errors';
import { audit } from '@/services/audit/log';
import { requireFeature } from '@/services/auth/guard';
import type { MessagesShown } from '@/services/bots/conversation-reads';
import { conversationMessages } from '@/services/bots/conversation-reads';
import { appendMessage, setConversationStatus } from '@/services/bots/conversations';
import { botById } from '@/services/bots/repo';
import type { ForgetPreview } from '@/services/bots/storage';
import { deleteConversations, deletePerson, forgetPreview, saveBotStorage } from '@/services/bots/storage';
import type { InstallState } from '@/services/bots/stores/installer';
import { dockerReachable, installState, startInstall, uninstall } from '@/services/bots/stores/installer';
import { StoreUnreachable, storedSize } from '@/services/bots/stores/read';
import { StoreProblem, checkStore, deleteStore, saveStore } from '@/services/bots/stores/repo';
import { prisma } from '@/services/db/client';
import type { FormResult } from '@/features/settings/actions';

const PICKED_MAX = 200;
const picked = z.array(z.string().min(1).max(64)).min(1).max(PICKED_MAX);
const firstOf = (error: z.ZodError, fallback: string) => (/^[a-z]+\.[\w.]+$/i.test(error.issues[0]?.message ?? '') ? error.issues[0].message : fallback);

function refresh(botId: string): void {
  revalidatePath(`/bots/${botId}`);
}

export async function forgetPreviewAction(botId: string, storage: z.input<typeof storageSchema>): Promise<ForgetPreview | { error: string }> {
  await requireFeature('bots.storage');
  const parsed = storageSchema.safeParse(storage);
  return parsed.success ? forgetPreview(botId, parsed.data) : { error: firstOf(parsed.error, 'bots.storage.error.number') };
}

export async function saveBotStorageAction(botId: string, input: BotStorageForm): Promise<FormResult> {
  const user = await requireFeature('bots.storage');
  const parsed = botStorageSchema.safeParse(input);
  if (!parsed.success) return { error: firstOf(parsed.error, 'bots.storage.error.number') };
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  try {
    await saveBotStorage(botId, parsed.data);
  } catch (error) {
    if (error instanceof StoreProblem) return { error: error.message };
    throw error;
  }
  const { storage, storeId, leaving } = parsed.data;
  const store = storeId ? await prisma.botStore.findUnique({ where: { id: storeId }, select: { name: true } }) : null;
  await audit('bots.storage.saved', { bot: bot.name, ...storageTold(storage), store: store?.name ?? null, ...(bot.storeId && bot.storeId !== storeId ? { leaving } : {}) }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved' };
}

export async function storedSizeAction(botId: string): Promise<{ size: StoreSize } | { error: string }> {
  await requireFeature('bots.storage');
  const bot = await prisma.bot.findUnique({ where: { id: botId }, include: { store: true } });
  if (!bot?.store) return { error: 'bots.stores.error.missing' };
  try {
    return { size: await storedSize(bot.store, botId) };
  } catch (error) {
    if (error instanceof StoreUnreachable) return { error: error.reason };
    throw error;
  }
}

export async function saveStoreAction(botId: string, id: string | null, input: StoreForm): Promise<FormResult & { id?: string }> {
  const user = await requireFeature('bots.storage.databases');
  const parsed = storeFormSchema.safeParse(input);
  if (!parsed.success) return { error: firstOf(parsed.error, 'bots.error.invalid') };
  try {
    const row = await saveStore(id, parsed.data, user.id);
    await audit(id ? 'bots.store.updated' : 'bots.store.created', { store: row.name, kind: row.kind, place: storePlace(parsed.data.config) }, { userId: user.id });
    refresh(botId);
    return { ok: 'bots.stores.saved', id: row.id };
  } catch (error) {
    if (error instanceof StoreProblem) return { error: error.message };
    return { error: 'bots.stores.error.refused', detail: describeError(error) };
  }
}

export async function checkStoreAction(botId: string, id: string): Promise<FormResult> {
  await requireFeature('bots.storage');
  const problem = await checkStore(id);
  refresh(botId);
  if (!problem) return { ok: 'bots.stores.checked' };
  return problem.startsWith('bots.stores.') ? { error: problem } : { error: 'bots.stores.error.refused', detail: problem };
}

export async function deleteStoreAction(botId: string, id: string): Promise<FormResult> {
  const user = await requireFeature('bots.storage.databases');
  const row = await prisma.botStore.findUnique({ where: { id }, select: { name: true, kind: true } });
  let problem: string | null;
  try {
    problem = originOf(id) === 'docker' ? await uninstall() : await deleteStore(id);
  } catch (error) {
    return { error: 'bots.stores.error.refused', detail: describeError(error) };
  }
  if (problem) return { error: problem };
  await audit('bots.store.deleted', { store: row?.name ?? id, kind: row?.kind ?? '' }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.stores.deleted' };
}

export interface StoreInstallView {
  docker: boolean;
  state: InstallState | null;
}

export async function storeInstallAction(): Promise<StoreInstallView> {
  await requireFeature('bots.storage.databases');
  const state = installState();
  return { docker: state !== null || (await dockerReachable()), state };
}

export async function installStoreAction(): Promise<StoreInstallView> {
  const user = await requireFeature('bots.storage.databases');
  if (!(await dockerReachable())) return { docker: false, state: null };
  const state = startInstall(user.id, (problem) => audit(problem ? 'bots.store.installFailed' : 'bots.store.installed', { store: STORE_NAMES.docker, kind: 'clickhouse', ...(problem ? { error: problem } : {}) }, { userId: user.id }));
  return { docker: true, state };
}

export async function olderMessagesAction(botId: string, conversationId: string, before: string): Promise<MessagesShown | { error: string }> {
  await requireFeature('bots.conversations');
  const conversation = await prisma.botConversation.findFirst({ where: { id: conversationId, botId } });
  return conversation ? conversationMessages(conversation, { before: before.slice(0, 200) }) : { error: 'bots.error.conversationMissing' };
}

export async function setConversationsStatusAction(botId: string, ids: string[], status: ConversationStatus): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.reply');
  const parsed = picked.safeParse(ids);
  if (!parsed.success || !(CONVERSATION_STATUSES as readonly string[]).includes(status)) return { error: 'bots.error.invalid' };
  const rows = await prisma.botConversation.findMany({ where: { botId, id: { in: parsed.data }, status: { not: status } }, select: { id: true, status: true } });
  for (const row of rows) {
    await setConversationStatus(row.id, status);
    await appendMessage(row.id, { role: 'note', author: user.name, text: status, meta: { event: 'status', from: row.status, to: status } });
  }
  if (rows.length) await audit('bots.conversation.status', { botId, conversations: rows.length, to: status }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved' };
}

export async function deleteConversationsAction(botId: string, ids: string[]): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.delete');
  const parsed = picked.safeParse(ids);
  if (!parsed.success) return { error: 'bots.error.invalid' };
  const count = await deleteConversations(botId, parsed.data);
  if (!count) return { error: 'bots.error.conversationMissing' };
  await audit('bots.conversation.deleted', { botId, conversations: count }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.conversation.deletedMany' };
}

export async function deletePersonAction(botId: string, conversationId: string, tickets: boolean): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.delete');
  const conversation = await prisma.botConversation.findFirst({ where: { id: conversationId, botId }, select: { contactKey: true } });
  if (!conversation?.contactKey) return { error: 'bots.error.conversationMissing' };
  const removed = await deletePerson(botId, [conversation.contactKey], { tickets });
  await audit('bots.person.deleted', { botId, ...removed }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.person.deleted' };
}
