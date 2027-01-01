import type { Role } from '@/core/auth/roles';
import { allows, parseClaims } from '@/core/auth/claims';
import { FILE_WITHOUT_WORDS, spokenFiles } from '@/core/bots/files';
import { sharedLimits, sharedSizes } from '@/core/bots/limits';
import type { ProjectAccess } from '@/core/bots/model';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import type { ActionView } from '@/core/claude/console';
import { describeError } from '@/core/format/errors';
import type { SlackAction, SlackMessage } from '@/core/slack/events';
import { APPLY_ACTION, gate, pickProject, readCommand, threadKey } from '@/core/slack/events';
import { actionBlocks, answerBlocks } from '@/core/slack/format';
import type { SlackStored } from '@/core/slack/model';
import { actionView } from '@/services/assistant/actions';
import { audit } from '@/services/audit/log';
import { projectAccesses } from '@/services/auth/claims';
import { actAs } from '@/services/auth/acting';
import type { SignedInUser } from '@/services/auth/session';
import { answerAsBot } from '@/services/bots/answer';
import { touchChannel } from '@/services/bots/channels';
import { recentTurns } from '@/services/bots/conversation-reads';
import { appendAnswer, appendMessage, conversationOfSession, countUsage, findConversation, openConversation, sessionFor, setConversationProject, setConversationStatus } from '@/services/bots/conversations';
import type { BotRecord } from '@/services/bots/repo';
import { botById, botGrants, botKnowledge } from '@/services/bots/repo';
import type { SharedRead, SharedSource } from '@/services/bots/shared-files';
import { readShared, withSharedFiles } from '@/services/bots/shared-files';
import { prisma } from '@/services/db/client';
import { publicUrl } from '@/services/paths';
import type { SlackClient } from '@/services/slack/api';
import { SlackError } from '@/services/slack/api';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { isTicketAction } from '@/core/slack/tickets';
import { decideAssistantActionAction } from '@/features/assistant/change-actions';
import { answerInTicket, pressTicketButton } from './tickets';

export interface SlackBotContext {
  channelId: string;
  botId: string;
  settings: SlackStored;
  client: SlackClient;
}

const IDENTITY_TTL_MS = 10 * 60_000;
const identities = new Map<string, { email: string | null; name: string; at: number }>();

export function forgetSlackIdentities(): void {
  identities.clear();
}

function localeOf(bot: BotRecord, user: SignedInUser | null): Locale {
  if (user?.locale === 'tr' || user?.locale === 'en') return user.locale;
  return bot.config.language === 'tr' ? 'tr' : 'en';
}

async function slackProfile(ctx: SlackBotContext, slackUser: string, now: number): Promise<{ email: string | null; name: string }> {
  const key = `${ctx.channelId}:${slackUser}`;
  const hit = identities.get(key);
  if (hit && now - hit.at < IDENTITY_TTL_MS) return hit;
  const profile = await ctx.client.userEmail(slackUser);
  const found = { email: profile.email && !profile.deleted && !profile.bot ? profile.email : null, name: profile.name ?? '', at: now };
  identities.set(key, found);
  return found;
}

async function nameOf(ctx: SlackBotContext, slackUser: string): Promise<string> {
  const person = await identify(ctx, slackUser).catch(() => null);
  if (person) return person.name;
  return (await slackProfile(ctx, slackUser, Date.now()).catch(() => null))?.name || `@${slackUser}`;
}

async function identify(ctx: SlackBotContext, slackUser: string, now = Date.now()): Promise<SignedInUser | null> {
  const { email } = await slackProfile(ctx, slackUser, now);
  if (!email) return null;
  const row = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, disabled: false } });
  return row ? { id: row.id, email: row.email, name: row.name, role: row.role as Role, locale: row.locale, claims: parseClaims(row.claims) } : null;
}

function fileSource(ctx: SlackBotContext): SharedSource {
  return {
    place: ctx.channelId,
    read: (file, limit) => {
      if (!file.url) throw new SlackError('files', 'outside_file');
      return ctx.client.file(file.url, limit);
    },
  };
}

async function say(ctx: SlackBotContext, message: { channel: string; ts: string; threadTs: string | null }, text: string): Promise<void> {
  await ctx.client.postMessage({ channel: message.channel, threadTs: message.threadTs ?? message.ts, text });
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

export async function handleSlackMessage(ctx: SlackBotContext, message: SlackMessage): Promise<void> {
  const bot = await botById(ctx.botId);
  if (!bot?.enabled) return;
  if (message.threadTs && !message.mention && (await answerInTicket(ctx, bot, message, () => nameOf(ctx, message.user)))) return;
  const externalKey = `${message.channel}:${threadKey(message)}`;
  const existing = await findConversation(bot.id, 'slack', externalKey);
  const verdict = gate(message, ctx.settings, Boolean(existing));
  if (verdict === 'ignore') return;
  await touchChannel(ctx.channelId);
  const fallback = localeOf(bot, null);
  if (verdict === 'dmOff' || verdict === 'channelOff') {
    await say(ctx, message, translateDynamic(fallback, verdict === 'dmOff' ? 'slack.reply.dmOff' : 'slack.reply.channelOff'));
    return;
  }
  const shared = message.files ?? [];
  const marked = shared.length ? { files: shared } : {};
  if (existing?.status === 'handoff') {
    const person = await identify(ctx, message.user).catch(() => null);
    await appendMessage(existing.id, { role: 'user', author: person?.name ?? `@${message.user}`, text: spokenFiles(shared, message.text), externalId: message.ts, meta: { slackUser: message.user, channel: message.channel, ...marked } });
    return;
  }

  const membersOnly = ctx.settings.askers === 'members';
  const user = await identify(ctx, message.user);
  if (membersOnly && !user) {
    await say(ctx, message, translateDynamic(fallback, 'slack.reply.unlinked'));
    return;
  }
  const locale = localeOf(bot, user);
  if (membersOnly && user && ctx.settings.userIds.length && !ctx.settings.userIds.includes(user.id)) {
    await say(ctx, message, translateDynamic(locale, 'slack.reply.notAllowed', { bot: bot.name }));
    return;
  }

  const grants = await botGrants(bot.id);
  const access = effectiveAccess({ audience: bot.audience, actions: bot.config.actions, grants, member: user ? await projectAccesses(user) : null, membersOnly });
  if (membersOnly && grants.length && !access.length) {
    await say(ctx, message, translateDynamic(locale, 'bots.reply.noAccess', { bot: bot.name }));
    return;
  }
  const names = access.map((item) => `\`${item.slug}\``).join(', ');
  const command = readCommand(message.text);
  const requested = command.project ? (access.find((item) => item.slug.toLowerCase() === command.project) ?? null) : null;
  if (command.project && !requested) {
    await say(ctx, message, translateDynamic(locale, 'slack.reply.unknownProject', { project: command.project, projects: names || '—' }));
    return;
  }
  const focusId = pickProject({ allowed: access.map((item) => item.projectId), settings: ctx.settings, channel: message.channel, current: existing?.projectId ?? null, requested: requested?.projectId ?? null });
  const focus = access.find((item) => item.projectId === focusId) ?? null;
  if (!command.question && !shared.length) {
    if (requested && existing) await setConversationProject(existing.id, requested.projectId);
    if (requested) await say(ctx, message, translateDynamic(locale, 'slack.reply.switched', { project: requested.name }));
    return;
  }

  const used = await countUsage(bot.id, `slack:${message.user}`);
  if (used.bot > bot.config.dailyMessages || used.contact > bot.config.contactDailyMessages) {
    await say(ctx, message, translateDynamic(locale, used.bot > bot.config.dailyMessages ? 'slack.reply.limitBot' : 'slack.reply.limitUser'));
    return;
  }

  const conversation = await openConversation({ botId: bot.id, channelId: ctx.channelId, provider: 'slack', externalKey, title: command.question || spokenFiles(shared), contactName: user?.name ?? '', contactKey: message.user, userId: user?.id ?? null, projectId: focus?.projectId ?? null });
  if (focus && conversation.projectId !== focus.projectId) await setConversationProject(conversation.id, focus.projectId);
  if (conversation.status === 'closed') await setConversationStatus(conversation.id, 'open');
  const history = await recentTurns(conversation, bot.config.limits.turns);
  const author = user?.name ?? `@${message.user}`;
  const stored = await appendMessage(conversation.id, { role: 'user', author, text: spokenFiles(shared, command.question), externalId: message.ts, meta: { slackUser: message.user, channel: message.channel, ...marked } });
  if (!stored) return;

  const placeholder = await ctx.client.postMessage({ channel: message.channel, threadTs: threadKey(message), text: translateDynamic(locale, 'slack.reply.thinking') });
  const source = bot.config.files ? fileSource(ctx) : null;
  const limits = sharedLimits(bot.config.limits);
  const read: SharedRead = source && shared.length ? await readShared(shared, source, limits) : { files: [], refused: [] };
  const [refusal] = read.refused;
  if (refusal && refusal.problem !== 'type') await appendMessage(conversation.id, { role: 'note', author: bot.name, text: refusal.detail, meta: { event: 'fileRefused', name: refusal.name, problem: refusal.problem } });
  if (shared.length && !read.files.length && (refusal || !command.question)) {
    const text = translateDynamic(locale, refusal ? `bots.reply.file.${refusal.problem}` : 'bots.reply.file.off', sharedSizes(bot.config.limits));
    await ctx.client.updateMessage({ channel: message.channel, ts: placeholder.ts, text });
    await appendMessage(conversation.id, { role: 'bot', author: bot.name, text, meta: { event: 'textOnly' } });
    return;
  }
  const question = command.question || FILE_WITHOUT_WORDS;
  const earlier = await withSharedFiles(history, source, limits);
  const knowledge = await botKnowledge(bot.id, true);
  const proposer = user && access.some((item) => item.propose) ? user : null;
  const ask = () =>
    answerAsBot({
      bot,
      knowledge,
      access,
      provider: 'slack',
      mode: 'chat',
      asker: { name: author, userId: user?.id ?? null },
      focus,
      history: earlier,
      question,
      files: read.files,
      sessionFor: proposer ? (item: ProjectAccess) => sessionFor(conversation.id, { id: item.projectId, name: item.name }, proposer.id, `Slack · ${bot.name} · ${spokenFiles(shared, command.question)}`) : null,
    });
  let result: Awaited<ReturnType<typeof answerAsBot>>;
  try {
    result = user ? await actAs(user, ask) : await ask();
  } catch (error) {
    result = { text: '', actions: [], handedOff: null, error: describeError(error), meta: { model: null, inputTokens: 0, outputTokens: 0, tools: [], sources: [], ms: 0, error: describeError(error) } };
  }
  const failure = result.error ? translateDynamic(locale, result.error, undefined, result.error) : null;
  const answer = finalReply(bot.config, result);
  const body = failure && !answer ? translateDynamic(locale, 'slack.reply.failed', { error: failure }) : failure ? `${answer}\n\n_${translateDynamic(locale, 'slack.reply.failed', { error: failure })}_` : answer;
  const touched = [...new Set(result.meta.tools.map((use) => use.project).filter((slug): slug is string => Boolean(slug)))];
  const projectNames = touched.map((slug) => access.find((item) => item.slug === slug)?.name ?? slug);
  const footer = translateDynamic(locale, 'slack.reply.footer', { bot: bot.name, project: projectNames.join(', ') || focus?.name || '—' });
  const internalLinks = bot.audience === 'internal' && membersOnly;
  const { text: plain, blocks } = answerBlocks(body, internalLinks ? (publicUrl('') ?? null) : null, footer);
  await ctx.client.updateMessage({ channel: message.channel, ts: placeholder.ts, text: plain, blocks });
  await appendAnswer(bot.id, conversation.id, { author: bot.name, text: body, meta: { ...result.meta, ...(result.actions.length ? { actions: result.actions.map((action) => action.id) } : {}) } });
  if (result.handedOff) {
    await setConversationStatus(conversation.id, 'handoff');
    await appendMessage(conversation.id, { role: 'note', author: bot.name, text: result.handedOff, meta: { event: 'handoff' } });
  }

  const owners = result.actions.length ? await prisma.assistantAction.findMany({ where: { id: { in: result.actions.map((action) => action.id) } }, select: { id: true, projectId: true, sessionId: true } }) : [];
  for (const action of result.actions) {
    const owner = owners.find((item) => item.id === action.id) ?? null;
    const project = owner ? (access.find((item) => item.projectId === owner.projectId) ?? null) : null;
    const buttons = bot.config.actions === 'apply' && Boolean(project?.propose);
    const note = buttons ? null : translateDynamic(locale, bot.config.actions === 'apply' ? 'slack.action.needsOperate' : 'slack.action.panelOnly');
    const view = actionBlocks(action, actionLabels(locale, action, note), { buttons, link: project && owner ? sessionLink(project.slug, owner.sessionId) : null });
    await ctx.client.postMessage({ channel: message.channel, threadTs: threadKey(message), text: view.text, blocks: view.blocks });
  }
}

export async function handleSlackAction(ctx: SlackBotContext, action: SlackAction): Promise<void> {
  const bot = await botById(ctx.botId);
  if (bot && isTicketAction(action.actionId)) return pressTicketButton(ctx, bot, action, () => nameOf(ctx, action.user));
  const row = await prisma.assistantAction.findUnique({ where: { id: action.value } });
  const user = await identify(ctx, action.user);
  const locale = bot ? localeOf(bot, user) : 'en';
  const ephemeral = (key: string, params?: Record<string, string>) => ctx.client.postEphemeral({ channel: action.channel, user: action.user, text: translateDynamic(locale, key, params) });
  if (!bot || !row) return ephemeral('slack.action.gone');
  const conversation = await conversationOfSession(bot.id, row.sessionId);
  if (!conversation) return ephemeral('slack.action.gone');
  if (!user) return ephemeral('slack.reply.unlinked');
  if (bot.config.actions !== 'apply' || bot.audience !== 'internal') return ephemeral('slack.action.panelOnly');
  if (ctx.settings.userIds.length && !ctx.settings.userIds.includes(user.id)) return ephemeral('slack.reply.notAllowed', { bot: bot.name });
  const grants = await botGrants(bot.id);
  if (!grants.some((grant) => grant.projectId === row.projectId)) return ephemeral('slack.action.gone');
  const access = (await projectAccesses(user)).get(row.projectId);
  if (!access || !allows(access, 'assistant.act')) return ephemeral('slack.action.needsOperate');

  const decision = action.actionId === APPLY_ACTION ? 'apply' : 'reject';
  const result = await actAs(user, () => decideAssistantActionAction(row.id, decision)).catch((error: unknown) => ({ error: describeError(error) }));
  if ('error' in result) return ephemeral('slack.action.failed', { error: translateDynamic(locale, result.error, undefined, result.error) });
  await audit('bots.action.decided', { bot: bot.name, actionId: row.id, decision, slackUser: action.user }, { projectId: row.projectId, userId: user.id });
  await appendMessage(conversation.id, { role: 'note', author: user.name, text: `${decision}: ${row.kind}`, meta: { event: 'action', actionId: row.id, decision } });
  const project = await prisma.project.findUnique({ where: { id: row.projectId }, select: { slug: true } });
  const view = result.action ?? actionView(row);
  const note = translateDynamic(locale, 'slack.action.by', { name: user.name });
  const message = actionBlocks(view, actionLabels(locale, view, note), { buttons: false, link: project ? sessionLink(project.slug, row.sessionId) : null });
  await ctx.client.updateMessage({ channel: action.channel, ts: action.messageTs, text: message.text, blocks: message.blocks });
}
