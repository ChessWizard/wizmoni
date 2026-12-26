'use server';

import { z } from 'zod';
import { allows } from '@/core/auth/claims';
import { MAX_BOT_PROJECTS } from '@/core/bots/model';
import { BOT_PARTS, EXPORT_FEATURE, writeBotFile, writtenKeys } from '@/core/bots/transfer';
import type { BotPart } from '@/core/bots/transfer';
import { audit } from '@/services/audit/log';
import { holdsPermission } from '@/services/auth/claims';
import { requireFeature } from '@/services/auth/guard';
import type { ImportPlan } from '@/services/bots/transfer';
import { exportBot, importPlan } from '@/services/bots/transfer';
import { prisma } from '@/services/db/client';

const partsSchema = z.array(z.enum(BOT_PARTS)).max(BOT_PARTS.length);

export async function exportBotAction(botId: string, input: readonly BotPart[]): Promise<{ name: string; text: string; written: { flow: string; step: string }[] } | { error: string }> {
  const user = await requireFeature('bots.transfer');
  const parsed = partsSchema.safeParse(input);
  if (!parsed.success) return { error: 'bots.error.invalid' };
  const parts = BOT_PARTS.filter((part) => parsed.data.includes(part) && allows(user.access, EXPORT_FEATURE[part]));
  const file = await exportBot(String(botId), parts);
  if (!file) return { error: 'bots.error.missing' };
  await audit('bots.exported', { bot: file.bot.name, parts }, { userId: user.id });
  return { name: file.bot.name, text: writeBotFile(file), written: writtenKeys(file.flows) };
}

const planSchema = z.object({
  name: z.string().trim().min(1).max(200),
  projects: z.array(z.object({ slug: z.string().max(64), name: z.string().max(200) })).max(MAX_BOT_PROJECTS),
});

export async function importPlanAction(input: z.input<typeof planSchema>): Promise<(ImportPlan & { mayGrant: boolean }) | { error: string }> {
  const user = await requireFeature(['bots.manage', 'bots.transfer']);
  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return { error: 'bots.error.invalid' };
  const mayGrant = await holdsPermission(user, 'admin');
  const projects = mayGrant ? await prisma.project.findMany({ orderBy: { name: 'asc' }, select: { id: true, slug: true, name: true } }) : [];
  return { ...(await importPlan(parsed.data.name, parsed.data.projects, projects)), mayGrant };
}
