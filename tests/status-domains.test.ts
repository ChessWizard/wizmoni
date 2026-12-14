import { afterEach, describe, expect, it, vi } from 'vitest';

const dns = vi.hoisted(() => ({ addresses: [] as string[] }));

vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => {
    if (!dns.addresses.length) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    return dns.addresses.map((address) => ({ address, family: 4 }));
  }),
}));
vi.mock('@/services/db/client', () => ({ prisma: {} }));

import { checkStatusDomain, domainToken } from '@/services/status/domains';

type Answer = { status: number; body: string } | Error;

function serve(answers: Record<string, Answer>) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      calls.push(url);
      const answer = answers[url.split('://')[0]];
      if (!answer) throw new Error('unexpected');
      if (answer instanceof Error) throw answer;
      return new Response(answer.body, { status: answer.status });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  dns.addresses = [];
});

describe('custom domain check', () => {
  const token = domainToken('page-1');

  it('gives a stable token per page', () => {
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(domainToken('page-1')).toBe(token);
    expect(domainToken('page-2')).not.toBe(token);
  });

  it('stops at DNS when the name does not resolve', async () => {
    const calls = serve({});
    expect(await checkStatusDomain('page-1', 'status.acme.io')).toEqual({ domain: 'status.acme.io', addresses: [], https: 'error', http: 'skipped', detail: 'dns' });
    expect(calls).toEqual([]);
  });

  it('passes when the token comes back over HTTPS', async () => {
    dns.addresses = ['203.0.113.7'];
    const calls = serve({ https: { status: 200, body: `${token}\n` } });
    expect(await checkStatusDomain('page-1', 'status.acme.io')).toEqual({ domain: 'status.acme.io', addresses: ['203.0.113.7'], https: 'ok', http: 'skipped', detail: null });
    expect(calls).toEqual(['https://status.acme.io/.well-known/wizmoni-status']);
  });

  it('tells plain HTTP only, another site and an unreachable host apart', async () => {
    dns.addresses = ['203.0.113.7'];
    serve({ https: Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }), http: { status: 200, body: token } });
    expect(await checkStatusDomain('page-1', 'status.acme.io')).toMatchObject({ https: 'error', http: 'ok', detail: 'ECONNREFUSED' });
    serve({ https: { status: 404, body: 'nginx' }, http: { status: 404, body: 'nginx' } });
    expect(await checkStatusDomain('page-1', 'status.acme.io')).toMatchObject({ https: 'other', http: 'other', detail: 'HTTP 404' });
    serve({ https: { status: 200, body: domainToken('page-2') }, http: new Error('down') });
    expect(await checkStatusDomain('page-1', 'status.acme.io')).toMatchObject({ https: 'other', http: 'error', detail: 'HTTP 200' });
  });
});
