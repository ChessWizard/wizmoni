import type { BotChannel } from '@prisma/client';
import type { ApiAnswer } from '@/core/api/contract';
import { API_SCOPES, keyHint } from '@/core/api/keys';
import { ApiProblem } from '@/core/api/problems';
import type { RouteStream } from '@/core/api/routes';
import { prepareAsk } from '@/features/bots/ask';
import { botInfo } from '@/services/api/views';
import { botChannels } from '@/services/bots/channels';
import { botRecord } from '@/services/bots/repo';
import { prisma } from '@/services/db/client';
import type { Handlers } from '../context';
import { reachBot } from '../context';
import { StreamReply } from '../http';
import { errorEvent, toldProblem } from '../refusals';
import { EventQueue } from '../stream';

type AskEvent = RouteStream<'bots.ask'>;

function askStream(answer: (on: { delta: (text: string) => void; reading: () => void }) => Promise<ApiAnswer>, run: (work: Promise<unknown>) => void): StreamReply<AskEvent> {
  const events = new EventQueue<AskEvent>();
  events.push({ type: 'activity', activity: 'thinking' });
  const work = answer({ delta: (text) => events.push({ type: 'delta', text }), reading: () => events.push({ type: 'activity', activity: 'reading' }) })
    .then((result) => events.push({ type: 'answer', answer: result }))
    .catch((error: unknown) => {
      events.push(errorEvent(toldProblem(error) ?? new ApiProblem('internal', 'Something went wrong in wizmoni.')));
    })
    .finally(() => events.end());
  run(work);
  return new StreamReply(events);
}

export const botHandlers: Handlers<'key.get' | 'bots.list' | 'bots.get' | 'bots.ask'> = {
  'key.get': async ({ caller: { key }, api }) => ({
    name: key.name,
    hint: keyHint(key),
    scopes: API_SCOPES.filter((scope) => key.scopes.includes(scope)),
    allBots: key.allBots,
    botIds: key.botIds,
    expiresAt: key.expiresAt?.toISOString() ?? null,
    server: { version: api.version },
  }),

  'bots.list': async ({ caller: { key } }) => {
    const rows = await prisma.bot.findMany({ where: key.allBots ? {} : { id: { in: key.botIds } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 200 });
    const channels = await prisma.botChannel.findMany({ where: { botId: { in: rows.map((row) => row.id) } }, orderBy: { createdAt: 'asc' } });
    const of = (botId: string): BotChannel[] => channels.filter((channel) => channel.botId === botId);
    return { items: rows.map((row) => botInfo(botRecord(row), of(row.id))) };
  },

  'bots.get': async ({ caller, params }) => {
    const bot = await reachBot(caller.key, params.botId);
    return botInfo(bot, await botChannels(bot.id));
  },

  'bots.ask': async ({ caller, params, body, api }) => {
    const bot = await reachBot(caller.key, params.botId);
    const answer = await prepareAsk(bot, body);
    return body.stream ? askStream(answer, (work) => api.work.run(work)) : answer();
  },
};
