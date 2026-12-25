import { API_HEADERS, refuse } from '@/services/onprem/api';
import type { RemoteSession } from './tunnel';
import { sessionById } from './tunnel';

export const HELLO_MAX = 512 * 1024;
export const PUSH_MAX = 4 * 1024 * 1024;

const WINDOW_MS = 60_000;
const MAX_GREETINGS = 40;
const greetings = new Map<string, { since: number; count: number }>();

export function tooManyGreetings(address: string | null, now = Date.now()): boolean {
  const key = address ?? '';
  const known = greetings.get(key);
  if (!known || now - known.since > WINDOW_MS) {
    if (greetings.size > 2_000) greetings.clear();
    greetings.set(key, { since: now, count: 1 });
    return false;
  }
  known.count += 1;
  return known.count > MAX_GREETINGS;
}

export function sessionOf(request: Request): RemoteSession | Response {
  return sessionById(request.headers.get('x-session')) ?? refuse('This session is over. Connect again.', 410, 'session');
}

export function bytes(body: Buffer): Response {
  return new Response(new Uint8Array(body), { status: 200, headers: { ...API_HEADERS, 'cache-control': 'no-store, no-transform', 'content-type': 'application/octet-stream', 'x-accel-buffering': 'no' } });
}
