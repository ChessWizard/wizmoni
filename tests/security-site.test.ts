import type { Server } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INPUT_CHECKS } from '@/core/security/inputs';
import { PROBE_CHECKS, siteOutcomes } from '@/core/security/sites';
import type { Reachable } from '@/services/hosts/access';
import type { GatherContext } from '@/services/security/context';
import { portsGather } from '@/services/security/port-reads';
import { readSites } from '@/services/security/site-reads';

const KEY = ['sk', 'live', '4eC39HqLyjWDarjtT1zdp7dc'].join('_');
const PAGES = ['security.web.leak', 'security.web.forms', 'security.web.cache', 'security.web.internal', 'security.web.scripts', 'security.web.libraries', 'security.web.default_page', 'security.web.jwt'];

let weak: Server;
let careful: Server;
const asked: { method: string; url: string; agent: string }[] = [];

function escaped(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

beforeAll(async () => {
  weak = createServer((request, response) => {
    const raw = request.url ?? '/';
    asked.push({ method: request.method ?? '', url: raw, agent: String(request.headers['user-agent']) });
    const html = (body: string, status = 200, headers: Record<string, string> = {}) => response.writeHead(status, { 'content-type': 'text/html', ...headers }).end(body);
    if (/\.\.%2f|%2e%2e/i.test(raw)) return void response.writeHead(200, { 'content-type': 'text/plain' }).end('root:x:0:0:root:/root:/bin/bash\n');
    const url = new URL(raw, 'http://shop.local');
    const broken = [...url.searchParams.values()].find((value) => /^1'$/.test(value));
    if (url.pathname === '/products' && broken) return void html("<h1>Error</h1> You have an error in your SQL syntax near '''");
    if (url.pathname === '/search') return void html(`<p>Nothing for ${url.searchParams.get('q') ?? ''}</p>`);
    if (url.pathname === '/graphql') return void response.writeHead(200, { 'content-type': 'application/json' }).end('{"data":{"__schema":{"queryType":{"name":"Query"}}}}');
    if (url.pathname === '/phpmyadmin/') return void html('<title>phpMyAdmin</title>');
    if (url.pathname === '/app.js') return void response.writeHead(200, { 'content-type': 'text/javascript' }).end(`/*! jQuery v1.12.4 */ const pay="${KEY}"; fetch("http://10.0.3.4:8080/api");`);
    if (url.pathname === '/') {
      const host = request.headers['x-forwarded-host'];
      return void html(`<!doctype html><script src="/app.js"></script><script src="https://cdn.example.net/x.js"></script><base href="https://${host ?? 'shop.local'}/"><a href="/products?category=1">a</a><a href="/search?q=1">b</a><form action="/login"><input type="password" name="p"></form>`);
    }
    return void html('Not found', 404);
  });
  careful = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://shop.local');
    response.writeHead(url.pathname === '/' ? 200 : 404, { 'content-type': 'text/html', 'cache-control': 'no-store' }).end(`<!doctype html><title>Shop</title><p>${escaped(url.searchParams.get('q') ?? url.pathname)}</p><a href="/?q=1">a</a>`);
  });
});

afterAll(() => {
  weak.close();
  careful.close();
});

function context(url: string, chosen: readonly string[], depth: GatherContext['depth'] = 'deep'): GatherContext {
  return { target: { kind: 'webapp', config: { url, health: { target: url } }, secret: {} } as unknown as Reachable, now: Date.now(), depth, marker: 'abcdef123456', chosen: new Set(chosen) };
}

describe('reading a real site', () => {
  it('finds what is wrong with a weak one', async () => {
    const chosen = [...PAGES, ...PROBE_CHECKS, ...INPUT_CHECKS];
    const place = context(await listen(weak), chosen);
    const outcomes = siteOutcomes('webapp', await readSites(place.target, place), place.chosen);
    const failed = Object.fromEntries(outcomes.filter((item) => item.state === 'fail').map((item) => [item.key, item.severity]));
    expect(failed).toEqual({
      'security.web.forms': 'CRIT',
      'security.web.scripts': 'WARN',
      'security.web.cache': 'INFO',
      'security.web.internal': 'INFO',
      'security.web.leak': 'CRIT',
      'security.web.libraries': expect.stringMatching(/WARN|INFO/),
      'security.web.host_header': 'WARN',
      'security.web.reflection': 'CRIT',
      'security.web.sql_error': 'CRIT',
      'security.web.traversal': 'CRIT',
      'security.web.consoles': 'WARN',
      'security.web.graphql': 'WARN',
    });
    expect(outcomes.filter((item) => item.state === 'error')).toEqual([]);
    expect(JSON.stringify(outcomes)).not.toContain(KEY);
  });

  it('only reads, and says who it is', () => {
    expect(new Set(asked.map((item) => item.method))).toEqual(new Set(['GET', 'OPTIONS', 'TRACE']));
    expect(asked.every((item) => item.agent === 'wizmoni-security-check/abcdef123456')).toBe(true);
    expect(asked.some((item) => item.url.includes('..%2f'))).toBe(true);
  });

  it('finds nothing in a careful one', async () => {
    const place = context(await listen(careful), [...PAGES, ...PROBE_CHECKS, ...INPUT_CHECKS]);
    const outcomes = siteOutcomes('webapp', await readSites(place.target, place), place.chosen);
    expect(outcomes.filter((item) => item.state !== 'pass').map((item) => [item.key, item.state])).toEqual([]);
  });

  it('sends no probes in a standard scan', async () => {
    asked.length = 0;
    const url = `http://127.0.0.1:${(weak.address() as AddressInfo).port}`;
    const place = context(url, [...PAGES, ...PROBE_CHECKS, ...INPUT_CHECKS], 'standard');
    const [facts] = await readSites(place.target, place);
    expect([facts.probes, facts.inputs]).toEqual([null, null]);
    expect(asked.map((item) => item.url)).toEqual(['/', '/app.js']);
  });

  it('does not knock on the ports of a private address', async () => {
    const [outcome] = await portsGather(context('http://127.0.0.1:1', ['security.host.ports']), null);
    expect(outcome).toMatchObject({ state: 'skip', reason: 'privateAddress' });
  });
});
