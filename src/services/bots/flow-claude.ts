import { FLOW_PICK_INSTRUCTION, FLOW_PICK_JSON_SCHEMA, FLOW_PICK_JSON_SHAPE, flowPickSchema, pickContext } from '@/core/botflow/claude';
import { effectiveAccess } from '@/core/bots/model';
import { resolveChoice } from '@/core/claude/processes';
import { structuredCall } from '@/services/claude/engines';
import { anthropicKey, assistantSettings } from '@/services/settings/settings';
import type { AnswerResult } from './answer';
import { answerAsBot } from './answer';
import { recentTurns } from './conversations';
import type { BotRecord } from './repo';
import { botGrants, botKnowledge } from './repo';

const PICK_TURNS = 6;
const WRITE = 'Write the message this step asks for, and nothing else: no introduction, no quotation marks around it.';

async function earlierTurns(conversationId: string, question: string) {
  const turns = await recentTurns(conversationId);
  if (question && turns.at(-1)?.role === 'user') turns.pop();
  return turns;
}

export async function flowAnswer(input: { bot: BotRecord; conversationId: string; person: string; instruction: string; question: string; write: boolean }): Promise<AnswerResult> {
  const { bot } = input;
  const [grants, knowledge, history] = await Promise.all([botGrants(bot.id), botKnowledge(bot.id, true), earlierTurns(input.conversationId, input.write ? '' : input.question)]);
  const access = effectiveAccess({ audience: bot.audience, actions: 'none', grants, member: null, membersOnly: false });
  const question = input.write || !input.question.trim() ? WRITE : input.question;
  while (history.at(-1)?.role === 'user') history.pop();
  return answerAsBot({ bot, knowledge, access, provider: 'whatsapp', mode: 'chat', asker: { name: input.person, userId: null }, focus: null, history, question, guidance: input.instruction.trim() || "Answer the person's message from what you know." });
}

export async function flowPick(input: { bot: BotRecord; conversationId: string; instruction: string; question: string; options: readonly { id: string; label: string; text: string }[] }): Promise<{ ok: true; choice: string } | { ok: false; error: string }> {
  const [{ key }, settings, turns] = await Promise.all([anthropicKey(), assistantSettings(), earlierTurns(input.conversationId, input.question)]);
  if (!key) return { ok: false, error: 'bots.error.noKey' };
  const choice = resolveChoice(settings, null, 'chat', { model: input.bot.config.model, effort: 'low' });
  const outcome = await structuredCall({
    target: { engine: 'api', apiKey: key, fallbacks: settings.fallbacks },
    schema: flowPickSchema,
    jsonSchema: FLOW_PICK_JSON_SCHEMA,
    jsonShape: FLOW_PICK_JSON_SHAPE,
    context: pickContext({ instruction: input.instruction, question: input.question, options: input.options, turns: turns.slice(-PICK_TURNS) }),
    instruction: FLOW_PICK_INSTRUCTION,
    model: choice.model,
    effort: choice.effort,
  });
  return outcome.result ? { ok: true, choice: outcome.result.choice.trim() } : { ok: false, error: 'pick' };
}
