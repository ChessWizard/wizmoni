import type { ApiKey, BotConversation } from '@prisma/client';
import { keyReaches } from '@/core/api/keys';
import { ApiProblem } from '@/core/api/problems';
import type { ROUTES, RouteBody, RouteName, RouteParams, RouteQuery, RouteResponse, RouteStream } from '@/core/api/routes';
import type { RateLimiter } from '@/services/api/rates';
import type { BotRecord } from '@/services/bots/repo';
import { botById } from '@/services/bots/repo';
import type { WebUpload } from '@/services/bots/web-files';
import { prisma } from '@/services/db/client';
import type { ChatCaller, PageCaller, SecretCaller } from './auth';
import type { ApiRequest, FileReply, StreamReply } from './http';
import type { ConversationHub } from './watch';

/** Long-lived answers of one server: how many each caller holds open, and the work that must finish before the server goes. */
export class OpenWork {
  private readonly held = new Map<string, number>();
  private readonly running = new Set<Promise<unknown>>();

  take(owner: string, limit: number): () => void {
    const now = this.held.get(owner) ?? 0;
    if (now >= limit) throw new ApiProblem('rate_limited', `At most ${limit} streams can be open at once here. Close one first.`, { retryAfter: 5 });
    this.held.set(owner, now + 1);
    let given = false;
    return () => {
      if (given) return;
      given = true;
      const left = (this.held.get(owner) ?? 1) - 1;
      if (left > 0) this.held.set(owner, left);
      else this.held.delete(owner);
    };
  }

  run(work: Promise<unknown>): void {
    const settled = work.catch((error: unknown) => console.error('[wizmoni-api] background work:', error)).finally(() => this.running.delete(settled));
    this.running.add(settled);
  }

  get busy(): number {
    return this.running.size;
  }

  async finish(withinMs: number): Promise<boolean> {
    const done = Promise.allSettled([...this.running]).then(() => true);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), withinMs);
    });
    return Promise.race([done, late]).finally(() => clearTimeout(timer));
  }
}

export interface ApiState {
  version: string;
  hub: ConversationHub;
  limiter: RateLimiter;
  work: OpenWork;
  closing: AbortSignal;
}

type Def<N extends RouteName> = (typeof ROUTES)[N];
type CallerOf<N extends RouteName> = Def<N>['auth'] extends 'secret' ? SecretCaller : Def<N>['auth'] extends 'publishable' ? PageCaller : ChatCaller;
type ReplyOf<N extends RouteName> = N extends 'chat.file' ? FileReply : Def<N> extends { streams: 'always' } ? StreamReply<RouteStream<N>> : Def<N> extends { streams: 'asked' } ? RouteResponse<N> | StreamReply<RouteStream<N>> : RouteResponse<N>;

export interface Context<N extends RouteName> {
  caller: CallerOf<N>;
  params: RouteParams<N>;
  query: RouteQuery<N>;
  body: RouteBody<N>;
  files: WebUpload[];
  request: ApiRequest;
  api: ApiState;
}

export type Handler<N extends RouteName> = (context: Context<N>) => Promise<ReplyOf<N>>;
export type Handlers<N extends RouteName = RouteName> = { [K in N]: Handler<K> };

export async function reachBot(key: ApiKey, botId: string): Promise<BotRecord> {
  const bot = keyReaches(key, botId) ? await botById(botId) : null;
  if (!bot) throw new ApiProblem('bot_not_found', 'This key reaches no bot with that id.');
  return bot;
}

export async function reachConversation(key: ApiKey, botId: string, conversationId: string): Promise<BotConversation> {
  const row = keyReaches(key, botId) ? await prisma.botConversation.findFirst({ where: { id: conversationId, botId, testId: null } }) : null;
  if (!row) throw new ApiProblem('conversation_not_found', 'There is no such conversation.');
  return row;
}

export function byKey(key: ApiKey): { userId: null; name: string; key: string } {
  return { userId: null, name: key.name, key: key.name };
}
