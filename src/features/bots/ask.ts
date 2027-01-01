import type { ApiAnswer } from '@/core/api/contract';
import { ApiProblem } from '@/core/api/problems';
import type { AnswerLength } from '@/core/bots/model';
import { effectiveAccess, finalReply } from '@/core/bots/model';
import type { SourceUse } from '@/core/bots/sources';
import { TOO_LONG_KEYS } from '@/core/claude/limits';
import { readCoded } from '@/core/format/coded';
import type { Attributes } from '@/core/webchat/model';
import { signedContact, visitLines } from '@/core/webchat/model';
import { answerAsBot, botsReady } from '@/services/bots/answer';
import { countUsage } from '@/services/bots/conversations';
import type { BotRecord } from '@/services/bots/repo';
import { botGrants, botKnowledge } from '@/services/bots/repo';
import { recordSourceUses } from '@/services/bots/source-log';
import { asAssistant } from '@/services/remote/context';
import { translateDynamic } from '@/shared/i18n/translate';

export interface Ask {
  question: string;
  history: readonly { role: 'user' | 'assistant'; content: string }[];
  project?: string;
  user?: { id: string; name: string };
  attributes?: Attributes;
  length?: AnswerLength;
}

export interface AskListener {
  delta?: (text: string) => void;
  reading?: () => void;
}

function pagesOf(sources: readonly SourceUse[]): { title: string; url: string }[] {
  const pages = new Map(sources.filter((source) => /^https?:\/\//.test(source.url)).map((source) => [source.url, { title: source.title || source.url, url: source.url }]));
  return [...pages.values()].slice(0, 20);
}

function secondsToTomorrow(now: number): number {
  return Math.max(60, Math.ceil((86_400_000 - (now % 86_400_000)) / 1000));
}

/** Count one answer. A bot stops for the day at its own limit, and one person at theirs. */
export async function spendAnswer(bot: BotRecord, contactKey: string | null, now = Date.now()): Promise<void> {
  const used = await countUsage(bot.id, contactKey ?? 'api', now);
  const over = used.bot > bot.config.dailyMessages || (contactKey !== null && used.contact > bot.config.contactDailyMessages);
  if (over) throw new ApiProblem('daily_limit', 'The daily message limit is reached. Try again tomorrow.', { retryAfter: secondsToTomorrow(now) });
}

const LONG_QUESTION = 10_000;
export const TOO_MUCH = 'That is more than the assistant can read at once. Send it in parts.';

export function isTooMuch(error: string | null, question: string): boolean {
  if (!error || question.length < LONG_QUESTION) return false;
  return TOO_LONG_KEYS.includes(readCoded(error)?.key ?? error);
}

/** A question from a server. Everything that can be refused is refused here, before the answer starts. */
export async function prepareAsk(bot: BotRecord, ask: Ask, now = Date.now()): Promise<(on?: AskListener) => Promise<ApiAnswer>> {
  if (!bot.enabled) throw new ApiProblem('bot_paused', 'This bot is paused in wizmoni.');
  if (!(await botsReady())) throw new ApiProblem('assistant_not_ready', 'No Anthropic API key is set in wizmoni yet.');
  const [grants, knowledge] = await Promise.all([botGrants(bot.id), botKnowledge(bot.id, true)]);
  const access = effectiveAccess({ audience: bot.audience, actions: 'none', grants, member: null, membersOnly: false });
  const named = ask.project ? access.find((item) => item.slug === ask.project) : null;
  if (ask.project && !named) throw new ApiProblem('invalid_parameter', 'This bot may not read a project with that slug.', { param: 'project' });
  await spendAnswer(bot, ask.user ? signedContact(ask.user.id) : null, now);
  return async (on = {}) => {
    const result = await asAssistant(null, () =>
      answerAsBot({
        bot: ask.length ? { ...bot, config: { ...bot.config, answerLength: ask.length } } : bot,
        knowledge,
        access,
        provider: 'web',
        mode: 'chat',
        asker: ask.user?.name ? { name: ask.user.name, userId: null } : null,
        focus: named ?? (access.length === 1 ? access[0] : null),
        history: ask.history.map((turn) => ({ ...turn })),
        question: ask.question,
        visitor: ask.user || ask.attributes ? visitLines({ signedIn: true, email: '', attributes: ask.attributes ?? {}, origin: '', page: null, locale: '' }) : null,
        on,
      }),
    );
    const text = finalReply(bot.config, result);
    if (result.error === 'bots.error.noKey') throw new ApiProblem('assistant_not_ready', 'No Anthropic API key is set in wizmoni yet.');
    const told = result.error ? translateDynamic('en', result.error, undefined, result.error) : null;
    if (isTooMuch(result.error, ask.question)) throw new ApiProblem('too_large', TOO_MUCH, { param: 'question', detail: told ?? undefined });
    if (told || !text) throw new ApiProblem('answer_failed', 'The assistant could not answer this time. Try again.', told ? { detail: told } : {});
    await recordSourceUses({ botId: bot.id, sources: result.meta.sources });
    const { model, inputTokens, outputTokens, ms } = result.meta;
    return { text, handedOff: Boolean(result.handedOff), handoffReason: result.handedOff, sources: pagesOf(result.meta.sources), usage: { model, inputTokens, outputTokens, milliseconds: ms } };
  };
}
