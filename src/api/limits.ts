import type { RouteName } from '@/core/api/routes';
import { ApiProblem } from '@/core/api/problems';
import { apiDigest } from '@/services/api/keys';
import type { RateLimiter, RateVerdict } from '@/services/api/rates';
import type { Caller } from './auth';
import type { ApiRequest } from './http';

const MINUTE = 60_000;
const DAY = 86_400_000;
export const DEFAULT_KEY_RATE = 1_200;

interface Rule {
  key: string;
  limit: number;
  window: number;
}

export function keyRate(value = process.env.WIZMONI_API_RATE): number {
  const wanted = Number(value);
  return Number.isInteger(wanted) && wanted > 0 ? wanted : DEFAULT_KEY_RATE;
}

function near(request: Pick<ApiRequest, 'nearest'>): string {
  return request.nearest ? apiDigest(`ip:${request.nearest}`).slice(0, 22) : 'unknown';
}

export function rulesFor(name: RouteName, caller: Caller, request: Pick<ApiRequest, 'nearest'>): Rule[] {
  const rate = keyRate();
  if (caller.kind === 'secret') return [{ key: `key:${caller.key.id}`, limit: rate, window: MINUTE }, ...(name === 'bots.ask' ? [{ key: `ask:${caller.key.id}`, limit: Math.max(1, Math.round(rate / 10)), window: MINUTE }] : [])];
  if (caller.kind === 'publishable') {
    if (name !== 'chat.start') return [{ key: `page:${near(request)}`, limit: 1_200, window: MINUTE }];
    return [
      { key: `start:${near(request)}`, limit: 30, window: MINUTE },
      { key: `starts:${near(request)}`, limit: 500, window: DAY },
      { key: `opens:${caller.key.id}`, limit: rate, window: MINUTE },
    ];
  }
  const { id, contactKey, botId } = caller.session;
  return [{ key: `chat:${id}`, limit: 240, window: MINUTE }, ...(name === 'chat.send' ? [{ key: `send:${botId}:${contactKey}`, limit: 20, window: MINUTE }] : name === 'chat.person' ? [{ key: `person:${botId}:${contactKey}`, limit: 5, window: MINUTE }] : [])];
}

export function rateHeaders(verdict: RateVerdict, now = Date.now()): Record<string, string> {
  return { 'ratelimit-limit': String(verdict.limit), 'ratelimit-remaining': String(verdict.remaining), 'ratelimit-reset': String(Math.max(0, Math.ceil((verdict.resetAt - now) / 1000))) };
}

export async function spend(limiter: RateLimiter, rules: readonly Rule[], now = Date.now()): Promise<Record<string, string>> {
  let tightest: RateVerdict | null = null;
  for (const rule of rules) {
    const verdict = await limiter.hit(rule.key, rule.limit, rule.window, now);
    if (!verdict.allowed) throw new ApiProblem('rate_limited', 'Too many requests. Slow down and try again.', { retryAfter: Math.max(1, Math.ceil((verdict.resetAt - now) / 1000)) });
    if (!tightest || verdict.remaining < tightest.remaining) tightest = verdict;
  }
  return tightest ? rateHeaders(tightest, now) : {};
}
