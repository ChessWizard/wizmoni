import type { ApiKey } from '@prisma/client';
import type { ApiEventBody, EventType } from '@/core/api/contract';
import { EVENT_SCOPE, eventTypesFor } from '@/core/api/contract';
import { keyReaches } from '@/core/api/keys';
import { ApiProblem } from '@/core/api/problems';
import { eventViews } from '@/services/api/event-views';
import type { EventRead } from '@/services/api/events';
import { lastEventId, readEvents } from '@/services/api/events';
import type { Handlers } from '../context';
import { StreamReply } from '../http';
import { EventQueue } from '../stream';

const STREAMS_PER_KEY = 10;
const EVERY_MS = 1_000;
const AT_ONCE = 100;

function botsFor(key: ApiKey, bot: string | undefined): string[] | null {
  if (bot && !keyReaches(key, bot)) throw new ApiProblem('bot_not_found', 'This key reaches no bot with that id.');
  if (bot) return [bot];
  return key.allBots ? null : key.botIds;
}

function typesFor(key: ApiKey, asked: readonly EventType[] | undefined): readonly EventType[] {
  const readable = eventTypesFor(key.scopes);
  const refused = asked?.find((type) => !readable.includes(type));
  if (refused) throw new ApiProblem('scope_missing', `To read ${refused} events this key also needs the permission ${EVENT_SCOPE[refused]}.`);
  if (!readable.length) throw new ApiProblem('scope_missing', 'This key may read events, but none of what they are about. It also needs conversations:read, tickets:read or meetings:read.');
  return asked ?? readable;
}

async function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

async function follow(read: Omit<EventRead, 'after' | 'limit'>, from: bigint, events: EventQueue<ApiEventBody>, signal: AbortSignal): Promise<void> {
  let after = from;
  while (!signal.aborted) {
    const rows = await readEvents({ ...read, after, limit: AT_ONCE }).catch(() => []);
    if (rows.length) {
      after = rows[rows.length - 1].id;
      (await eventViews(rows).catch(() => [])).forEach((event) => events.push(event));
    }
    if (rows.length < AT_ONCE) await pause(EVERY_MS, signal);
  }
  events.end();
}

export const eventHandlers: Handlers<'events.list' | 'events.listen'> = {
  'events.list': async ({ caller, query }) => {
    const bots = botsFor(caller.key, query.bot);
    const types = typesFor(caller.key, query.types);
    if (query.after === undefined) return { items: [], cursor: String(await lastEventId()), more: false };
    const rows = await readEvents({ after: BigInt(query.after), bots, types, limit: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    return { items: await eventViews(page), cursor: page.length ? String(page[page.length - 1].id) : query.after, more: rows.length > query.limit };
  },

  'events.listen': async ({ caller, query, api, request }) => {
    const bots = botsFor(caller.key, query.bot);
    const types = typesFor(caller.key, query.types);
    const resumed = query.after ?? request.header('last-event-id');
    const from = resumed && /^\d{1,19}$/.test(resumed) ? BigInt(resumed) : await lastEventId();
    const free = api.work.take(`events:${caller.key.id}`, STREAMS_PER_KEY);
    const stop = new AbortController();
    const events = new EventQueue<ApiEventBody>(() => {
      stop.abort();
      free();
    });
    void follow({ bots, types }, from, events, AbortSignal.any([stop.signal, api.closing])).catch(() => events.end());
    return new StreamReply(events, (event) => event.id);
  },
};
