import { FLOW_PICK_INSTRUCTION, FLOW_PICK_JSON_SCHEMA, FLOW_PICK_JSON_SHAPE, flowPickSchema, pickContext } from '@/core/botflow/claude';
import { FILE_WITHOUT_WORDS } from '@/core/bots/files';
import { sharedLimits } from '@/core/bots/limits';
import { effectiveAccess } from '@/core/bots/model';
import { resolveChoice } from '@/core/claude/processes';
import { structuredCall } from '@/services/claude/engines';
import { prisma } from '@/services/db/client';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { AnswerResult } from './answer';
import { answerAsBot } from './answer';
import { recentTurns } from './conversation-reads';
import type { BotRecord } from './repo';
import { botGrants, botKnowledge } from './repo';
import type { SharedSource } from './shared-files';
import { readShared, withSharedFiles } from './shared-files';

const PICK_TURNS = 6;
const WRITE = 'Write the message this step asks for, and nothing else: no introduction, no quotation marks around it.';

async function talkOf(bot: BotRecord, conversationId: string, question: string, source: SharedSource | null) {
  const talk = conversationId ? await prisma.botConversation.findUnique({ where: { id: conversationId }, select: { id: true, botId: true, movedAt: true, movedTo: true } }) : null;
  const turns = talk ? await recentTurns(talk, bot.config.limits.turns + 1) : [];
  const last = turns.at(-1)?.role === 'user' ? turns.at(-1) : undefined;
  const files = last?.shared && source ? (await readShared(last.shared, source, sharedLimits(bot.config.limits))).files : [];
  if (last && (question || files.length)) turns.pop();
  const sent = last?.shared?.some((file) => file.id === question.trim()) ?? false;
  return { turns, files, question: sent && files.length ? FILE_WITHOUT_WORDS : question };
}

export async function flowAnswer(input: { bot: BotRecord; conversationId: string; person: string; instruction: string; question: string; write: boolean; source?: SharedSource | null }): Promise<AnswerResult> {
  const { bot } = input;
  const source = bot.config.files ? (input.source ?? null) : null;
  const [grants, knowledge, talk] = await Promise.all([botGrants(bot.id), botKnowledge(bot.id, true), talkOf(bot, input.conversationId, input.write ? '' : input.question, source)]);
  const access = effectiveAccess({ audience: bot.audience, actions: 'none', grants, member: null, membersOnly: false });
  const question = input.write || !talk.question.trim() ? WRITE : talk.question;
  while (talk.turns.at(-1)?.role === 'user') talk.turns.pop();
  const history = await withSharedFiles(talk.turns, source, sharedLimits(bot.config.limits));
  return answerAsBot({ bot, knowledge, access, provider: 'whatsapp', mode: 'chat', asker: { name: input.person, userId: null }, focus: null, history, question, files: talk.files, guidance: input.instruction.trim() || "Answer the person's message from what you know." });
}

export async function flowPick(input: { bot: BotRecord; conversationId: string; instruction: string; question: string; options: readonly { id: string; label: string; text: string }[]; source?: SharedSource | null }): Promise<{ ok: true; choice: string } | { ok: false; error: string }> {
  const [{ key }, settings, talk] = await Promise.all([anthropicKey(), assistantSettings(), talkOf(input.bot, input.conversationId, input.question, input.bot.config.files ? (input.source ?? null) : null)]);
  if (!key) return { ok: false, error: 'bots.error.noKey' };
  const choice = resolveChoice(settings, null, 'chat', { model: input.bot.config.model, effort: 'low' });
  const outcome = await structuredCall({
    target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks },
    schema: flowPickSchema,
    jsonSchema: FLOW_PICK_JSON_SCHEMA,
    jsonShape: FLOW_PICK_JSON_SHAPE,
    files: talk.files,
    context: pickContext({ instruction: input.instruction, question: talk.question, options: input.options, turns: talk.turns.slice(-PICK_TURNS) }),
    instruction: FLOW_PICK_INSTRUCTION,
    model: choice.model,
    effort: choice.effort,
  });
  return outcome.result ? { ok: true, choice: outcome.result.choice.trim() } : { ok: false, error: 'pick' };
}
