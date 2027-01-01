'use server';

import type { BotChannel } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { ProblemCode } from '@/core/api/problems';
import { ApiProblem } from '@/core/api/problems';
import { templateStepSchema } from '@/core/botflow/model';
import { FILE_WITHOUT_WORDS } from '@/core/bots/files';
import type { BotDesign } from '@/core/bots/design';
import { DESIGN_AREAS, MAX_DESIGNED_ENTRIES, botDesignSchema } from '@/core/bots/design';
import type { BotDraft } from '@/core/bots/draft';
import { MAX_DRAFT_TURNS, botDraftSchema } from '@/core/bots/draft';
import { BOT_LIMIT_RANGE } from '@/core/bots/limits';
import type { BotForm, ConversationStatus, Grant, KnowledgeInput } from '@/core/bots/model';
import { BOT_NAME_MAX, BOT_PROVIDERS, CONVERSATION_STATUSES, botFormSchema, effectiveAccess, finalReply, grantProblem, grantsSchema, knowledgeKey, knowledgeSchema } from '@/core/bots/model';
import { toldFailure } from '@/core/claude/attempts';
import { TEXT_TOO_LONG, claudeQuestion, claudeText } from '@/core/claude/text';
import { describeError } from '@/core/format/errors';
import { fileIdsSchema, withRequestFiles } from '@/services/files/request';
import { claimFiles, engineFiles } from '@/services/files/store';
import type { MeetSettingsInput } from '@/core/meet/model';
import { attendeeBase, meetSecretProblem, meetSecretSchema, meetSettingsProblem, meetSettingsSchema } from '@/core/meet/model';
import type { SlackSettingsInput } from '@/core/slack/model';
import { slackSecretSchema, slackSettingsProblem, slackSettingsSchema, slackStoredSchema } from '@/core/slack/model';
import type { WebSettingsInput } from '@/core/webchat/model';
import { webSecretSchema, webSettingsProblem, webSettingsSchema } from '@/core/webchat/model';
import type { ListProblem } from '@/core/whatsapp/accounts';
import type { WhatsAppSettingsInput, WhatsAppVia } from '@/core/whatsapp/model';
import { DEFAULT_GRAPH_VERSION, contactId, gatewaySecretSchema, numberKey, phoneDigits, whatsappSecretSchema, whatsappSettingsProblem, whatsappSettingsSchema, whatsappStoredSchema } from '@/core/whatsapp/model';
import { teamTemplate } from '@/core/whatsapp/template-step';
import { sendable } from '@/core/whatsapp/templates';
import { forgetSites } from '@/services/api/sites';
import { audit } from '@/services/audit/log';
import { holdsPermission, projectAccesses } from '@/services/auth/claims';
import { requirePermission, requireFeature } from '@/services/auth/guard';
import type { AnswerMeta } from '@/services/bots/answer';
import { answerAsBot } from '@/services/bots/answer';
import { designBot, draftBot } from '@/services/bots/designer';
import { recordSourceUses } from '@/services/bots/source-log';
import { channelById, channelSecret, channelSettings, channelTaken, deleteChannel, saveChannel, setChannelEnabled } from '@/services/bots/channels';
import { appendMessage, setConversationStatus } from '@/services/bots/conversations';
import { listConversations } from '@/services/bots/conversation-reads';
import { deleteConversations, leaveStores } from '@/services/bots/storage';
import type { Unread } from '@/services/bots/stores/read';
import type { ConversationListItem } from '@/services/bots/conversation-reads';
import { KnowledgeLimit, botById, botGrants, botKnowledge, botNameTaken, createBot, deleteBot, deleteKnowledge, duplicateBot, moveKnowledge, saveGrants, saveKnowledge, setBotEnabled, updateBot } from '@/services/bots/repo';
import type { HistoryTurn } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { GCP_CREDENTIAL_KINDS } from '@/services/gcp/auth';
import { getLocale } from '@/services/panel/locale';
import { meetClient, meetDetail } from '@/services/meet/api';
import { SlackError, checkTokens } from '@/services/slack/api';
import type { TemplateAccess } from '@/services/whatsapp/api';
import { newVerifyToken, whatsappClient } from '@/services/whatsapp/api';
import { checkGatewayKey, gatewayAuthError } from '@/services/whatsapp/gateway';
import { TemplateListError, forgetTemplates, listTemplates } from '@/services/whatsapp/templates';
import type { FormResult } from '@/features/settings/actions';
import { REPLY_MAX, deliverTeamReply, deliverTeamTemplate, moveConversation } from './reply';
import { sendFailure } from './whatsapp/flows';
import { sendOutgoing } from './whatsapp/send';

type Saved = FormResult & { id?: string };

function firstIssue(error: z.ZodError, prefix: string, fallback: string): string {
  const message = error.issues[0]?.message ?? '';
  return message === TEXT_TOO_LONG || message.startsWith(prefix) ? message : fallback;
}

function refresh(botId?: string): void {
  forgetSites();
  revalidatePath('/bots');
  if (botId) revalidatePath(`/bots/${botId}`);
}

function uniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function checkGrants(audience: 'internal' | 'external', grants: readonly Grant[]): Promise<string | null> {
  const problem = grantProblem(audience, grants);
  if (problem) return problem;
  const ids = [...new Set(grants.map((grant) => grant.projectId))];
  if (ids.length && (await prisma.project.count({ where: { id: { in: ids } } })) !== ids.length) return 'bots.error.projectMissing';
  for (const grant of grants) {
    if (!grant.resources.length) continue;
    const wanted = [...new Set(grant.resources)];
    const found = await prisma.resource.count({ where: { projectId: grant.projectId, id: { in: wanted } } });
    if (found !== wanted.length) return 'bots.error.resourceMissing';
  }
  return null;
}

const newKnowledgeSchema = z.array(knowledgeSchema.omit({ enabled: true })).max(MAX_DESIGNED_ENTRIES);

export async function saveBotAction(id: string | null, input: BotForm, grants: Grant[] = [], knowledge: { title: string; content: string }[] = []): Promise<Saved> {
  const user = await requireFeature('bots.manage');
  const parsed = botFormSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  const form = parsed.data;
  if (await botNameTaken(form.name, id)) return { error: 'bots.error.nameTaken' };
  try {
    if (id) {
      const existing = await botById(id);
      if (!existing) return { error: 'bots.error.missing' };
      if (form.audience === 'internal') {
        const numbers = await prisma.botChannel.findMany({ where: { botId: id, provider: 'whatsapp' } });
        if (numbers.some((channel) => channelSettings(channel, whatsappStoredSchema)?.contacts === 'anyone')) return { error: 'whatsapp.error.internalOpen' };
        const sites = await prisma.botChannel.findMany({ where: { botId: id, provider: 'web' } });
        if (sites.some((channel) => channelSettings(channel, webSettingsSchema)?.visitors === 'anyone')) return { error: 'web.error.internalOpen' };
      }
      const saved = await updateBot(id, form);
      await audit('bots.updated', { bot: saved.name, purpose: saved.purpose, audience: saved.audience, enabled: saved.enabled, actions: saved.config.actions, model: saved.config.model }, { userId: user.id });
      refresh(id);
      return { ok: 'form.saved', id };
    }
    const checked = grantsSchema.safeParse(grants);
    if (!checked.success) return { error: firstIssue(checked.error, 'bots.', 'bots.error.invalid') };
    const entries = newKnowledgeSchema.safeParse(knowledge);
    if (!entries.success) return { error: firstIssue(entries.error, 'bots.', 'bots.error.invalid') };
    if (checked.data.length && !(await holdsPermission(user, 'admin'))) return { error: 'bots.error.grantsAdmin' };
    const problem = await checkGrants(form.audience, checked.data);
    if (problem) return { error: problem };
    const known = entries.data.filter((entry, index) => entries.data.findIndex((other) => knowledgeKey(other.title) === knowledgeKey(entry.title)) === index);
    const saved = await createBot(form, checked.data, user.id, known);
    await audit('bots.created', { bot: saved.name, purpose: saved.purpose, audience: saved.audience, projects: checked.data.length, knowledge: known.length }, { userId: user.id });
    refresh(saved.id);
    return { ok: 'bots.created', id: saved.id };
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'bots.error.nameTaken' };
    if (error instanceof KnowledgeLimit) return { error: error.message };
    throw error;
  }
}

export async function setBotEnabledAction(id: string, enabled: boolean): Promise<FormResult> {
  const user = await requireFeature('bots.manage');
  const bot = await botById(id);
  if (!bot) return { error: 'bots.error.missing' };
  await setBotEnabled(id, enabled);
  await audit(enabled ? 'bots.enabled' : 'bots.disabled', { bot: bot.name }, { userId: user.id });
  refresh(id);
  return { ok: enabled ? 'bots.enabledNow' : 'bots.disabledNow' };
}

export async function duplicateBotAction(id: string, name: string): Promise<Saved> {
  const user = await requireFeature('bots.manage');
  const wanted = name.trim().slice(0, BOT_NAME_MAX);
  if (!wanted) return { error: 'bots.error.name' };
  if (await botNameTaken(wanted, null)) return { error: 'bots.error.nameTaken' };
  try {
    const saved = await duplicateBot(id, wanted, user.id);
    await audit('bots.duplicated', { bot: saved.name, from: id }, { userId: user.id });
    refresh(saved.id);
    return { ok: 'bots.duplicated', id: saved.id };
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'bots.error.nameTaken' };
    if (error instanceof Error && error.message.startsWith('bots.')) return { error: error.message };
    throw error;
  }
}

export async function deleteBotAction(id: string, copies: 'delete' | 'leave' = 'leave'): Promise<FormResult> {
  const user = await requireFeature('bots.manage');
  const bot = await botById(id);
  if (!bot) return { error: 'bots.error.missing' };
  await leaveStores(id, copies);
  await deleteBot(id);
  await audit('bots.deleted', { bot: bot.name, ...(bot.storeId ? { copies } : {}) }, { userId: user.id });
  refresh();
  return { ok: 'bots.deleted' };
}

export async function saveGrantsAction(botId: string, grants: Grant[]): Promise<FormResult> {
  const user = await requirePermission('admin');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = grantsSchema.safeParse(grants);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  const problem = await checkGrants(bot.audience, parsed.data);
  if (problem) return { error: problem };
  const granted = new Set(parsed.data.map((grant) => grant.projectId));
  const channels = await prisma.botChannel.findMany({ where: { botId, provider: { in: [...BOT_PROVIDERS] } } });
  const projectOf: Record<string, (channel: BotChannel) => string | null | undefined> = {
    whatsapp: (channel) => channelSettings(channel, whatsappStoredSchema)?.defaultProjectId,
    meet: (channel) => channelSettings(channel, meetSettingsSchema)?.defaultProjectId,
    web: (channel) => channelSettings(channel, webSettingsSchema)?.defaultProjectId,
  };
  for (const channel of channels) {
    if (channel.provider === 'slack') {
      const settings = channelSettings(channel, slackStoredSchema);
      if (settings && slackSettingsProblem(settings, granted)) return { error: 'bots.error.channelProjects' };
    } else {
      const project = projectOf[channel.provider]?.(channel);
      if (project && !granted.has(project)) return { error: 'bots.error.channelProjects' };
    }
  }
  await saveGrants(botId, parsed.data);
  await audit('bots.access', { bot: bot.name, projects: parsed.data.map((grant) => ({ projectId: grant.projectId, scopes: grant.scopes, resources: grant.resources.length })) }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved' };
}

const designRequestSchema = z.object({
  prompt: claudeQuestion().default(''),
  reference: claudeText().default(''),
  files: fileIdsSchema,
  areas: z.array(z.enum(DESIGN_AREAS)).min(1, 'bots.design.error.areas').max(DESIGN_AREAS.length),
});

export async function designBotAction(botId: string, input: unknown): Promise<{ design: BotDesign; model: string } | { error: string }> {
  const user = await requireFeature('bots.claude');
  const parsed = designRequestSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  if (!parsed.data.prompt && !parsed.data.reference.trim() && !parsed.data.files.length) return { error: 'bots.design.error.empty' };
  const areas = DESIGN_AREAS.filter((area) => parsed.data.areas.includes(area));
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'bots', projectId: null }, (files) => designBot({ botId, userId: user.id, prompt: parsed.data.prompt, reference: parsed.data.reference, areas, files })).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in result) return { error: result.error };
  await audit('bots.designed', { bot: result.current.name, areas, knowledge: result.design.knowledge.length, model: result.model }, { userId: user.id });
  return { design: result.design, model: result.model };
}

const draftRequestSchema = designRequestSchema.omit({ areas: true }).extend({
  earlier: z.array(claudeText()).max(MAX_DRAFT_TURNS).default([]),
  current: botDraftSchema.nullable().default(null),
});

export async function draftBotAction(input: unknown): Promise<{ draft: BotDraft; model: string } | { error: string }> {
  const user = await requireFeature('bots.claude');
  const parsed = draftRequestSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  if (!parsed.data.prompt && !parsed.data.reference.trim() && !parsed.data.files.length) return { error: 'bots.design.error.empty' };
  const withProjects = await holdsPermission(user, 'admin');
  const result = await withRequestFiles(parsed.data.files, { ownerId: user.id, place: 'bots', projectId: null }, (files) => draftBot({ ...parsed.data, userId: user.id, withProjects, fallbackName: 'Bot', files })).catch((error: unknown) => ({ error: toldFailure(error) }));
  if ('error' in result) return { error: result.error };
  await audit('bots.drafted', { name: result.draft.name, audience: result.draft.audience, projects: result.draft.projects.length, knowledge: result.draft.knowledge.length, revision: parsed.data.current !== null, model: result.model }, { userId: user.id });
  return result;
}

const designFieldsSchema = botDesignSchema.omit({ summary: true, knowledge: true }).partial();
const applyDesignSchema = z.object({
  fields: designFieldsSchema,
  knowledge: newKnowledgeSchema.default([]),
});

export async function applyBotDesignAction(botId: string, input: unknown): Promise<FormResult & { fields?: number; knowledge?: number }> {
  const user = await requireFeature('bots.claude');
  const parsed = applyDesignSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const { description, ...config } = parsed.data.fields;
  const fields = Object.keys(parsed.data.fields);
  if (!fields.length && !parsed.data.knowledge.length) return { error: 'bots.design.error.nothing' };
  const form = botFormSchema.safeParse({ name: bot.name, description: description ?? bot.description, purpose: bot.purpose, audience: bot.audience, enabled: bot.enabled, config: { ...bot.config, ...config } });
  if (!form.success) return { error: firstIssue(form.error, 'bots.', 'bots.error.invalid') };
  const taken = new Set((await botKnowledge(botId)).map((entry) => knowledgeKey(entry.title)));
  const entries = parsed.data.knowledge.filter((entry) => {
    const key = knowledgeKey(entry.title);
    if (taken.has(key)) return false;
    taken.add(key);
    return true;
  });
  let added = 0;
  let changed = 0;
  try {
    if (fields.length) await updateBot(botId, form.data);
    changed = fields.length;
    for (const entry of entries) {
      await saveKnowledge(botId, null, { ...entry, enabled: true });
      added += 1;
    }
  } catch (error) {
    if (!(error instanceof KnowledgeLimit)) throw error;
    if (changed) await audit('bots.design.applied', { bot: bot.name, fields, knowledge: added }, { userId: user.id });
    refresh(botId);
    return { error: error.message, fields: changed, knowledge: added };
  }
  await audit('bots.design.applied', { bot: bot.name, fields, knowledge: added }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.design.applied', fields: fields.length, knowledge: added };
}

export async function saveKnowledgeAction(botId: string, id: string | null, input: KnowledgeInput): Promise<Saved> {
  const user = await requireFeature('bots.knowledge');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const parsed = knowledgeSchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  try {
    const saved = await saveKnowledge(botId, id, parsed.data);
    await audit(id ? 'bots.knowledge.updated' : 'bots.knowledge.added', { bot: bot.name, title: saved.title, characters: saved.content.length }, { userId: user.id });
    refresh(botId);
    return { ok: 'form.saved', id: saved.id };
  } catch (error) {
    if (error instanceof KnowledgeLimit) return { error: error.message };
    throw error;
  }
}

export async function deleteKnowledgeAction(botId: string, id: string): Promise<FormResult> {
  const user = await requireFeature('bots.knowledge');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  if (!(await deleteKnowledge(botId, id))) return { error: 'bots.error.knowledgeMissing' };
  await audit('bots.knowledge.deleted', { bot: bot.name, entry: id }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.knowledge.deleted' };
}

export async function moveKnowledgeAction(botId: string, id: string, direction: -1 | 1): Promise<FormResult> {
  await requireFeature('bots.knowledge');
  await moveKnowledge(botId, id, direction === -1 ? -1 : 1);
  refresh(botId);
  return { ok: 'form.saved' };
}

function slackDetail(error: unknown): string {
  return error instanceof SlackError ? error.code : describeError(error);
}

async function slackTokens(channelId: string | null, botId: string, input: { botToken: string; appToken: string }): Promise<{ botToken: string; appToken: string } | null> {
  const stored = channelId ? await channelById(channelId) : null;
  const previous = stored && stored.botId === botId ? channelSecret(stored, slackSecretSchema) : null;
  const botToken = input.botToken.trim() || previous?.botToken || '';
  const appToken = input.appToken.trim() || previous?.appToken || '';
  return botToken && appToken ? { botToken, appToken } : null;
}

export async function saveSlackChannelAction(botId: string, channelId: string | null, input: { enabled: boolean; settings: SlackSettingsInput; botToken: string; appToken: string }): Promise<Saved> {
  const user = await requireFeature('bots.channels');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const stored = channelId ? await channelById(channelId) : null;
  if (channelId && (!stored || stored.botId !== botId || stored.provider !== 'slack')) return { error: 'bots.error.channelMissing' };
  const parsed = slackSettingsSchema.safeParse(input.settings);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'slack.', 'slack.error.invalid') };
  const settings = parsed.data;
  const granted = new Set((await botGrants(botId)).map((grant) => grant.projectId));
  const problem = slackSettingsProblem(settings, granted);
  if (problem) return { error: problem };
  if (settings.userIds.length && (await prisma.user.count({ where: { id: { in: settings.userIds } } })) !== new Set(settings.userIds).size) return { error: 'slack.error.users' };
  const tokens = await slackTokens(channelId, botId, input);
  if (!tokens) return { error: 'slack.error.tokens' };
  const secret = slackSecretSchema.safeParse(tokens);
  if (!secret.success) return { error: secret.error.issues[0]?.message ?? 'slack.error.tokens' };
  const previous = stored ? channelSettings(stored, slackStoredSchema) : null;
  let identity: { teamId: string; teamName: string; botUserId: string } | null = previous?.teamId ? { teamId: previous.teamId, teamName: previous.teamName, botUserId: previous.botUserId } : null;
  if (input.botToken.trim() || input.appToken.trim() || !identity) {
    try {
      const checked = await checkTokens(secret.data.botToken, secret.data.appToken);
      identity = { teamId: checked.teamId, teamName: checked.teamName, botUserId: checked.botUserId };
    } catch (error) {
      return { error: 'slack.error.check', detail: slackDetail(error) };
    }
  }
  const externalId = `${identity.teamId}:${identity.botUserId}`;
  const taken = await channelTaken('slack', externalId, channelId);
  if (taken) return { error: 'slack.error.sameApp', detail: taken };
  try {
    const saved = await saveChannel({ id: channelId, botId, provider: 'slack', enabled: input.enabled, config: { ...settings, ...identity }, secret: secret.data, externalId });
    await audit(channelId ? 'bots.channel.updated' : 'bots.channel.added', { bot: bot.name, provider: 'slack', workspace: identity.teamName, askers: settings.askers, channels: settings.channels.length, tokensChanged: Boolean(input.botToken.trim() || input.appToken.trim()) }, { userId: user.id });
    refresh(botId);
    return { ok: 'form.saved', detail: identity.teamName || undefined, id: saved.id };
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'slack.error.sameApp' };
    if (error instanceof Error && error.message.startsWith('bots.')) return { error: error.message };
    throw error;
  }
}

export async function testSlackChannelAction(botId: string, channelId: string | null, input: { botToken: string; appToken: string }): Promise<FormResult> {
  await requireFeature('bots.channels');
  const tokens = await slackTokens(channelId, botId, input);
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

async function whatsappSecret(channelId: string | null, botId: string, input: { accessToken: string; appSecret: string }) {
  const stored = channelId ? await channelById(channelId) : null;
  const previous = stored && stored.botId === botId && stored.provider === 'whatsapp' ? channelSecret(stored, whatsappSecretSchema) : null;
  return whatsappSecretSchema.safeParse({
    accessToken: input.accessToken.trim() || previous?.accessToken || '',
    appSecret: input.appSecret.trim() || previous?.appSecret || '',
    verifyToken: previous?.verifyToken ?? newVerifyToken(),
  });
}

async function gatewaySecret(channelId: string | null, botId: string, input: { apiKey: string; templateToken: string | null }) {
  const stored = channelId ? await channelById(channelId) : null;
  const previous = stored && stored.botId === botId && stored.provider === 'whatsapp' ? channelSecret(stored, gatewaySecretSchema) : null;
  return gatewaySecretSchema.safeParse({
    apiKey: input.apiKey.trim() || previous?.apiKey || '',
    webhookSecret: previous?.webhookSecret ?? newVerifyToken(),
    templateToken: input.templateToken === null ? '' : input.templateToken.trim() || previous?.templateToken || '',
  });
}

export type TemplatesRead = { count: number } | { problem: ListProblem; detail: string };

async function templatesRead(access: Omit<TemplateAccess, 'channelId'>): Promise<TemplatesRead | null> {
  if (!access.token) return null;
  const draft = `test:${newVerifyToken()}`;
  try {
    const { templates } = await listTemplates({ ...access, channelId: draft }, { maxAge: 0 });
    return { count: templates.filter(sendable).length };
  } catch (error) {
    return error instanceof TemplateListError ? { problem: error.problem, detail: error.detail } : { problem: 'failed', detail: describeError(error) };
  } finally {
    forgetTemplates(draft);
  }
}

function readWhatsAppSettings(input: WhatsAppSettingsInput) {
  return whatsappSettingsSchema.safeParse({ ...input, allowList: [...new Set((input.allowList ?? []).map(contactId).filter(Boolean))] });
}

export interface WhatsAppChannelInput {
  enabled: boolean;
  settings: WhatsAppSettingsInput;
  accessToken?: string;
  appSecret?: string;
  apiKey?: string;
  templateToken?: string | null;
}

export async function saveWhatsAppChannelAction(botId: string, channelId: string | null, input: WhatsAppChannelInput): Promise<Saved> {
  const user = await requireFeature('bots.channels');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const stored = channelId ? await channelById(channelId) : null;
  if (channelId && (!stored || stored.botId !== botId || stored.provider !== 'whatsapp')) return { error: 'bots.error.channelMissing' };
  const previous = stored ? channelSettings(stored, whatsappStoredSchema) : null;
  const parsed = readWhatsAppSettings({ ...input.settings, via: previous?.via ?? input.settings.via ?? 'meta' });
  if (!parsed.success) return { error: firstIssue(parsed.error, 'whatsapp.', 'whatsapp.error.invalid') };
  const settings = parsed.data.via === 'gateway' ? { ...parsed.data, phoneNumberId: '', graphVersion: DEFAULT_GRAPH_VERSION } : { ...parsed.data, phone: '' };
  const granted = new Set((await botGrants(botId)).map((grant) => grant.projectId));
  const problem = whatsappSettingsProblem(settings, bot.audience, granted);
  if (problem) return { error: problem };
  const accessToken = input.accessToken ?? '';
  const appSecret = input.appSecret ?? '';
  const apiKey = input.apiKey ?? '';
  const templateToken = input.templateToken === undefined ? '' : input.templateToken;
  let secret: object;
  let identity: { displayPhone: string; verifiedName: string };
  let externalId: string;
  let warning: string | null = null;
  if (settings.via === 'gateway') {
    const parsedSecret = await gatewaySecret(channelId, botId, { apiKey, templateToken });
    if (!parsedSecret.success) return { error: firstIssue(parsedSecret.error, 'whatsapp.', 'whatsapp.error.secrets') };
    if (!previous || previous.phone !== settings.phone || apiKey.trim()) {
      try {
        await checkGatewayKey(parsedSecret.data.apiKey, settings.phone);
      } catch (error) {
        if (gatewayAuthError(error)) return { error: 'whatsapp.gateway.error.key', detail: sendFailure(error) };
        warning = sendFailure(error);
      }
    }
    secret = parsedSecret.data;
    identity = { displayPhone: '', verifiedName: '' };
    externalId = `gateway:${settings.phone}`;
  } else {
    const parsedSecret = await whatsappSecret(channelId, botId, { accessToken, appSecret });
    if (!parsedSecret.success) return { error: firstIssue(parsedSecret.error, 'whatsapp.', 'whatsapp.error.secrets') };
    const unchanged = previous && previous.phoneNumberId === settings.phoneNumberId && previous.graphVersion === settings.graphVersion && !accessToken.trim();
    let known = unchanged ? { displayPhone: previous.displayPhone, verifiedName: previous.verifiedName } : null;
    if (!known) {
      try {
        known = await whatsappClient({ token: parsedSecret.data.accessToken, version: settings.graphVersion, phoneNumberId: settings.phoneNumberId }).phoneNumber();
      } catch (error) {
        return { error: 'whatsapp.error.check', detail: sendFailure(error) };
      }
    }
    secret = parsedSecret.data;
    identity = known;
    externalId = settings.phoneNumberId;
  }
  const taken = await channelTaken('whatsapp', externalId, channelId);
  if (taken) return { error: 'whatsapp.error.sameNumber', detail: taken };
  try {
    const waba = previous && numberKey(previous) === numberKey(settings) ? previous.waba : '';
    const saved = await saveChannel({ id: channelId, botId, provider: 'whatsapp', enabled: input.enabled, config: { ...settings, ...identity, waba }, secret, externalId });
    forgetTemplates(saved.id);
    const number = settings.via === 'gateway' ? `+${settings.phone}` : identity.displayPhone;
    await audit(
      channelId ? 'bots.channel.updated' : 'bots.channel.added',
      { bot: bot.name, provider: 'whatsapp', via: settings.via, number, contacts: settings.contacts, allowList: settings.allowList.length, secretsChanged: Boolean(accessToken.trim() || appSecret.trim() || apiKey.trim() || templateToken === null || templateToken.trim()) },
      { userId: user.id },
    );
    refresh(botId);
    if (warning) return { ok: 'whatsapp.gateway.savedWarning', detail: warning, id: saved.id };
    return { ok: 'form.saved', detail: [identity.verifiedName, number].filter(Boolean).join(' · ') || undefined, id: saved.id };
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'whatsapp.error.sameNumber' };
    if (error instanceof Error && error.message.startsWith('bots.')) return { error: error.message };
    throw error;
  }
}

export type WhatsAppTest = Exclude<FormResult, undefined> & { templates?: TemplatesRead | null };

export async function testWhatsAppChannelAction(
  botId: string,
  channelId: string | null,
  input: { via?: WhatsAppVia; phoneNumberId?: string; graphVersion?: string; accessToken?: string; phone?: string; apiKey?: string; wabaId?: string; templateToken?: string | null },
): Promise<WhatsAppTest> {
  await requireFeature('bots.channels');
  const account = whatsappSettingsSchema.shape.wabaId.safeParse(input.wabaId ?? '');
  if (!account.success) return { error: 'whatsapp.error.wabaId' };
  if (input.via === 'gateway') {
    const phone = phoneDigits(input.phone ?? '');
    if (!/^[1-9]\d{7,14}$/.test(phone)) return { error: 'whatsapp.error.phone' };
    const secret = await gatewaySecret(channelId, botId, { apiKey: input.apiKey ?? '', templateToken: input.templateToken === undefined ? '' : input.templateToken });
    if (!secret.success) return { error: firstIssue(secret.error, 'whatsapp.', 'whatsapp.error.secrets') };
    try {
      await checkGatewayKey(secret.data.apiKey, phone);
      return { ok: 'whatsapp.gateway.test.ok', templates: await templatesRead({ token: secret.data.templateToken, version: DEFAULT_GRAPH_VERSION, wabaId: account.data, phoneNumberId: '', phone }) };
    } catch (error) {
      return { error: gatewayAuthError(error) ? 'whatsapp.gateway.error.key' : 'whatsapp.gateway.error.check', detail: sendFailure(error) };
    }
  }
  const parsed = whatsappSettingsSchema.pick({ phoneNumberId: true, graphVersion: true }).safeParse({ phoneNumberId: input.phoneNumberId ?? '', graphVersion: input.graphVersion || undefined });
  if (!parsed.success) return { error: firstIssue(parsed.error, 'whatsapp.', 'whatsapp.error.invalid') };
  if (!parsed.data.phoneNumberId) return { error: 'whatsapp.error.phoneNumberId' };
  const secret = await whatsappSecret(channelId, botId, { accessToken: input.accessToken ?? '', appSecret: 'x'.repeat(16) });
  if (!secret.success) return { error: firstIssue(secret.error, 'whatsapp.', 'whatsapp.error.secrets') };
  try {
    const access = { token: secret.data.accessToken, version: parsed.data.graphVersion, phoneNumberId: parsed.data.phoneNumberId };
    const number = await whatsappClient(access).phoneNumber();
    return { ok: 'whatsapp.test.ok', detail: [number.verifiedName, number.displayPhone].filter(Boolean).join(' · ') || undefined, templates: await templatesRead({ ...access, wabaId: account.data, phone: '' }) };
  } catch (error) {
    return { error: 'whatsapp.error.check', detail: sendFailure(error) };
  }
}

async function meetSecret(channelId: string | null, botId: string, input: { apiKey: string; webhookSecret: string; statusSecret: string }) {
  const stored = channelId ? await channelById(channelId) : null;
  const previous = stored && stored.botId === botId && stored.provider === 'meet' ? channelSecret(stored, meetSecretSchema) : null;
  return meetSecretSchema.safeParse({
    apiKey: input.apiKey.trim() || previous?.apiKey || '',
    webhookSecret: input.webhookSecret.trim() || previous?.webhookSecret || '',
    statusSecret: input.statusSecret.trim() || previous?.statusSecret || '',
  });
}

function readMeetSettings(input: MeetSettingsInput) {
  const parsed = meetSettingsSchema.safeParse({ ...input, wakeWords: [...new Set((input.wakeWords ?? []).map((word) => word.trim()).filter(Boolean))] });
  if (!parsed.success) return parsed;
  const settings = parsed.data;
  return { success: true as const, data: { ...settings, baseUrl: settings.backend === 'attendee' ? (attendeeBase(settings.baseUrl) ?? settings.baseUrl) : '', ttsCredentialId: settings.backend === 'recall' ? settings.ttsCredentialId : null } };
}

export async function saveMeetChannelAction(botId: string, channelId: string | null, input: { enabled: boolean; settings: MeetSettingsInput; apiKey: string; webhookSecret: string; statusSecret: string }): Promise<Saved> {
  const user = await requireFeature('bots.channels');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const stored = channelId ? await channelById(channelId) : null;
  if (channelId && (!stored || stored.botId !== botId || stored.provider !== 'meet')) return { error: 'bots.error.channelMissing' };
  const parsed = readMeetSettings(input.settings);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'meet.', 'meet.error.invalid') };
  const settings = parsed.data;
  const granted = new Set((await botGrants(botId)).map((grant) => grant.projectId));
  const problem = meetSettingsProblem(settings, granted);
  if (problem) return { error: problem };
  if (settings.ttsCredentialId && !(await prisma.credential.count({ where: { id: settings.ttsCredentialId, kind: { in: [...GCP_CREDENTIAL_KINDS] } } }))) return { error: 'meet.error.voiceCredential' };
  const secret = await meetSecret(channelId, botId, input);
  if (!secret.success) return { error: firstIssue(secret.error, 'meet.', 'meet.error.secrets') };
  const secretProblem = meetSecretProblem(settings.backend, secret.data);
  if (secretProblem) return { error: secretProblem };
  const previous = stored ? channelSettings(stored, meetSettingsSchema) : null;
  const unchanged = previous && previous.backend === settings.backend && previous.region === settings.region && previous.baseUrl === settings.baseUrl && !input.apiKey.trim();
  if (!unchanged) {
    try {
      await meetClient(settings, secret.data.apiKey).ping();
    } catch (error) {
      return { error: 'meet.error.check', detail: meetDetail(error) };
    }
  }
  try {
    const saved = await saveChannel({ id: channelId, botId, provider: 'meet', enabled: input.enabled, config: settings, secret: secret.data, externalId: null });
    await audit(
      channelId ? 'bots.channel.updated' : 'bots.channel.added',
      { bot: bot.name, provider: 'meet', backend: settings.backend, replies: settings.replies, transcription: settings.transcription, secretsChanged: Boolean(input.apiKey.trim() || input.webhookSecret.trim() || input.statusSecret.trim()) },
      { userId: user.id },
    );
    refresh(botId);
    return { ok: 'form.saved', id: saved.id };
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('bots.')) return { error: error.message };
    throw error;
  }
}

export async function testMeetChannelAction(botId: string, channelId: string | null, input: { settings: MeetSettingsInput; apiKey: string }): Promise<FormResult> {
  await requireFeature('bots.channels');
  const parsed = readMeetSettings(input.settings);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'meet.', 'meet.error.invalid') };
  if (parsed.data.backend === 'attendee' && !attendeeBase(parsed.data.baseUrl)) return { error: 'meet.error.baseUrl' };
  const secret = await meetSecret(channelId, botId, { apiKey: input.apiKey, webhookSecret: 'x'.repeat(16), statusSecret: '' });
  if (!secret.success) return { error: firstIssue(secret.error, 'meet.', 'meet.error.secrets') };
  try {
    await meetClient(parsed.data, secret.data.apiKey).ping();
    return { ok: 'meet.test.ok' };
  } catch (error) {
    return { error: 'meet.error.check', detail: meetDetail(error) };
  }
}

export async function saveWebChannelAction(botId: string, channelId: string | null, input: { enabled: boolean; settings: WebSettingsInput }): Promise<Saved> {
  const user = await requireFeature('bots.channels');
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const stored = channelId ? await channelById(channelId) : null;
  if (channelId && (!stored || stored.botId !== botId || stored.provider !== 'web')) return { error: 'bots.error.channelMissing' };
  const parsed = webSettingsSchema.safeParse(input.settings);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'web.', 'web.error.invalid') };
  const settings = parsed.data;
  const granted = new Set((await botGrants(botId)).map((grant) => grant.projectId));
  const problem = webSettingsProblem(settings, bot.audience, granted);
  if (problem) return { error: problem };
  if (settings.tickets && !(await hasTicketRoom(botId))) return { error: 'web.error.tickets' };
  const taken = await channelTaken('web', `web:${botId}`, channelId);
  if (taken) return { error: 'web.error.oneOnly' };
  try {
    const secret = (stored ? channelSecret(stored, webSecretSchema) : null) ?? { seed: newVerifyToken() };
    const saved = await saveChannel({ id: channelId, botId, provider: 'web', enabled: input.enabled, config: settings, secret, externalId: `web:${botId}` });
    await audit(channelId ? 'bots.channel.updated' : 'bots.channel.added', { bot: bot.name, provider: 'web', visitors: settings.visitors, files: settings.files, tickets: settings.tickets }, { userId: user.id });
    refresh(botId);
    return { ok: 'form.saved', id: saved.id };
  } catch (error) {
    if (uniqueViolation(error)) return { error: 'web.error.oneOnly' };
    if (error instanceof Error && error.message.startsWith('bots.')) return { error: error.message };
    throw error;
  }
}

async function hasTicketRoom(botId: string): Promise<boolean> {
  const rows = await prisma.botChannel.findMany({ where: { botId, provider: 'slack', enabled: true } });
  return rows.some((row) => Boolean(channelSettings(row, slackStoredSchema)?.ticketRoom));
}

export async function replyConversationAction(botId: string, conversationId: string, text: string): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.reply');
  const body = text.trim();
  if (!body) return { error: 'bots.reply.empty' };
  if (body.length > REPLY_MAX) return { error: 'bots.reply.tooLong' };
  const conversation = await prisma.botConversation.findFirst({ where: { id: conversationId, botId } });
  if (!conversation) return { error: 'bots.error.conversationMissing' };
  const outcome = await deliverTeamReply({ conversation, text: body, author: user.name, userId: user.id, via: 'console' });
  if ('error' in outcome) return outcome;
  revalidatePath(`/bots/${botId}/conversations/${conversationId}`);
  return { ok: 'bots.reply.sent' };
}

const templateSendSchema = z.object({
  conversationId: z.string().min(1).max(64).optional(),
  channelId: z.string().min(1).max(64).optional(),
  to: z.string().max(40).default(''),
  name: z.string().trim().max(120).default(''),
  step: templateStepSchema,
  botAnswers: z.boolean(),
});

export type TemplateSendInput = z.input<typeof templateSendSchema>;

const SEND_PROBLEMS: Partial<Record<ProblemCode, string>> = { channel_not_ready: 'bots.error.channelMissing', contact_not_allowed: 'bots.template.notAllowed', invalid_parameter: 'whatsapp.error.invalid' };

export async function sendTeamTemplateAction(botId: string, input: TemplateSendInput): Promise<Saved> {
  const user = await requireFeature('bots.conversations.reply');
  const parsed = templateSendSchema.safeParse(input);
  if (!parsed.success) return { error: 'bots.template.invalid' };
  const { conversationId, channelId, to, name, step, botAnswers } = parsed.data;
  const out = teamTemplate(step, Date.now());
  if (!out.name) return { error: 'bots.template.invalid' };
  if (conversationId) {
    const conversation = await prisma.botConversation.findFirst({ where: { id: conversationId, botId } });
    if (!conversation) return { error: 'bots.error.conversationMissing' };
    const outcome = await deliverTeamTemplate({ conversation, out, botAnswers, author: user.name, userId: user.id, via: 'console' });
    if ('error' in outcome) return outcome;
    revalidatePath(`/bots/${botId}/conversations/${conversationId}`);
    return { ok: 'bots.template.sent', id: conversationId };
  }
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const phone = phoneDigits(to);
  if (!/^[1-9]\d{6,14}$/.test(phone)) return { error: 'bots.template.phone' };
  try {
    const sent = await sendOutgoing(bot, { to: phone, name, ...(channelId ? { channelId } : {}), ignoreWindow: true, out, locale: await getLocale(), by: { role: 'agent', author: user.name, meta: { userId: user.id } } });
    const conversation = await prisma.botConversation.findUniqueOrThrow({ where: { id: sent.conversationId } });
    await moveConversation(conversation, user.name, botAnswers ? 'open' : 'handoff');
    await audit('bots.conversation.templateSent', { botId, conversation: conversation.id, template: out.name, language: out.language, via: 'console' }, { userId: user.id });
    refresh(botId);
    return { ok: 'bots.template.sent', id: conversation.id };
  } catch (error) {
    if (!(error instanceof ApiProblem)) throw error;
    return { error: SEND_PROBLEMS[error.code] ?? 'bots.reply.failed', ...(error.extra.detail ? { detail: error.extra.detail } : {}) };
  }
}

export async function setChannelEnabledAction(botId: string, channelId: string, enabled: boolean): Promise<FormResult> {
  const user = await requireFeature('bots.channels');
  const channel = await channelById(channelId);
  if (!channel || channel.botId !== botId) return { error: 'bots.error.channelMissing' };
  if (enabled && !channel.secret) return { error: 'bots.error.channelKeys' };
  await setChannelEnabled(channelId, enabled);
  await audit(enabled ? 'bots.channel.enabled' : 'bots.channel.disabled', { bot: channel.bot.name, provider: channel.provider }, { userId: user.id });
  refresh(botId);
  return { ok: 'form.saved' };
}

export async function deleteChannelAction(botId: string, channelId: string): Promise<FormResult> {
  const user = await requireFeature('bots.channels');
  const channel = await channelById(channelId);
  if (!channel || channel.botId !== botId) return { error: 'bots.error.channelMissing' };
  await deleteChannel(botId, channelId);
  await audit('bots.channel.deleted', { bot: channel.bot.name, provider: channel.provider }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.channel.deleted' };
}

export async function setConversationStatusAction(botId: string, conversationId: string, status: ConversationStatus): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.reply');
  if (!(CONVERSATION_STATUSES as readonly string[]).includes(status)) return { error: 'bots.error.invalid' };
  const conversation = await prisma.botConversation.findFirst({ where: { id: conversationId, botId }, select: { id: true, status: true } });
  if (!conversation) return { error: 'bots.error.conversationMissing' };
  if (conversation.status === status) return { ok: 'form.saved' };
  await setConversationStatus(conversation.id, status);
  await appendMessage(conversation.id, { role: 'note', author: user.name, text: status, meta: { event: 'status', from: conversation.status, to: status } });
  await audit('bots.conversation.status', { botId, conversationId, from: conversation.status, to: status }, { userId: user.id });
  refresh(botId);
  revalidatePath(`/bots/${botId}/conversations/${conversationId}`);
  return { ok: 'form.saved' };
}

export async function deleteConversationAction(botId: string, conversationId: string): Promise<FormResult> {
  const user = await requireFeature('bots.conversations.delete');
  if (!(await deleteConversations(botId, [conversationId]))) return { error: 'bots.error.conversationMissing' };
  await audit('bots.conversation.deleted', { botId, conversationId }, { userId: user.id });
  refresh(botId);
  return { ok: 'bots.conversation.deleted' };
}

const conversationFilter = z.object({
  provider: z.enum(BOT_PROVIDERS).nullable().default(null),
  status: z.enum(CONVERSATION_STATUSES).nullable().default(null),
  query: z.string().trim().max(200).nullable().default(null),
  person: z.string().trim().max(300).nullable().default(null),
  from: z.number().int().positive().nullable().default(null),
  to: z.number().int().positive().nullable().default(null),
  cursor: z.string().trim().max(200).nullable().default(null),
});

export async function listConversationsAction(botId: string, filter: z.input<typeof conversationFilter>): Promise<{ items: ConversationListItem[]; next: string | null; unread: Unread | null; cut: boolean } | { error: string }> {
  await requireFeature('bots.conversations');
  const parsed = conversationFilter.safeParse(filter);
  if (!parsed.success) return { error: 'bots.error.invalid' };
  const { person, ...rest } = parsed.data;
  return listConversations(botId, { ...rest, contacts: person ? [person] : null, take: 30 });
}

const trySchema = z.object({
  question: claudeQuestion(),
  files: fileIdsSchema,
  asker: z.enum(['member', 'outside']),
  provider: z.enum(BOT_PROVIDERS),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: claudeText(), files: fileIdsSchema }))
    .max(BOT_LIMIT_RANGE.turns.max)
    .default([]),
});

export interface TryResult {
  text: string;
  handedOff: string | null;
  error: string | null;
  meta: AnswerMeta;
}

export async function tryBotAction(botId: string, input: z.input<typeof trySchema>): Promise<TryResult | { error: string }> {
  const user = await requireFeature('bots.try');
  const parsed = trySchema.safeParse(input);
  if (!parsed.success) return { error: firstIssue(parsed.error, 'bots.', 'bots.error.invalid') };
  if (!parsed.data.question && !parsed.data.files.length) return { error: 'bots.error.invalid' };
  const bot = await botById(botId);
  if (!bot) return { error: 'bots.error.missing' };
  const member = parsed.data.asker === 'member';
  const [grants, knowledge] = await Promise.all([botGrants(botId), botKnowledge(botId, true)]);
  const access = effectiveAccess({ audience: bot.audience, actions: 'none', grants, member: member ? await projectAccesses(user) : null, membersOnly: member });
  const claim = { ownerId: user.id, place: 'try', projectId: null } as const;
  return withRequestFiles(parsed.data.files, claim, async (files) => {
    const history: HistoryTurn[] = [];
    for (const { role, content, files: earlier } of parsed.data.history) {
      const kept = role === 'user' && earlier.length ? await engineFiles((await claimFiles(earlier, claim)).map((file) => file.id)) : [];
      history.push({ role, content: content || FILE_WITHOUT_WORDS, ...(kept.length ? { files: kept } : {}) });
    }
    const result = await answerAsBot({
      bot,
      knowledge,
      access,
      provider: parsed.data.provider,
      mode: 'chat',
      asker: member ? { name: user.name, userId: user.id } : { name: 'Visitor', userId: null },
      focus: access.length === 1 ? access[0] : null,
      history,
      question: parsed.data.question || FILE_WITHOUT_WORDS,
      files,
    });
    await recordSourceUses({ botId: bot.id, sources: result.meta.sources });
    await audit('bots.tried', { bot: bot.name, asker: parsed.data.asker, provider: parsed.data.provider, files: files.length, tools: result.meta.tools.length, error: result.error }, { userId: user.id });
    return { text: finalReply(bot.config, result), handedOff: result.handedOff, error: result.error, meta: result.meta };
  });
}
