import { z } from 'zod';
import type { SdkOperation, SdkProduct } from './manifest';

/** The protocols of the simulator this console speaks. */
export const LAB_PROTOCOLS: readonly number[] = [1];

export const PAGE_KINDS = ['shop', 'help', 'app', 'blank', 'picture'] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export interface Person {
  id: string;
  name: string;
}

export interface LiveChat {
  apiUrl: string;
  bot: string;
  publishableKey: string;
  token?: string;
  expiresAt?: string;
}

export interface Showing {
  product: string;
  part: string;
  language: string;
  page: { kind: PageKind; mode: 'light' | 'dark'; picture?: string; phone?: { kind: string; mode: 'light' | 'dark' } };
  settings: Record<string, unknown>;
  person?: Person | null;
  subject?: Record<string, unknown>;
  live?: LiveChat | null;
}

export interface LabCall {
  on: SdkOperation['on'];
  path: string;
  args: unknown[];
  gives: SdkOperation['gives'];
}

export interface Letters {
  family: string;
  weight: string;
  range: string;
  bytes: ArrayBuffer;
}

/** What the console tells the simulator. */
export type Order =
  | { type: 'show'; showing: Showing }
  | { type: 'letters'; family: string; letters: Letters[] }
  | { type: 'act'; act: string; text?: string }
  | { type: 'call'; id: string; call: LabCall; isDry?: boolean }
  | { type: 'stop'; id: string }
  | { type: 'check'; id: string; product: SdkProduct; speed?: number; language?: string; only?: number[] }
  | { type: 'speed'; id: string; speed: number | null }
  | { type: 'answer'; id: string; status: number; headers: [string, string][] }
  | { type: 'piece'; id: string; bytes: Uint8Array }
  | { type: 'end'; id: string; error?: string };

const words = z.object({ en: z.string(), tr: z.string().optional() });
const id = z.string().max(200);
const told = z.object({ method: z.string().max(10), path: z.string().max(4_000), body: z.unknown(), headers: z.record(z.string(), z.string()).catch({}) });
export type ToldRequest = z.infer<typeof told>;

const state = z.object({
  isOpen: z.boolean().nullable().catch(null),
  phase: z.string().catch(''),
  activity: z.string().nullable().catch(null),
  unread: z.number().catch(0),
  messages: z.number().nullable().catch(null),
  status: z.string().nullable().catch(null),
  signedIn: z.boolean().catch(false),
  problem: z.string().nullable().catch(null),
});
export type LabState = z.infer<typeof state>;

const failure = z.object({ message: z.string(), code: z.string().optional(), status: z.number().optional(), detail: z.string().optional() });
export type LabFailure = z.infer<typeof failure>;

const tried = z.object({ name: words, about: words.optional().catch(undefined) });
const chapter = tried.extend({ checks: z.array(tried).max(2_000) });
export type LabChapter = z.infer<typeof chapter>;
const place = z.number().int().min(0);

const news = z.union([
  z.object({ type: z.literal('ready'), protocol: z.number(), version: z.string(), products: z.record(z.string(), z.array(z.string())), pages: z.array(z.string()).catch([]), phones: z.array(z.string()).catch([]) }),
  z.object({ type: z.literal('state'), state }),
  z.object({ type: z.literal('event'), name: z.string(), detail: z.unknown() }),
  z.object({ type: z.literal('request'), id, request: told }),
  z.object({ type: z.literal('requested'), id, status: z.number().nullable(), ms: z.number(), answer: z.unknown().optional(), pieces: z.number().optional() }),
  z.object({ type: z.literal('result'), id, kind: z.enum(['value', 'item', 'done']), value: z.unknown().optional() }),
  z.object({ type: z.literal('result'), id, kind: z.literal('failed'), error: failure }),
  z.object({ type: z.literal('result'), id, kind: z.literal('request'), requests: z.array(told) }),
  z.object({ type: z.literal('checking'), id, count: z.number(), chapters: z.array(chapter).max(200).catch([]) }),
  z.object({ type: z.literal('trying'), id, index: place }),
  z.object({ type: z.literal('check'), id, index: place.optional().catch(undefined), check: z.object({ group: words, name: words, ok: z.boolean(), detail: z.string().optional(), ms: z.number() }) }),
  z.object({ type: z.literal('checked'), id }),
  z.object({ type: z.literal('relay'), id, method: z.string(), url: z.string().max(8_000), headers: z.array(z.tuple([z.string(), z.string()])), body: z.unknown().optional() }),
  z.object({ type: z.literal('forget'), id }),
  z.object({ type: z.literal('link'), href: z.string().max(8_000) }),
  z.object({ type: z.literal('problem'), message: z.string() }),
]);
export type News = z.infer<typeof news>;

/** Reads what a version says. It runs somebody else's code as far as the console knows, so nothing is taken as it comes. */
export function readNews(value: unknown): News | null {
  const parsed = news.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export type LabCheck = Extract<News, { type: 'check' }>['check'];

export const SANDBOX = 'allow-scripts allow-forms';
export const ALLOW = 'clipboard-write; focus-without-user-activation';
export const HELLO = 'wizmoni-lab';

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline' https:",
  'img-src data: blob: https: http:',
  'media-src data: blob: https: http:',
  'font-src data: https:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

const STARTER = `(() => {
  const page = String(Math.random());
  addEventListener('message', function boot(event) {
    if (event.source !== parent || !event.data || event.data.type !== 'boot' || event.data.page !== page) return;
    removeEventListener('message', boot);
    try {
      for (const text of event.data.scripts) {
        const script = document.createElement('script');
        script.textContent = text;
        document.head.append(script);
      }
      window.WizmoniLab.start(event.ports[0]);
    } catch (error) {
      event.ports[0].postMessage({ type: 'problem', message: String(error && error.message || error) });
    }
  });
  parent.postMessage({ type: '${HELLO}', page }, '*');
})();`;

/**
 * The page a version runs in. It has no origin of its own, may not reach any address, and learns nothing of the
 * console: the scripts come in through a message, and everything after that goes over one port.
 */
export const LAB_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><title>SDK</title><script>${STARTER}</script></head><body></body></html>`;

/** The only addresses the simulator may reach through the console when it shows a real bot. */
export function chatAddress(live: Pick<LiveChat, 'apiUrl' | 'bot'>, method: string, url: string): URL | null {
  if (!/^(?:GET|POST|DELETE)$/.test(method)) return null;
  try {
    const home = new URL(live.apiUrl);
    const asked = new URL(url);
    if (asked.origin !== home.origin || asked.username || asked.password) return null;
    const path = asked.pathname.slice(home.pathname.replace(/\/+$/, '').length);
    if (!asked.pathname.startsWith(home.pathname.replace(/\/+$/, '')) || !path.startsWith('/v1/chat/')) return null;
    const [, , , first, second] = path.split('/');
    const isShared = first === 'session' || first === 'conversations' || first === 'messages' || first === 'files';
    const isOwn = decodeURIComponent(first ?? '') === live.bot && (second === 'config' || second === 'sessions');
    return isShared || isOwn ? asked : null;
  } catch {
    return null;
  }
}

/** What the API lets a page send. */
const PASSED_ON = new Set(['authorization', 'x-wizmoni-key', 'accept', 'accept-language', 'content-type', 'last-event-id']);
export const passedOn = (headers: readonly (readonly [string, string])[]): [string, string][] => headers.filter(([name]) => PASSED_ON.has(name.toLowerCase())).map(([name, value]) => [name, value]);

/** The body as the version sent it. A form comes as its entries, because a form itself cannot leave the frame. */
export function bodyOf(body: unknown): string | FormData | undefined {
  if (typeof body === 'string') return body;
  if (!Array.isArray(body)) return undefined;
  const form = new FormData();
  for (const row of body as unknown[]) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const [name, value] = row as [string, unknown];
    if (typeof value === 'string') form.append(name, value);
    else if (value instanceof File) form.append(name, value, value.name);
    else if (value instanceof Blob) form.append(name, value);
  }
  return form;
}
