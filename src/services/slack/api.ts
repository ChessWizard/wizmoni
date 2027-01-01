import { slackFileUrl } from '@/core/slack/events';
import { readCapped } from '@/services/ingest/body';

const BASE = 'https://slack.com/api/';
const TIMEOUT_MS = 15_000;
const FILE_TIMEOUT_MS = 30_000;

export class SlackError extends Error {
  constructor(
    readonly method: string,
    readonly code: string,
  ) {
    super(`Slack ${method}: ${code}`);
    this.name = 'SlackError';
  }
}

export type SlackParams = Record<string, string | number | boolean | object | null | undefined>;

export async function slackCall<T extends Record<string, unknown> = Record<string, unknown>>(token: string, method: string, params: SlackParams = {}): Promise<T> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    body.set(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  let response: Response;
  try {
    response = await fetch(`${BASE}${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new SlackError(method, error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  if (response.status === 429) throw new SlackError(method, 'ratelimited');
  const json = (await response.json().catch(() => null)) as (T & { ok?: boolean; error?: string }) | null;
  if (!json) throw new SlackError(method, `http_${response.status}`);
  if (!json.ok) throw new SlackError(method, json.error ?? 'unknown_error');
  return json;
}

export interface SlackClient {
  postMessage(input: { channel: string; threadTs?: string | null; text: string; blocks?: object[] }): Promise<{ ts: string }>;
  updateMessage(input: { channel: string; ts: string; text: string; blocks?: object[] }): Promise<void>;
  postEphemeral(input: { channel: string; user: string; threadTs?: string | null; text: string }): Promise<void>;
  userEmail(user: string): Promise<{ email: string | null; deleted: boolean; bot: boolean; name?: string }>;
  file(url: string, limit: number): Promise<Buffer>;
}

async function slackFile(token: string, url: string, limit: number): Promise<Buffer> {
  if (!slackFileUrl(url)) throw new SlackError('files', 'outside_file');
  let response: Response;
  try {
    response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, redirect: 'manual', signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
  } catch (error) {
    throw new SlackError('files', error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  const refused = response.status >= 300 && response.status < 400;
  if (!response.ok || refused) {
    await response.body?.cancel().catch(() => undefined);
    throw new SlackError('files', refused || response.status === 401 || response.status === 403 ? 'missing_scope' : `http_${response.status}`);
  }
  const data = await readCapped(response, limit);
  if (!data) throw new SlackError('files', 'too_large');
  if (/^\s*<!doctype html/i.test(data.toString('latin1', 0, 64)) && !/\.html?(?:$|\?)/i.test(url)) throw new SlackError('files', 'missing_scope');
  return data;
}

export function slackClient(botToken: string): SlackClient {
  return {
    async postMessage({ channel, threadTs, text, blocks }) {
      const result = await slackCall<{ ts: string }>(botToken, 'chat.postMessage', { channel, thread_ts: threadTs ?? undefined, text, blocks, unfurl_links: false, unfurl_media: false });
      return { ts: String(result.ts) };
    },
    async updateMessage({ channel, ts, text, blocks }) {
      await slackCall(botToken, 'chat.update', { channel, ts, text, blocks });
    },
    async postEphemeral({ channel, user, threadTs, text }) {
      await slackCall(botToken, 'chat.postEphemeral', { channel, user, thread_ts: threadTs ?? undefined, text });
    },
    async userEmail(user) {
      const result = await slackCall<{ user?: { deleted?: boolean; is_bot?: boolean; real_name?: string; profile?: { email?: string; display_name?: string; real_name?: string } } }>(botToken, 'users.info', { user });
      const { profile } = result.user ?? {};
      return { email: profile?.email?.trim().toLowerCase() || null, deleted: Boolean(result.user?.deleted), bot: Boolean(result.user?.is_bot), name: profile?.real_name?.trim() || result.user?.real_name?.trim() || profile?.display_name?.trim() || '' };
    },
    file: (url, limit) => slackFile(botToken, url, limit),
  };
}

export interface SlackIdentity {
  teamId: string;
  teamName: string;
  botUserId: string;
  botId: string | null;
}

export async function checkTokens(botToken: string, appToken: string): Promise<SlackIdentity> {
  const auth = await slackCall<{ team_id?: string; team?: string; user_id?: string; bot_id?: string }>(botToken, 'auth.test');
  await slackCall(appToken, 'apps.connections.open');
  return { teamId: String(auth.team_id ?? ''), teamName: String(auth.team ?? ''), botUserId: String(auth.user_id ?? ''), botId: auth.bot_id ? String(auth.bot_id) : null };
}

export async function openSocketUrl(appToken: string): Promise<string> {
  const result = await slackCall<{ url?: string }>(appToken, 'apps.connections.open');
  if (!result.url) throw new SlackError('apps.connections.open', 'no_url');
  return result.url;
}
