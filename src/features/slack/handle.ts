import type { Role } from '@/core/auth/roles';
import { can } from '@/core/auth/roles';
import type { ActionView } from '@/core/claude/console';
import { describeError } from '@/core/format/errors';
import type { SlackAction, SlackMessage } from '@/core/slack/events';
import { APPLY_ACTION, gate, pickProject, readCommand, threadKey } from '@/core/slack/events';
import { actionBlocks, answerBlocks } from '@/core/slack/format';
import type { SlackConfig } from '@/core/slack/model';
import { scopeForAsker, scopeOf } from '@/core/slack/model';
import { actionView } from '@/services/assistant/actions';
import { audit } from '@/services/audit/log';
import { projectRoleOf } from '@/services/auth/access';
import { actAs } from '@/services/auth/acting';
import type { SignedInUser } from '@/services/auth/session';
import { createChat, replyStream } from '@/services/claude/chat';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import { assistantSettings } from '@/services/settings/settings';
import type { SlackClient } from '@/services/slack/api';
import { countMessage } from '@/services/slack/bots';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { decideAssistantActionAction } from '@/features/assistant/change-actions';

export interface BotContext {
  id: string;
  name: string;
  config: SlackConfig;
  botUserId: string | null;
  client: SlackClient;
}

const IDENTITY_TTL_MS = 10 * 60_000;
const identities = new Map<string, { email: string | null; at: number }>();

export function forgetSlackIdentities(): void {
  identities.clear();
}

function localeOf(bot: BotContext, user: SignedInUser | null): Locale {
  if (user?.locale === 'tr' || user?.locale === 'en') return user.locale;
  return bot.config.language === 'tr' ? 'tr' : 'en';
}

async function slackEmail(bot: BotContext, slackUser: string, now: number): Promise<string | null> {
  const key = `${bot.id}:${slackUser}`;
  const hit = identities.get(key);
  if (hit && now - hit.at < IDENTITY_TTL_MS) return hit.email;
  const profile = await bot.client.userEmail(slackUser);
  const email = profile.email && !profile.deleted && !profile.bot ? profile.email : null;
  identities.set(key, { email, at: now });
  return email;
}

async function identify(bot: BotContext, slackUser: string, now = Date.now()): Promise<SignedInUser | null> {
  const email = await slackEmail(bot, slackUser, now);
  if (!email) return null;
  const row = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, disabled: false } });
  return row ? { id: row.id, email: row.email, name: row.name, role: row.role as Role, locale: row.locale } : null;
}

async function say(bot: BotContext, message: { channel: string; ts: string; threadTs: string | null }, text: string): Promise<void> {
  await bot.client.postMessage({ channel: message.channel, threadTs: message.threadTs ?? message.ts, text });
}

async function projectList(ids: readonly string[]): Promise<{ id: string; slug: string; name: string }[]> {
  return prisma.project.findMany({ where: { id: { in: [...ids] } }, select: { id: true, slug: true, name: true }, orderBy: { name: 'asc' } });
}

function actionLabels(locale: Locale, view: ActionView, note: string | null) {
  return {
    kind: translateDynamic(locale, `assistant.action.kind.${view.kind}`, undefined, view.kind),
    status: translateDynamic(locale, `assistant.action.status.${view.status}`, undefined, view.status),
    apply: translateDynamic(locale, 'slack.action.apply'),
    reject: translateDynamic(locale, 'slack.action.reject'),
    open: translateDynamic(locale, 'slack.action.open'),
    more: (count: number) => translateDynamic(locale, 'slack.action.more', { count }),
    note,
  };
}

function sessionLink(slug: string, sessionId: string): string | null {
  return publicUrl(`/p/${slug}/assistant?s=${sessionId}`) ?? null;
}

export async function handleMessage(bot: BotContext, message: SlackMessage): Promise<void> {
  const key = threadKey(message);
  const thread = await prisma.slackThread.findUnique({ where: { botId_channelId_threadTs: { botId: bot.id, channelId: message.channel, threadTs: key } }, include: { session: { select: { projectId: true } } } });
  const verdict = gate(message, bot.config, Boolean(thread));
  if (verdict === 'ignore') return;
  const fallback = localeOf(bot, null);
  if (verdict === 'dmOff' || verdict === 'channelOff') {
    await say(bot, message, translateDynamic(fallback, verdict === 'dmOff' ? 'slack.reply.dmOff' : 'slack.reply.channelOff'));
    return;
  }

  const user = await identify(bot, message.user);
  if (!user) {
    await say(bot, message, translateDynamic(fallback, 'slack.reply.unlinked'));
    return;
  }
  const locale = localeOf(bot, user);
  if (bot.config.userIds.length && !bot.config.userIds.includes(user.id)) {
    await say(bot, message, translateDynamic(locale, 'slack.reply.notAllowed', { bot: bot.name }));
    return;
  }

  const projects = await projectList(bot.config.projectIds);
  const names = projects.map((project) => `\`${project.slug}\``).join(', ');
  const command = readCommand(message.text);
  const requested = command.project ? (projects.find((project) => project.slug.toLowerCase() === command.project) ?? null) : null;
  if (command.project && !requested) {
    await say(bot, message, translateDynamic(locale, 'slack.reply.unknownProject', { project: command.project, projects: names }));
    return;
  }
  const projectId = pickProject({ config: bot.config, channel: message.channel, current: thread?.projectId ?? null, requested: requested?.id ?? null });
  const project = projects.find((item) => item.id === projectId) ?? null;
  if (!project) {
    await say(bot, message, translateDynamic(locale, 'slack.reply.pickProject', { projects: names }));
    return;
  }
  const role = await projectRoleOf(user, project.id);
  if (!role || !can(role, 'view')) {
    await say(bot, message, translateDynamic(locale, 'slack.reply.noAccess', { project: project.name }));
    return;
  }
  if (!command.question) {
    if (thread && thread.projectId !== project.id) await prisma.slackThread.update({ where: { id: thread.id }, data: { projectId: project.id } });
    await say(bot, message, translateDynamic(locale, 'slack.reply.switched', { project: project.name }));
    return;
  }

  const used = await countMessage(bot.id, message.user);
  if (used.bot > bot.config.dailyMessages || used.user > bot.config.userDailyMessages) {
    await say(bot, message, translateDynamic(locale, used.bot > bot.config.dailyMessages ? 'slack.reply.limitBot' : 'slack.reply.limitUser'));
    return;
  }

  let sessionId = thread && thread.session.projectId === project.id ? thread.sessionId : null;
  if (!sessionId) {
    const settings = await assistantSettings();
    const engine = settings.chat.engine === 'agent' ? 'api' : settings.chat.engine;
    const chat = await createChat({ projectId: project.id, title: `Slack · ${command.question}`.slice(0, 120), engine, userId: user.id });
    sessionId = chat.id;
    await prisma.slackThread.upsert({
      where: { botId_channelId_threadTs: { botId: bot.id, channelId: message.channel, threadTs: key } },
      create: { botId: bot.id, channelId: message.channel, threadTs: key, sessionId, projectId: project.id },
      update: { sessionId, projectId: project.id },
    });
  }

  const placeholder = await bot.client.postMessage({ channel: message.channel, threadTs: key, text: translateDynamic(locale, 'slack.reply.thinking') });
  const scope = scopeForAsker(scopeOf(bot.config), can(role, 'operate'));
  let answer = '';
  let final: string | null = null;
  let failure: string | null = null;
  const actions: ActionView[] = [];
  try {
    await actAs(user, async () => {
      for await (const chunk of replyStream(sessionId as string, command.question, user.id, { scope })) {
        if (chunk.kind === 'delta') answer += chunk.text;
        else if (chunk.kind === 'action') actions.push(chunk.action);
        else if (chunk.kind === 'done') final = chunk.text || answer;
        else if (chunk.kind === 'error') failure = chunk.message;
      }
    });
  } catch (error) {
    failure = describeError(error);
  }
  const text = final ?? answer;
  const baseUrl = publicUrl('') ?? null;
  const footer = translateDynamic(locale, 'slack.reply.footer', { project: project.name, bot: bot.name });
  const body = failure && !text ? translateDynamic(locale, 'slack.reply.failed', { error: failure }) : failure ? `${text}\n\n_${translateDynamic(locale, 'slack.reply.failed', { error: failure })}_` : text;
  const { text: plain, blocks } = answerBlocks(body, baseUrl, footer);
  await bot.client.updateMessage({ channel: message.channel, ts: placeholder.ts, text: plain, blocks });

  const buttons = bot.config.access === 'apply' && can(role, 'operate');
  for (const action of actions) {
    const view = actionBlocks(action, actionLabels(locale, action, buttons ? null : translateDynamic(locale, bot.config.access === 'apply' ? 'slack.action.needsOperate' : 'slack.action.panelOnly')), { buttons, link: sessionLink(project.slug, sessionId) });
    await bot.client.postMessage({ channel: message.channel, threadTs: key, text: view.text, blocks: view.blocks });
  }
}

export async function handleAction(bot: BotContext, action: SlackAction): Promise<void> {
  const row = await prisma.assistantAction.findUnique({ where: { id: action.value } });
  const user = await identify(bot, action.user);
  const locale = localeOf(bot, user);
  const ephemeral = (key: string, params?: Record<string, string>) => bot.client.postEphemeral({ channel: action.channel, user: action.user, text: translateDynamic(locale, key, params) });
  if (!row) return ephemeral('slack.action.gone');
  const thread = await prisma.slackThread.findFirst({ where: { botId: bot.id, sessionId: row.sessionId } });
  if (!thread) return ephemeral('slack.action.gone');
  if (!user) return ephemeral('slack.reply.unlinked');
  if (bot.config.access !== 'apply') return ephemeral('slack.action.panelOnly');
  if (bot.config.userIds.length && !bot.config.userIds.includes(user.id)) return ephemeral('slack.reply.notAllowed', { bot: bot.name });
  const role = await projectRoleOf(user, row.projectId);
  if (!role || !can(role, 'operate')) return ephemeral('slack.action.needsOperate');

  const decision = action.actionId === APPLY_ACTION ? 'apply' : 'reject';
  const result = await actAs(user, () => decideAssistantActionAction(row.id, decision)).catch((error: unknown) => ({ error: describeError(error) }));
  if ('error' in result) return ephemeral('slack.action.failed', { error: translateDynamic(locale, result.error, undefined, result.error) });
  await audit('slack.action.decided', { bot: bot.name, actionId: row.id, decision, slackUser: action.user }, { projectId: row.projectId, userId: user.id });
  const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } });
  const view = result.action ?? actionView(row);
  const note = translateDynamic(locale, 'slack.action.by', { name: user.name });
  const message = actionBlocks(view, actionLabels(locale, view, note), { buttons: false, link: project ? sessionLink(project.slug, row.sessionId) : null });
  await bot.client.updateMessage({ channel: action.channel, ts: action.messageTs, text: message.text, blocks: message.blocks });
}
