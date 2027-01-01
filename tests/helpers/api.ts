import type { PrismaClient } from '@prisma/client';
import { vi } from 'vitest';
import type { Api, ApiOptions, LogLine } from '@/api/app';
import type { ApiKeyInput } from '@/core/api/keys';
import { MemoryPrisma } from './memory-prisma';

export const SITE = 'https://shop.acme.test';

export interface Sent {
  host: string;
  path: string;
  body: Record<string, unknown>;
}

/** Everything the bots would send out, answered on the spot. Nothing in a test may reach the network. */
export class Outside {
  readonly sent: Sent[] = [];
  private answers = new Map<string, () => { status?: number; json: unknown }>();
  private ts = 100;

  reply(host: string, answer: () => { status?: number; json: unknown }): void {
    this.answers.set(host, answer);
  }

  to(host: string, path = ''): Sent[] {
    return this.sent.filter((item) => item.host === host && item.path.includes(path));
  }

  clear(): void {
    this.sent.length = 0;
    this.answers.clear();
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    const { body } = init ?? {};
    const read = body instanceof URLSearchParams ? Object.fromEntries(body) : typeof body === 'string' && body ? (JSON.parse(body) as Record<string, unknown>) : {};
    this.sent.push({ host: url.host, path: url.pathname, body: read });
    const own = this.answers.get(url.host)?.();
    if (own) return Response.json(own.json, { status: own.status ?? 200 });
    if (url.host === 'slack.com') return Response.json({ ok: true, ts: `${(this.ts += 1)}.000100`, channel: read.channel });
    if (url.host === 'graph.facebook.com') return Response.json({ messages: [{ id: `wamid.${this.sent.length}` }] });
    if (url.host.endsWith('recall.ai')) return Response.json({ id: `recall-${this.sent.length}`, status_changes: [] });
    throw new Error(`the test tried to reach ${url.host}`);
  };
}

export interface Say {
  text: string;
  tools?: { name: string; input: Record<string, unknown> }[];
}

export interface Answered {
  status: number;
  headers: Record<string, string>;
  json: never;
  events: never[];
  text: string;
}

export interface CallOptions {
  headers?: Record<string, string>;
  body?: unknown;
  form?: FormData;
  query?: Record<string, string | number>;
  signal?: AbortSignal;
  address?: string;
  onEvent?: (event: never) => void;
}

export async function connect(): Promise<PrismaClient> {
  process.env.AUTH_SECRET ??= 'tests-only-secret-0123456789abcdef0123456789';
  process.env.ANTHROPIC_API_KEY = 'sk-ant-tests-only';
  process.env.WIZMONI_URL = 'https://console.acme.test';
  if (process.env.WIZMONI_TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.WIZMONI_TEST_DATABASE_URL;
  else (globalThis as { __wizmoniPrisma?: unknown }).__wizmoniPrisma ??= new MemoryPrisma().client();
  return (await import('@/services/db/client')).prisma;
}

export async function makeApi(options: Partial<ApiOptions> = {}): Promise<{ api: Api; log: LogLine[]; errors: unknown[]; call: (method: string, path: string, given?: CallOptions) => Promise<Answered> }> {
  const { createApi } = await import('@/api/app');
  const { ConversationHub } = await import('@/api/watch');
  const { RateLimiter } = await import('@/services/api/rates');
  const log: LogLine[] = [];
  const errors: unknown[] = [];
  const api = createApi({ version: '0.0.0-test', limiter: new RateLimiter(), hub: new ConversationHub(40), log: (line) => log.push(line), report: (error) => errors.push(error), ...options });

  async function call(method: string, path: string, given: CallOptions = {}): Promise<Answered> {
    const form = given.form ? new Response(given.form) : null;
    const raw = form ? Buffer.from(await form.arrayBuffer()) : given.body === undefined ? Buffer.alloc(0) : Buffer.from(typeof given.body === 'string' ? given.body : JSON.stringify(given.body));
    const headers = new Map(Object.entries({ ...(form ? { 'content-type': form.headers.get('content-type') ?? '' } : given.body === undefined ? {} : { 'content-type': 'application/json' }), ...given.headers }).map(([name, value]) => [name.toLowerCase(), value]));
    const response = await api.handle({
      method,
      path,
      query: new URLSearchParams(Object.entries(given.query ?? {}).map(([name, value]) => [name, String(value)])),
      address: given.address ?? '203.0.113.9',
      nearest: given.address ?? '203.0.113.9',
      signal: given.signal ?? new AbortController().signal,
      header: (name) => headers.get(name.toLowerCase()) ?? null,
      raw: async () => raw,
    });
    if (response.body && typeof response.body === 'object' && !(response.body instanceof Uint8Array)) {
      const events: unknown[] = [];
      let text = '';
      for await (const chunk of response.body) {
        text += chunk;
        const data = /^data: (.+)$/m.exec(chunk)?.[1];
        if (!data) continue;
        const event = JSON.parse(data) as never;
        events.push(event);
        given.onEvent?.(event);
      }
      return { status: response.status, headers: response.headers, json: null as never, events: events as never[], text };
    }
    const text = response.body instanceof Uint8Array ? Buffer.from(response.body).toString('utf8') : (response.body ?? '');
    return { status: response.status, headers: response.headers, json: (response.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null) as never, events: [], text };
  }

  return { api, log, errors, call };
}

export async function makeKey(input: Partial<ApiKeyInput> & { kind: 'secret' | 'publishable' }): Promise<{ id: string; key: string; auth: Record<string, string> }> {
  const { API_SCOPES, apiKeyInputSchema } = await import('@/core/api/keys');
  const { createApiKey } = await import('@/services/api/keys');
  const made = await createApiKey(apiKeyInputSchema.parse({ name: `${input.kind} key`, allBots: !input.botIds, ...(input.kind === 'secret' ? { scopes: [...API_SCOPES] } : { origins: [SITE] }), ...input }), null);
  return { id: made.row.id, key: made.key, auth: input.kind === 'secret' ? { authorization: `Bearer ${made.key}` } : { 'x-wizmoni-key': made.key, origin: SITE } };
}

export async function makeBot(prisma: PrismaClient, given: { name: string; audience?: 'internal' | 'external'; config?: Record<string, unknown>; web?: Record<string, unknown> | null; slack?: Record<string, unknown> | null; whatsapp?: Record<string, unknown> | null; meet?: Record<string, unknown> | null }) {
  const { botFormSchema } = await import('@/core/bots/model');
  const { encryptJson } = await import('@/services/auth/crypto');
  const form = botFormSchema.parse({ name: given.name, purpose: given.audience === 'internal' ? 'team' : 'support', config: given.config ?? {} });
  const bot = await prisma.bot.create({ data: { name: form.name, purpose: form.purpose, audience: given.audience ?? 'external', enabled: true, config: form.config as object } });
  const secrets = {
    web: { seed: 'seed-seed-seed-seed-seed' },
    slack: { botToken: 'xoxb-1111111111-abcdef', appToken: 'xapp-1-A111-222-abcdef' },
    whatsapp: { accessToken: 'token-token-token-token-token', appSecret: 'secret-secret-secret', verifyToken: 'verify-verify-verify' },
    meet: { apiKey: 'recall-key-recall-key', webhookSecret: 'whsec_c2VjcmV0LXNlY3JldC1zZWNyZXQ=', statusSecret: '' },
  };
  const channels: Record<string, string> = {};
  for (const provider of ['web', 'slack', 'whatsapp', 'meet'] as const) {
    const config = given[provider];
    if (!config) continue;
    channels[provider] = (await prisma.botChannel.create({ data: { botId: bot.id, provider, enabled: true, config: config as object, secret: encryptJson(secrets[provider]), externalId: `${provider}:${bot.id}` } })).id;
  }
  return { bot, channels };
}

export async function until<T>(read: () => T | Promise<T>, good: (value: T) => boolean = Boolean, ms = 3_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (good(value)) return value;
    if (Date.now() > end) throw new Error('waited too long');
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

export function stopTheNetwork(): Outside {
  const outside = new Outside();
  vi.stubGlobal('fetch', outside.fetch);
  return outside;
}
