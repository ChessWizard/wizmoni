import { describe, expect, it } from 'vitest';
import type { RouteCenter, RouteDomain, RouteHost } from '@/core/help/routing';
import { DEFAULT_ROUTING, absoluteHelpUrl, canonicalHost, helpHref, helpPagePathSchema, helpRoutingInputSchema, locateHelp, pagePathOf, resolveHelpPath, routeProblems, routingOf } from '@/core/help/routing';

const CONSOLE: RouteHost = { host: null, language: null };

function center(patch: Partial<RouteCenter> = {}): RouteCenter {
  return {
    slug: 'acme',
    language: 'en',
    languages: ['en', 'de', 'tr'],
    routing: DEFAULT_ROUTING,
    domains: [],
    sections: ['start', 'billing'],
    pages: [
      { slug: 'install', section: 'start', path: null, paths: {} },
      { slug: 'invoices', section: 'billing', path: 'billing/invoices-and-receipts', paths: { de: 'abrechnung/rechnungen' } },
      { slug: 'faq', section: null, path: null, paths: {} },
    ],
    ...patch,
  };
}

const domain = (host: string, patch: Partial<RouteDomain> = {}): RouteDomain => ({ host, language: null, primary: false, verified: true, ...patch });

describe('help routing input', () => {
  it('cleans and checks the routing settings', () => {
    expect(helpRoutingInputSchema.parse({})).toEqual(DEFAULT_ROUTING);
    expect(helpRoutingInputSchema.parse({ searchPath: ' /Ara/ ', basePath: 'Docs/Help/' })).toMatchObject({ searchPath: 'ara', basePath: '/docs/help' });
    expect(helpRoutingInputSchema.safeParse({ searchPath: 'de' }).error?.issues[0]?.message).toBe('help.error.searchPath');
    expect(helpRoutingInputSchema.safeParse({ searchPath: 'a/b' }).error?.issues[0]?.message).toBe('help.error.searchPath');
    expect(helpRoutingInputSchema.safeParse({ basePath: '/a/b/c/d' }).error?.issues[0]?.message).toBe('help.error.basePath');
    expect(helpRoutingInputSchema.safeParse({ basePath: '/a_b' }).error?.issues[0]?.message).toBe('help.error.basePath');
  });

  it('checks redirects', () => {
    expect(helpRoutingInputSchema.parse({ redirects: [{ from: 'old/Page/', to: '/new' }] }).redirects).toEqual([{ from: '/old/Page', to: '/new', permanent: true }]);
    expect(helpRoutingInputSchema.safeParse({ redirects: [{ from: '/', to: '/x' }] }).error?.issues[0]?.message).toBe('help.error.redirectFrom');
    expect(helpRoutingInputSchema.safeParse({ redirects: [{ from: '/a', to: 'javascript:alert(1)' }] }).error?.issues[0]?.message).toBe('help.error.redirectTo');
    expect(helpRoutingInputSchema.safeParse({ redirects: [{ from: '/a', to: 'http://insecure.example.com' }] }).error?.issues[0]?.message).toBe('help.error.redirectTo');
    expect(helpRoutingInputSchema.safeParse({ redirects: [{ from: '/a', to: '/b' }, { from: '/A', to: '/c' }] }).error?.issues[0]?.message).toBe('help.error.redirectDuplicate');
    expect(helpRoutingInputSchema.safeParse({ redirects: [{ from: '/a/b', to: '/a/b/' }] }).error?.issues[0]?.message).toBe('help.error.redirectLoop');
    expect(helpRoutingInputSchema.safeParse({ redirects: Array.from({ length: 101 }, (_, index) => ({ from: `/p${index}`, to: '/x' })) }).error?.issues[0]?.message).toBe('help.error.redirects');
  });

  it('keeps what it can from a stored value that no longer validates', () => {
    expect(routingOf(null)).toEqual(DEFAULT_ROUTING);
    expect(routingOf({ languageStyle: 'domain', searchPath: 'de', redirects: [{ from: '/a', to: '/b' }, { from: '/', to: '/c' }] })).toEqual({ ...DEFAULT_ROUTING, languageStyle: 'domain', redirects: [{ from: '/a', to: '/b', permanent: true }] });
  });

  it('checks page addresses', () => {
    expect(helpPagePathSchema.parse(' Guides/Install/ ')).toBe('guides/install');
    expect(helpPagePathSchema.parse('')).toBeNull();
    expect(helpPagePathSchema.parse(null)).toBeNull();
    expect(helpPagePathSchema.safeParse('a/b/c/d/e').error?.issues[0]?.message).toBe('help.error.path');
    expect(helpPagePathSchema.safeParse('a b').error?.issues[0]?.message).toBe('help.error.path');
    expect(helpPagePathSchema.safeParse('de/start').error?.issues[0]?.message).toBe('help.error.pathLanguage');
  });
});

describe('help links', () => {
  it('builds console links under /help/<slug> whatever the routing', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, languageStyle: 'prefix-all', pageStyle: 'section', basePath: '/docs', searchPath: 'ara' } });
    expect(helpHref(route, { kind: 'home' }, 'en', CONSOLE)).toBe('/help/acme/en');
    expect(helpHref(route, { kind: 'page', page: 'install' }, 'de', CONSOLE)).toBe('/help/acme/de/start/install');
    expect(helpHref(route, { kind: 'search', query: 'AUTH 001' }, 'en', CONSOLE)).toBe('/help/acme/en/ara?q=AUTH%20001');
    expect(helpHref(center(), { kind: 'page', page: 'faq', anchor: 'refunds' }, 'en', CONSOLE)).toBe('/help/acme/faq#refunds');
    expect(helpHref(center(), { kind: 'section', section: 'billing' }, 'tr', CONSOLE)).toBe('/help/acme/tr#section-billing');
  });

  it('uses page addresses, translated addresses and section paths', () => {
    const flat = center();
    expect(pagePathOf(flat, 'install', 'en')).toBe('install');
    expect(pagePathOf(flat, 'invoices', 'en')).toBe('billing/invoices-and-receipts');
    expect(pagePathOf(flat, 'invoices', 'de')).toBe('abrechnung/rechnungen');
    const sectioned = center({ routing: { ...DEFAULT_ROUTING, pageStyle: 'section' } });
    expect(pagePathOf(sectioned, 'install', 'tr')).toBe('start/install');
    expect(pagePathOf(sectioned, 'faq', 'tr')).toBe('faq');
  });

  it('builds domain links with the base path and keeps them on the same host', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, basePath: '/docs' }, domains: [domain('help.acme.io', { primary: true })] });
    const host: RouteHost = { host: 'help.acme.io', language: null };
    expect(helpHref(route, { kind: 'home' }, 'en', host)).toBe('/docs');
    expect(helpHref(route, { kind: 'page', page: 'install' }, 'de', host)).toBe('/docs/de/install');
    expect(helpHref(route, { kind: 'search' }, 'en', host)).toBe('/docs/search');
  });

  it('sends each language to its own domain when domains are bound to languages', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, languageStyle: 'domain' }, domains: [domain('help.acme.io', { primary: true, language: 'en' }), domain('hilfe.acme.de', { language: 'de' }), domain('yardim.acme.com.tr', { language: 'tr', verified: false })] });
    const english: RouteHost = { host: 'help.acme.io', language: 'en' };
    expect(helpHref(route, { kind: 'page', page: 'install' }, 'en', english)).toBe('/install');
    expect(helpHref(route, { kind: 'page', page: 'install' }, 'de', english)).toBe('https://hilfe.acme.de/install');
    expect(helpHref(route, { kind: 'page', page: 'install' }, 'tr', english)).toBe('/tr/install');
    expect(helpHref(route, { kind: 'home' }, 'en', { host: 'hilfe.acme.de', language: 'de' })).toBe('https://help.acme.io/');
  });

  it('builds absolute links from verified domains only and falls back to the console', () => {
    const consoleUrl = (path: string) => `https://console.example.com${path}`;
    const unverified = center({ domains: [domain('help.acme.io', { verified: false })] });
    expect(canonicalHost(unverified, 'en')).toBeNull();
    expect(absoluteHelpUrl(locateHelp(unverified, { kind: 'page', page: 'faq' }, 'de'), consoleUrl)).toBe('https://console.example.com/help/acme/de/faq');
    const verified = center({ domains: [domain('b.acme.io'), domain('a.acme.io', { primary: true })] });
    expect(absoluteHelpUrl(locateHelp(verified, { kind: 'page', page: 'faq' }, 'en'), consoleUrl)).toBe('https://a.acme.io/faq');
    expect(absoluteHelpUrl(locateHelp(center(), { kind: 'home' }, 'en'), () => null)).toBeNull();
  });
});

describe('help path resolution', () => {
  const host: RouteHost = { host: 'help.acme.io', language: null };

  it('finds the home page, pages, search and languages', () => {
    const route = center();
    expect(resolveHelpPath([], route, host)).toEqual({ kind: 'home', language: 'en' });
    expect(resolveHelpPath(['install'], route, host)).toEqual({ kind: 'page', language: 'en', page: 'install' });
    expect(resolveHelpPath(['billing', 'invoices-and-receipts'], route, host)).toEqual({ kind: 'page', language: 'en', page: 'invoices' });
    expect(resolveHelpPath(['de', 'abrechnung', 'rechnungen'], route, host)).toEqual({ kind: 'page', language: 'de', page: 'invoices' });
    expect(resolveHelpPath(['de'], route, host)).toEqual({ kind: 'home', language: 'de' });
    expect(resolveHelpPath(['search'], route, host)).toEqual({ kind: 'search', language: 'en' });
    expect(resolveHelpPath(['tr', 'search'], route, CONSOLE)).toEqual({ kind: 'search', language: 'tr' });
  });

  it('sends other addresses of a page to its address', () => {
    const route = center();
    expect(resolveHelpPath(['invoices'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { language: 'en', target: { kind: 'page', page: 'invoices' } } });
    expect(resolveHelpPath(['de', 'billing', 'invoices-and-receipts'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { language: 'de', target: { kind: 'page', page: 'invoices' } } });
    expect(resolveHelpPath(['en', 'install'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { path: '/install' } });
    expect(resolveHelpPath(['billing'], route, host)).toEqual({ kind: 'redirect', permanent: false, to: { language: 'en', target: { kind: 'section', section: 'billing' } } });
  });

  it('lists a section when pages live under their sections', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, pageStyle: 'section' } });
    expect(resolveHelpPath(['start'], route, host)).toEqual({ kind: 'section', language: 'en', section: 'start' });
    expect(resolveHelpPath(['start', 'install'], route, host)).toEqual({ kind: 'page', language: 'en', page: 'install' });
    expect(resolveHelpPath(['install'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { language: 'en', target: { kind: 'page', page: 'install' } } });
  });

  it('puts every language behind its code when asked to', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, languageStyle: 'prefix-all' } });
    expect(resolveHelpPath([], route, host)).toEqual({ kind: 'redirect', permanent: false, to: { language: 'en', target: { kind: 'home' } } });
    expect(resolveHelpPath(['install'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { language: 'en', target: { kind: 'page', page: 'install' } } });
    expect(resolveHelpPath(['en', 'install'], route, host)).toEqual({ kind: 'page', language: 'en', page: 'install' });
    expect(resolveHelpPath(['nothing'], route, host)).toEqual({ kind: 'notFound' });
  });

  it('serves the bound language without a prefix and sends other languages to their domain', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, languageStyle: 'domain' }, domains: [domain('help.acme.io', { language: 'en', primary: true }), domain('hilfe.acme.de', { language: 'de' })] });
    expect(resolveHelpPath(['install'], route, { host: 'hilfe.acme.de', language: 'de' })).toEqual({ kind: 'page', language: 'de', page: 'install' });
    expect(resolveHelpPath(['de', 'install'], route, { host: 'hilfe.acme.de', language: 'de' })).toEqual({ kind: 'redirect', permanent: true, to: { path: '/install' } });
    expect(resolveHelpPath(['de', 'install'], route, { host: 'help.acme.io', language: 'en' })).toEqual({ kind: 'redirect', permanent: false, to: { language: 'de', target: { kind: 'page', page: 'install' } } });
    expect(resolveHelpPath(['tr', 'install'], route, { host: 'help.acme.io', language: 'en' })).toEqual({ kind: 'page', language: 'tr', page: 'install' });
  });

  it('follows redirects first and refuses what it cannot serve', () => {
    const route = center({ routing: { ...DEFAULT_ROUTING, redirects: [{ from: '/Docs/Old', to: '/install', permanent: true }, { from: '/blog', to: 'https://blog.acme.io/', permanent: false }] } });
    expect(resolveHelpPath(['docs', 'old'], route, host)).toEqual({ kind: 'redirect', permanent: true, to: { path: '/install' } });
    expect(resolveHelpPath(['blog'], route, host)).toEqual({ kind: 'redirect', permanent: false, to: { url: 'https://blog.acme.io/' } });
    expect(resolveHelpPath(['ar', 'install'], route, host)).toEqual({ kind: 'notFound' });
    expect(resolveHelpPath(['a:b'], route, host)).toEqual({ kind: 'notFound' });
    expect(resolveHelpPath(Array.from({ length: 9 }, () => 'x'), route, host)).toEqual({ kind: 'notFound' });
  });
});

describe('help route problems', () => {
  it('reports addresses used twice, reserved words and section clashes', () => {
    const route = center({
      routing: { ...DEFAULT_ROUTING, pageStyle: 'section' },
      pages: [
        { slug: 'a', section: null, path: 'same', paths: {} },
        { slug: 'b', section: null, path: 'same', paths: {} },
        { slug: 'c', section: null, path: 'search', paths: {} },
        { slug: 'd', section: null, path: 'start', paths: { de: 'anders' } },
      ],
    });
    const problems = routeProblems(route);
    expect(problems.filter((problem) => problem.language === 'en').map((problem) => [problem.kind, problem.path])).toEqual([
      ['duplicate', 'same'],
      ['reserved', 'search'],
      ['section', 'start'],
    ]);
    expect(problems.some((problem) => problem.language === 'de' && problem.kind === 'section')).toBe(false);
  });
});
