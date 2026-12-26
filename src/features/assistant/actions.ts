'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MODEL_PATTERN } from '@/core/claude/models';
import { signatureOf } from '@/core/claude/playbook';
import { EFFORTS, ENGINES, OUTPUT_LANGUAGES } from '@/core/claude/prompts';
import { audit } from '@/services/audit/log';
import { requireAccess, requireFeature } from '@/services/auth/guard';
import { startAnalysis } from '@/services/claude/analysis';
import { reusePlaybook, setPlaybookStatus } from '@/services/claude/playbooks';
import { prisma } from '@/services/db/client';
import { ChatUnavailable, createChat, deleteChat } from '@/services/claude/chat';
import type { ConversationSummary } from '@/services/assistant/conversations';
import { SEARCH_LIMIT, conversationsPage } from '@/services/assistant/conversations';
import type { Page } from '@/services/db/cursor';

const listInput = z.object({
  cursor: z.string().max(512).nullable().optional(),
  query: z.string().max(SEARCH_LIMIT * 2).nullable().optional(),
});

export async function listConversationsAction(projectId: string, input: z.input<typeof listInput>): Promise<Page<ConversationSummary>> {
  await requireAccess('assistant', 'view', projectId);
  const parsed = listInput.safeParse(input ?? {});
  if (!parsed.success) return { items: [], next: null };
  return conversationsPage(projectId, { cursor: parsed.data.cursor ?? null, query: parsed.data.query ?? '' });
}

const scopeSchema = z.object({
  resourceId: z.string().nullable().optional(),
  findingId: z.string().nullable().optional(),
  title: z.string().trim().max(120).optional(),
  engine: z.enum(ENGINES).optional(),
});

export async function openChatAction(projectId: string, input: z.input<typeof scopeSchema>): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('assistant.chat', projectId);
  const scope = scopeSchema.parse(input);
  try {
    const chat = await createChat({
      projectId,
      resourceId: scope.resourceId,
      findingId: scope.findingId,
      title: scope.title || '…',
      engine: scope.engine,
      userId: user.id,
    });
    revalidatePath('/p', 'layout');
    return { id: chat.id };
  } catch (error) {
    if (error instanceof ChatUnavailable) return { error: error.message };
    throw error;
  }
}

export async function deleteChatAction(id: string): Promise<void> {
  await requireFeature('assistant.chat', { chat: id });
  await deleteChat(id);
  revalidatePath('/p', 'layout');
}

const analysisInput = z.object({
  findingId: z.string().nullable().optional(),
  resourceId: z.string().nullable().optional(),
  model: z.string().trim().regex(MODEL_PATTERN).nullable().optional(),
  effort: z.enum(EFFORTS).nullable().optional(),
  language: z.enum(OUTPUT_LANGUAGES).nullable().optional(),
});

/** Ask Claude about a finding or a resource, with the model, effort and language picked for this one call. */
export async function startAnalysisAction(projectId: string, input: z.input<typeof analysisInput>): Promise<{ id: string }> {
  const user = await requireFeature('assistant.analyses', projectId);
  const parsed = analysisInput.parse(input);
  const id = await startAnalysis({ projectId, findingId: parsed.findingId, resourceId: parsed.resourceId, userId: user.id, model: parsed.model, effort: parsed.effort, language: parsed.language });
  revalidatePath('/p', 'layout');
  return { id };
}

/** Answer a finding from one of its stored playbooks, the one shown (each language has its own), without a call to Claude. */
export async function reusePlaybookAction(findingId: string, playbookId: string): Promise<{ id: string } | { error: string }> {
  const user = await requireFeature('assistant.playbooks', { finding: findingId }, playbookId ? { playbook: playbookId } : null);
  const finding = await prisma.finding.findUniqueOrThrow({ where: { id: findingId } });
  const playbook = await prisma.playbook.findFirst({
    where: { id: playbookId, projectId: finding.projectId, signature: signatureOf(finding.resourceId, finding.ruleKey), status: { in: ['active', 'approved'] } },
  });
  if (!playbook) return { error: 'playbook.none' };
  const reused = await reusePlaybook(playbook, finding, 'manual', user.id);
  if (!reused) return { error: 'playbook.broken' };
  revalidatePath('/p', 'layout');
  return { id: reused.analysisId };
}

/** Approve a playbook, retire it so the next occurrence goes to Claude again, or bring it back. */
export async function setPlaybookStatusAction(id: string, status: 'active' | 'approved' | 'retired'): Promise<void> {
  const user = await requireFeature('assistant.playbooks', { playbook: id });
  const playbook = await prisma.playbook.findUniqueOrThrow({ where: { id } });
  await setPlaybookStatus(id, z.enum(['active', 'approved', 'retired']).parse(status));
  await audit(`playbook.${status}`, { rule: playbook.ruleKey }, { projectId: playbook.projectId, userId: user.id });
  revalidatePath('/p', 'layout');
}
