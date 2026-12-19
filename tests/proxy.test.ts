import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ headers: new Headers(), pages: [] as { id: string; slug: string; domain: string | null }[], centers: [] as { id: string; slug: string; domain: string | null }[], queries: 0 }));

vi.mock('next/headers', () => ({ headers: async () => state.headers }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('notFound');
  },
}));
vi.mock('@/services/auth/session', () => ({ currentUser: async () => null }));
vi.mock('@/services/db/client', () => ({
  prisma: {
    statusPage: {
      findMany: async () => {
        state.queries += 1;
        return state.pages.filter((page) => page.domain);
      },
    },
    dashboardShare: { findMany: async () => [] },
    helpCenter: { findMany: async () => state.centers.filter((center) => center.domain) },
  },
}));

import { config, proxy } from '@/proxy';
import { forgetHelpDomains, helpDomainToken } from '@/services/help/domains';
import { domainToken, forgetStatusDomains } from '@/services/status/domains';

afterEach(() => {
  state.headers = new Headers();
  state.pages = [];
  state.centers = [];
  state.queries = 0;
  forgetStatusDomains();
  forgetHelpDomains();
});

describe('return path proxy', () => {
  it('hands the page and its query to the screens', async () => {
    const response = await proxy(new NextRequest('http://localhost:3200/p/pay/incidents/12?tab=timeline'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-request-x-wizmoni-return-path')).toBe('/p/pay/incidents/12?tab=timeline');
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).toContain('x-wizmoni-return-path');
  });

  it('replaces a path the browser sent itself', async () => {
    const response = await proxy(new NextRequest('http://localhost:3200/p/pay/insights', { headers: { 'x-wizmoni-return-path': '/p/other' } }));
    expect(response.headers.get('x-middleware-request-x-wizmoni-return-path')).toBe('/p/pay/insights');
  });

  it('drops a sent path when the page has none to give', async () => {
    const response = await proxy(new NextRequest(`http://localhost:3200/p/${'a'.repeat(400)}`, { headers: { 'x-wizmoni-return-path': '/p/other' } }));
    expect(response.headers.get('x-middleware-request-x-wizmoni-return-path')).toBeNull();
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).not.toContain('x-wizmoni-return-path');
  });

  it('runs for pages, never for the API or static assets', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ['/', '/projects', '/p/pay/incidents/12', '/p/pay/dashboards', '/oncall', '/settings', '/status/pay', '/login', '/feed', '/status.json', '/.well-known/wizmoni-status']) expect(matcher.test(path), path).toBe(true);
    for (const path of ['/api/search', '/api/status/pay', '/_next/static/chunks/a.js', '/icons/icon-192.png', '/sw.js', '/offline.html', '/manifest.webmanifest', '/favicon.svg', '/robots.txt']) expect(matcher.test(path), path).toBe(false);
  });

  it('strips a status domain header the browser sent itself', async () => {
    const response = await proxy(new NextRequest('http://localhost:3200/p/pay', { headers: { 'x-wizmoni-status-domain': 'status.acme.io' } }));
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).not.toContain('x-wizmoni-status-domain');
  });
});

describe('custom status domains', () => {
  const page = { id: 'page-1', slug: 'pay', domain: 'status.acme.io' };

  it('serves the status page at the root of its domain', async () => {
    state.pages = [page];
    const response = await proxy(new NextRequest('http://status.acme.io/'));
    expect(new URL(response.headers.get('x-middleware-rewrite') ?? '').pathname).toBe('/status/pay');
    expect(response.headers.get('x-middleware-request-x-wizmoni-status-domain')).toBe('status.acme.io');
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).not.toContain('x-wizmoni-return-path');
  });

  it('maps the feed and the JSON onto the domain', async () => {
    state.pages = [page];
    const feed = await proxy(new NextRequest('http://status.acme.io/feed'));
    expect(new URL(feed.headers.get('x-middleware-rewrite') ?? '').pathname).toBe('/api/status/pay/feed');
    const json = await proxy(new NextRequest('http://status.acme.io/status.json?x=1'));
    const target = new URL(json.headers.get('x-middleware-rewrite') ?? '');
    expect(target.pathname).toBe('/api/status/pay');
    expect(target.search).toBe('');
  });

  it('answers the verification file with the page token', async () => {
    state.pages = [page];
    const response = await proxy(new NextRequest('http://status.acme.io/.well-known/wizmoni-status'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(domainToken('page-1'));
  });

  it('keeps the console out of the status domain', async () => {
    state.pages = [page];
    for (const path of ['/login', '/p/pay/settings', '/status/other', '/projects']) {
      const response = await proxy(new NextRequest(`http://status.acme.io${path}`));
      expect(response.status, path).toBe(404);
    }
  });

  it('prefers the forwarded host and ignores ports and case', async () => {
    state.pages = [page];
    const response = await proxy(new NextRequest('http://localhost:3200/', { headers: { 'x-forwarded-host': 'Status.Acme.io:443, proxy.internal' } }));
    expect(new URL(response.headers.get('x-middleware-rewrite') ?? '').pathname).toBe('/status/pay');
  });

  it('leaves other hosts on the console and skips the lookup for local ones', async () => {
    state.pages = [page];
    const other = await proxy(new NextRequest('http://console.acme.io/p/pay'));
    expect(other.headers.get('x-middleware-next')).toBe('1');
    expect(state.queries).toBe(1);
    await proxy(new NextRequest('http://console.acme.io/p/pay'));
    expect(state.queries).toBe(1);
    forgetStatusDomains();
    await proxy(new NextRequest('http://127.0.0.1:3200/p/pay'));
    expect(state.queries).toBe(0 + 1);
  });
});

describe('sign-in redirect for screens', () => {
  it('sends a signed-out visitor to sign in with the page to come back to', async () => {
    state.headers = new Headers({ 'x-wizmoni-return-path': '/p/pay/incidents/12?tab=timeline' });
    const { requireUser } = await import('@/services/auth/guard');
    await expect(requireUser()).rejects.toThrow('redirect:/login?next=%2Fp%2Fpay%2Fincidents%2F12%3Ftab%3Dtimeline');
  });

  it('uses the plain sign-in page without a usable path', async () => {
    const { requireUser, signInPath } = await import('@/services/auth/guard');
    await expect(requireUser()).rejects.toThrow(/^redirect:\/login$/);
    state.headers = new Headers({ 'x-wizmoni-return-path': '//evil.example' });
    expect(await signInPath()).toBe('/login');
    state.headers = new Headers({ 'x-wizmoni-return-path': '/' });
    expect(await signInPath()).toBe('/login');
  });
});

describe('custom help center domains', () => {
  const center = { id: 'center-1', slug: 'acme-help', domain: 'help.acme.io' };
  const rewritten = (response: Response) => new URL(response.headers.get('x-middleware-rewrite') ?? 'http://none/');

  it('serves the home page, the pages and the search on the domain', async () => {
    state.centers = [center];
    const home = await proxy(new NextRequest('http://help.acme.io/'));
    expect(rewritten(home).pathname).toBe('/help/acme-help');
    expect(home.headers.get('x-middleware-request-x-wizmoni-help-domain')).toBe('help.acme.io');
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/send-messages'))).pathname).toBe('/help/acme-help/send-messages');
    const search = rewritten(await proxy(new NextRequest('http://help.acme.io/search?q=AUTH_001')));
    expect(search.pathname).toBe('/help/acme-help/search');
    expect(search.searchParams.get('q')).toBe('AUTH_001');
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/send-messages?utm=x'))).search).toBe('');
  });

  it('serves the other languages under their code', async () => {
    state.centers = [center];
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/de'))).pathname).toBe('/help/acme-help/de');
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/de/send-messages'))).pathname).toBe('/help/acme-help/de/send-messages');
    const search = rewritten(await proxy(new NextRequest('http://help.acme.io/ar/search?q=AUTH_001')));
    expect(search.pathname).toBe('/help/acme-help/ar/search');
    expect(search.searchParams.get('q')).toBe('AUTH_001');
    for (const path of ['/xx/page', '/de/page/more', '/de/Upper']) expect((await proxy(new NextRequest(`http://help.acme.io${path}`))).status, path).toBe(404);
  });

  it('answers the verification file and keeps the console out', async () => {
    state.centers = [center];
    const token = await proxy(new NextRequest('http://help.acme.io/.well-known/wizmoni-status'));
    expect(await token.text()).toBe(helpDomainToken('center-1'));
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/login'))).pathname).toBe('/help/acme-help/login');
    for (const path of ['/p/pay', '/a/b', '/Upper', '/settings/x', '/-x']) {
      const response = await proxy(new NextRequest(`http://help.acme.io${path}`));
      expect(response.status, path).toBe(404);
    }
  });

  it('strips a help domain header the browser sent itself', async () => {
    const response = await proxy(new NextRequest('http://localhost:3200/help/acme-help', { headers: { 'x-wizmoni-help-domain': 'help.acme.io' } }));
    expect(response.headers.get('x-middleware-override-headers')?.split(',')).not.toContain('x-wizmoni-help-domain');
  });

  it('lets a status page keep its domain first', async () => {
    state.pages = [{ id: 'page-1', slug: 'pay', domain: 'help.acme.io' }];
    state.centers = [center];
    expect(rewritten(await proxy(new NextRequest('http://help.acme.io/'))).pathname).toBe('/status/pay');
  });
});
