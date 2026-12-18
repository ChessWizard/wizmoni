'use server';

import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { describeError } from '@/core/format/errors';
import type { SlackForm } from '@/core/slack/model';
import { slackFormSchema, slackSecretSchema } from '@/core/slack/model';
import { audit } from '@/services/audit/log';
import { requirePermission } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { SlackError, checkTokens } from '@/services/slack/api';
import { botUsingApp, saveBot, tokensFor } from '@/services/slack/bots';
import type { FormResult } from './actions';

function slackDetail(error: unknown): string {
  return error instanceof SlackError ? error.code : describeError(error);
}

async function knownProjects(ids: readonly string[]): Promise<boolean> {
  const found = await prisma.project.count({ where: { id: { in: [...ids] } } });
  return found === new Set(ids).size;
}

async function knownUsers(ids: readonly string[]): Promise<boolean> {
  if (!ids.length) return true;
  const found = await prisma.user.count({ where: { id: { in: [...ids] } } });
  return found === new Set(ids).size;
}

export async function saveSlackBotAction(id: string | null, input: SlackForm): Promise<FormResult & { id?: string }> {
  const user = await requirePermission('admin');
  const parsed = slackFormSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message.startsWith('slack.') ? parsed.error.issues[0].message : 'slack.error.invalid' };
  const form = parsed.data;
  if (!(await knownProjects(form.config.projectIds))) return { error: 'slack.error.projects' };
  if (!(await knownUsers(form.config.userIds))) return { error: 'slack.error.users' };
  const tokens = await tokensFor(id, { botToken: form.botToken, appToken: form.appToken });
  if (!tokens) return { error: 'slack.error.tokens' };
  const secret = slackSecretSchema.safeParse(tokens);
  if (!secret.success) return { error: secret.error.issues[0]?.message ?? 'slack.error.tokens' };
  let identity: Awaited<ReturnType<typeof checkTokens>> | null = null;
  if (form.botToken || form.appToken || !id) {
    try {
      identity = await checkTokens(secret.data.botToken, secret.data.appToken);
    } catch (error) {
      return { error: 'slack.error.check', detail: slackDetail(error) };
    }
  }
  if (identity) {
    const taken = await botUsingApp(identity, id);
    if (taken) return { error: 'slack.error.sameApp', detail: taken };
  }
  try {
    const saved = await saveBot({ id, name: form.name, enabled: form.enabled, config: form.config, botToken: secret.data.botToken, appToken: secret.data.appToken, identity, actorId: user.id });
    await audit(
      id ? 'slack.bot.updated' : 'slack.bot.created',
      { bot: saved.name, enabled: saved.enabled, projects: saved.config.projectIds.length, access: saved.config.access, scopes: saved.config.scopes, model: saved.config.model, role: Boolean(saved.config.purpose), tokensChanged: Boolean(form.botToken || form.appToken) },
      { userId: user.id },
    );
    revalidatePath('/settings');
    return { ok: 'form.saved', detail: identity?.teamName || undefined, id: saved.id };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return { error: 'slack.error.nameTaken' };
    if (error instanceof Error && error.message.startsWith('slack.')) return { error: error.message };
    throw error;
  }
}

export async function testSlackBotAction(id: string | null, input: { botToken: string; appToken: string }): Promise<FormResult> {
  await requirePermission('admin');
  const tokens = await tokensFor(id, { botToken: input.botToken.trim(), appToken: input.appToken.trim() });
  if (!tokens) return { error: 'slack.error.tokens' };
  const secret = slackSecretSchema.safeParse(tokens);
  if (!secret.success) return { error: secret.error.issues[0]?.message ?? 'slack.error.tokens' };
  try {
    const identity = await checkTokens(secret.data.botToken, secret.data.appToken);
    return { ok: 'slack.test.ok', detail: identity.teamName };
  } catch (error) {
    return { error: 'slack.error.check', detail: slackDetail(error) };
  }
}

export async function deleteSlackBotAction(id: string): Promise<FormResult> {
  const user = await requirePermission('admin');
  const row = await prisma.slackBot.findUnique({ where: { id }, select: { name: true } });
  if (!row) return { error: 'slack.error.missing' };
  await prisma.slackBot.delete({ where: { id } });
  await audit('slack.bot.deleted', { bot: row.name }, { userId: user.id });
  revalidatePath('/settings');
  return { ok: 'slack.deleted' };
}
