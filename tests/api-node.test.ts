import type { Server } from 'node:http';
import { request as send } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect as dial } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Api } from '@/api/app';
import type { ApiRequest, ApiResponse } from '@/api/http';
import { jsonResponse } from '@/api/http';
import { nodeServer } from '@/api/node';
import { EventQueue, serverSent } from '@/api/stream';
import { RateLimiter } from '@/services/api/rates';

const errors: unknown[] = [];
const seen: { address: string | null; nearest: string | null; path: string; method: string }[] = [];
let server: Server;
let trusting: Server;
let gone = 0;

async function answer(request: ApiRequest): Promise<ApiResponse> {
  seen.push({ address: request.address, nearest: request.nearest, path: request.path, method: request.method });
  if (request.path === '/size') return jsonResponse(200, { bytes: (await request.raw(1_000)).length });
  if (request.path === '/broken') throw new Error('broken');
  if (request.path === '/stream') {
    const queue = new EventQueue<number>(() => (gone += 1));
    const timer = setInterval(() => queue.push(Date.now()), 5);
    request.signal.addEventListener('abort', () => clearInterval(timer));
    return { status: 200, headers: { 'content-type': 'text/event-stream' }, body: serverSent(queue, { write: (data) => ({ data }), signal: request.signal }) };
  }
  return jsonResponse(200, { ok: true });
}

const api = { handle: (request: ApiRequest) => answer(request).catch((error: Error) => (error.name === 'BodyTooLarge' ? jsonResponse(413, { too: 'large' }, { connection: 'close' }) : Promise.reject(error))) } as unknown as Api;
const listen = (item: Server) => new Promise<void>((resolve) => item.listen(0, '127.0.0.1', resolve));
const urlOf = (item: Server) => `http://127.0.0.1:${(item.address() as AddressInfo).port}`;

beforeAll(async () => {
  server = nodeServer(api, { proxyHeader: null }, (error) => errors.push(error));
  trusting = nodeServer(api, { proxyHeader: 'x-forwarded-for' }, (error) => errors.push(error));
  await Promise.all([listen(server), listen(trusting)]);
});

afterAll(() => {
  for (const item of [server, trusting]) {
    item.closeAllConnections();
    item.close();
  }
});

describe('the API on a socket', () => {
  it('reads addresses from the proxy only when it is told to', async () => {
    const headers = { 'x-forwarded-for': '198.51.100.7, 192.0.2.44', 'x-real-ip': '198.51.100.7' };
    await fetch(`${urlOf(server)}/v1/bots/`, { headers });
    expect(seen.at(-1)).toEqual({ address: '127.0.0.1', nearest: '198.51.100.7', path: '/v1/bots', method: 'GET' });
    await fetch(`${urlOf(trusting)}/`, { headers });
    expect(seen.at(-1)?.address).toBe('192.0.2.44');
    await fetch(`${urlOf(trusting)}/`, { headers: { 'x-real-ip': '198.51.100.7' } });
    expect(seen.at(-1)?.address).toBe('127.0.0.1');
    await fetch(`${urlOf(server)}/`, { headers: { 'x-forwarded-for': 'not-an-address' } });
    expect(seen.at(-1)?.nearest).toBe('127.0.0.1');
  });

  it('refuses a body that is too large, whether or not it says so first', async () => {
    expect(await (await fetch(`${urlOf(server)}/size`, { method: 'POST', body: 'x'.repeat(900) })).json()).toEqual({ bytes: 900 });
    expect((await fetch(`${urlOf(server)}/size`, { method: 'POST', body: 'x'.repeat(2_000) })).status).toBe(413);
    const status = await new Promise<number>((resolve, reject) => {
      const request = send(`${urlOf(server)}/size`, { method: 'POST', headers: { 'transfer-encoding': 'chunked' } }, (response) => resolve(response.statusCode ?? 0));
      request.on('error', reject);
      for (let index = 0; index < 5; index += 1) request.write('x'.repeat(500));
      request.end();
    });
    expect(status).toBe(413);
  });

  it('sends headers without a body to HEAD', async () => {
    const response = await fetch(`${urlOf(server)}/`, { method: 'HEAD' });
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.text()).toBe('');
  });

  it('streams until the reader leaves, then lets go', async () => {
    const leave = new AbortController();
    const response = await fetch(`${urlOf(server)}/stream`, { signal: leave.signal });
    const reader = response.body?.getReader();
    const first = new TextDecoder().decode((await reader?.read())?.value);
    expect(first).toContain(': open');
    const before = gone;
    leave.abort();
    for (let tries = 0; tries < 100 && gone === before; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    expect(gone).toBe(before + 1);
  });

  it('answers nonsense with 400 and stays up', async () => {
    const reply = await new Promise<string>((resolve) => {
      const socket = dial((server.address() as AddressInfo).port, '127.0.0.1', () => socket.write('NOT HTTP\r\n\r\n'));
      socket.on('data', (data) => resolve(data.toString()));
    });
    expect(reply).toContain('400 Bad Request');
    expect((await fetch(`${urlOf(server)}/broken`)).status).toBe(400);
    expect(errors.map((error) => (error as Error).message)).toEqual(['broken']);
    expect((await fetch(`${urlOf(server)}/`)).status).toBe(200);
  });
});

describe('events on their way to a reader', () => {
  it('hands them over in order and ends', async () => {
    const queue = new EventQueue<string>();
    queue.push('a');
    queue.push('b');
    queue.end();
    queue.push('late');
    expect([await queue.next(10), await queue.next(10), await queue.next(10)]).toEqual([{ kind: 'item', item: 'a' }, { kind: 'item', item: 'b' }, { kind: 'end' }]);
  });

  it('keeps a quiet line open and closes it once', async () => {
    let closed = 0;
    const queue = new EventQueue<{ n: number }>(() => (closed += 1));
    const leave = new AbortController();
    const chunks: string[] = [];
    for await (const chunk of serverSent(queue, { write: (event) => ({ id: String(event.n), data: event }), signal: leave.signal, pingMs: 5 })) {
      chunks.push(chunk);
      if (chunks.length === 2) queue.push({ n: 7 });
      if (chunk.startsWith('id:')) leave.abort();
    }
    queue.close();
    expect(chunks.slice(0, 2)).toEqual([': open\n\n', ': ping\n\n']);
    expect(chunks.at(-1)).toBe('id: 7\ndata: {"n":7}\n\n');
    expect(closed).toBe(1);
  });

  it('lets go of a reader that cannot keep up', async () => {
    const queue = new EventQueue<number>();
    for (let index = 0; index < 2_001; index += 1) queue.push(index);
    let last = await queue.next(1);
    let count = 0;
    while (last.kind === 'item') {
      count += 1;
      last = await queue.next(1);
    }
    expect([count, last.kind]).toEqual([2_000, 'end']);
  });
});

describe('request limits', () => {
  it('counts together with the other servers and starts over each window', async () => {
    const shared = new Map<string, number>();
    const store = { add: async (key: string, window: Date, count: number) => shared.set(`${key}${window.getTime()}`, (shared.get(`${key}${window.getTime()}`) ?? 0) + count).get(`${key}${window.getTime()}`) as number };
    const [one, two] = [new RateLimiter(store, 0), new RateLimiter(store, 0)];
    const verdicts = [];
    for (let index = 0; index < 6; index += 1) verdicts.push(await (index % 2 ? one : two).hit('k', 4, 60_000, 1_000 + index));
    expect(verdicts.map((verdict) => verdict.allowed)).toEqual([true, true, true, true, false, false]);
    expect(verdicts[0]).toMatchObject({ limit: 4, remaining: 3, resetAt: 60_000 });
    expect((await one.hit('k', 4, 60_000, 60_001)).allowed).toBe(true);
  });

  it('asks the database only now and then, and goes on alone without it', async () => {
    let writes = 0;
    const calm = new RateLimiter({ add: async (_key, _window, count) => ((writes += 1), count) }, 1_000);
    for (let index = 0; index < 50; index += 1) await calm.hit('k', 1_000, 60_000, 10_000 + index);
    expect(writes).toBe(1);
    const alone = new RateLimiter({ add: () => Promise.reject(new Error('down')) }, 0);
    const allowed = [];
    for (let index = 0; index < 4; index += 1) allowed.push((await alone.hit('k', 2, 60_000, 1_000)).allowed);
    expect(allowed).toEqual([true, true, false, false]);
  });
});
