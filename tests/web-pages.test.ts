import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { webappConfigSchema } from '@/core/resources/kinds';
import { assetsOf, deriveWeb, pageUrl, webPages } from '@/core/webapps/derive';
import type { PageReading, WebSnapshot } from '@/core/webapps/derive';
import { checkHeaders, headerScore } from '@/core/web/headers';
import type { HeaderBag } from '@/core/web/headers';
import { developmentBuild, fingerprint, readPage } from '@/core/web/html';
import { pageUrl as askedUrl, webQuery } from '@/services/explorer/web';
import type { Reachable } from '@/services/hosts/access';
import { readWeb } from '@/services/webapps/read';

const states = (headers: HeaderBag, secure = true) => Object.fromEntries(checkHeaders(headers, secure).map((check) => [check.id, check.state]));

describe('security headers', () => {
  it('finds a hardened answer in order', () => {
    const checks = checkHeaders(
      {
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'content-security-policy': "default-src 'self'; script-src 'self' 'nonce-abc' 'unsafe-inline'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=()',
        'set-cookie': ['sid=1; Path=/; Secure; HttpOnly; SameSite=Lax'],
        server: 'nginx',
      },
      true,
    );
    expect(headerScore(checks).problems).toEqual([]);
  });

  it('reports what a bare answer lacks', () => {
    expect(states({})).toEqual({ hsts: 'missing', csp: 'missing', nosniff: 'missing', frame: 'missing', referrer: 'missing', permissions: 'missing' });
    expect(states({}, false).hsts).toBeUndefined();
  });

  it('calls weak what is present but protects little', () => {
    expect(states({ 'strict-transport-security': 'max-age=3600', 'content-security-policy': "script-src 'self' 'unsafe-eval'", 'referrer-policy': 'unsafe-url', 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true', server: 'nginx/1.25.3', 'x-powered-by': 'Express' })).toMatchObject({ hsts: 'weak', csp: 'weak', referrer: 'weak', cors: 'weak', server: 'weak', poweredBy: 'weak' });
    expect(states({ 'content-security-policy': 'default-src *' }).csp).toBe('weak');
    expect(states({ 'content-security-policy': 'frame-ancestors *' }).frame).toBe('missing');
  });

  it('judges scripts by script-src when it overrides default-src', () => {
    expect(states({ 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'" }).csp).toBe('weak');
  });

  it('does not judge scripts by a default-src that script-src replaces', () => {
    expect(states({ 'content-security-policy': "default-src *; script-src 'self'" }).csp).toBe('ok');
  });

  it('names the cookies and the flags they lack, never their values', () => {
    const cookies = checkHeaders({ 'set-cookie': ['sid=topsecret; Path=/', 'theme=1; Secure; HttpOnly; SameSite=Lax'] }, true).find((check) => check.id === 'cookies');
    expect(cookies).toMatchObject({ state: 'weak', value: 'sid', detail: 'Secure, HttpOnly, SameSite' });
    expect(checkHeaders({ 'set-cookie': ['sid=1; HttpOnly; SameSite=Lax'] }, false).find((check) => check.id === 'cookies')?.state).toBe('ok');
  });
});

describe('page reading', () => {
  const base = 'https://shop.example.com/';
  const framework = (html: string, headers: Record<string, string> = {}) => readPage(html, base, headers).framework;

  it('recognises frameworks from markup and headers', () => {
    expect(framework('<script src="/_next/static/chunks/main.js"></script>')).toBe('nextjs');
    expect(framework('<p>x</p>', { 'x-powered-by': 'Next.js' })).toBe('nextjs');
    expect(framework('<div id="__nuxt"></div>')).toBe('nuxt');
    expect(framework('<script>window.__remixContext={}</script>')).toBe('remix');
    expect(framework('<div id="___gatsby"></div>')).toBe('gatsby');
    expect(framework('<body data-sveltekit-preload-data="hover">')).toBe('svelte');
    expect(framework('<astro-island></astro-island>')).toBe('astro');
    expect(framework('<app-root></app-root>')).toBe('angular');
    expect(framework('<div id="app" data-v-app></div>')).toBe('vue');
    expect(framework('<div id="root"></div><script type="module" src="/assets/index.js"></script>')).toBe('react');
    expect(framework('<h1>Hello</h1>')).toBe('static');
    expect(framework('<script src="/a.js"></script>')).toBeNull();
  });

  it('collects assets, own links and page facts, ignoring comments and inline data', () => {
    const page = readPage(
      '<!doctype html><html lang="tr"><head><title> Acme &amp;\n Co </title><meta name="description" content="d"><meta name="viewport" content="w"><meta name="robots" content="noindex,follow"><link rel="stylesheet" href="/a.css"><link rel="preload" as="font" href="/f.woff2"><link rel="icon" href="data:image/png;base64,x"></head><body><!-- <script src="/old.js"></script> --><script src="//cdn.example.net/lib.js"></script><img src="logo.png"><a href="/about#team">a</a><a href="/about">b</a><a href="https://other.example.org/">o</a><a href="mailto:x@acme.test">m</a></body></html>',
      base,
    );
    expect(page).toMatchObject({ title: 'Acme & Co', lang: 'tr', description: true, viewport: true, noindex: true, development: false });
    expect(page.assets).toEqual([
      { url: 'https://cdn.example.net/lib.js', type: 'script' },
      { url: 'https://shop.example.com/a.css', type: 'style' },
      { url: 'https://shop.example.com/f.woff2', type: 'font' },
      { url: 'https://shop.example.com/logo.png', type: 'image' },
    ]);
    expect(page.links).toEqual(['https://shop.example.com/about']);
  });

  it('keeps the build id while the files stay and changes it when they do', () => {
    const build = (html: string) => readPage(html, base).buildId;
    expect(build('<script id="__NEXT_DATA__">{"buildId":"abc123XY"}</script>')).toBe('abc123XY');
    expect(build('<script src="/_next/static/Kf9_build-1/_buildManifest.js"></script>')).toBe('Kf9_build-1');
    expect(build('<script src="/a.1.js"></script><link rel="stylesheet" href="/s.css">')).toBe(build('<link rel="stylesheet" href="/s.css?v=2"><script src="/a.1.js"></script>'));
    expect(build('<script src="/a.1.js"></script>')).not.toBe(build('<script src="/a.2.js"></script>'));
    expect(build('<p>none</p>')).toBeNull();
    expect(fingerprint('a')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('notices a development server', () => {
    expect(readPage('<script type="module" src="/@vite/client"></script>', base).development).toBe(true);
    expect(readPage('<script src="/_next/static/chunks/%5Bturbopack%5D_browser_dev_hmr-client_abc.js"></script>', base).development).toBe(true);
    expect(developmentBuild('<script src="/_next/static/development/_devPagesManifest.json">', [])).toBe(true);
    expect(developmentBuild('<script src="/_next/static/chunks/main-9f.js">', [{ url: 'https://shop.example.com/_next/static/chunks/main-9f.js', type: 'script' }])).toBe(false);
  });
});

const configOf = (patch: Record<string, unknown> = {}) => webappConfigSchema.parse({ url: 'https://shop.example.com/', ...patch });
const reading = (patch: Partial<PageReading> = {}): PageReading => ({ path: '/', url: 'https://shop.example.com/', ok: true, latencyMs: 100, statusCode: 200, bytes: 2048, encoding: 'br', html: true, redirects: 0, finalUrl: 'https://shop.example.com/', cache: '', error: null, ...patch });

describe('web reading', () => {
  it('reads the home address once and each listed page on the same origin', () => {
    const config = configOf({ url: 'https://shop.example.com/en', pages: ['/en', '/cart', '/cart'] });
    expect(webPages(config)).toEqual([
      { path: '/en', url: 'https://shop.example.com/en' },
      { path: '/cart', url: 'https://shop.example.com/cart' },
    ]);
    expect(pageUrl('https://shop.example.com/en/', '/a?b=1')).toBe('https://shop.example.com/a?b=1');
    expect(webPages(configOf({ url: '' }))).toEqual([]);
  });

  it('keeps unknown sizes unknown and marks slow only what answered', () => {
    const snapshot: WebSnapshot = { at: 1, facts: null, headers: [], assets: null, pages: [reading({ latencyMs: 5000 }), reading({ ok: false, latencyMs: 9000, bytes: null, statusCode: null, encoding: '' })] };
    const derived = deriveWeb(configOf(), snapshot, { p50: null, p95: null, p99: null, samples: 0 });
    expect(derived.pages.map((page) => [page.up, page.slow, page.kb, page.compressed])).toEqual([[true, true, 2, true], [false, false, null, false]]);
    expect(derived).toMatchObject({ framework: null, frameworkSource: null, buildId: null, assets: null });
    expect(deriveWeb(configOf({ framework: 'vue' }), snapshot, derived.rolling)).toMatchObject({ framework: 'vue', frameworkSource: 'settings' });
  });

  it('sums asset weight and lists what is broken, uncached or uncompressed', () => {
    const item = { statusCode: 200, compressed: true, longCache: true, sourceMap: false, error: null };
    const assets = assetsOf({
      at: 1,
      skipped: 3,
      items: [
        { ...item, url: 'https://a.test/a.js', type: 'script', bytes: 10_240, compressed: false, longCache: false },
        { ...item, url: 'https://a.test/b.css', type: 'style', bytes: 1_024, compressed: false, sourceMap: true },
        { ...item, url: 'https://a.test/c.png', type: 'image', bytes: null },
        { ...item, url: 'https://a.test/d.js', type: 'script', bytes: 0, statusCode: 404, longCache: false },
        { ...item, url: 'https://a.test/e.js', type: 'script', bytes: null, statusCode: null, error: 'timeout' },
      ],
    });
    expect(assets).toMatchObject({ checked: 5, skipped: 3, scriptKb: 10, styleKb: 1, imageKb: 0, totalKb: 11, uncached: 1, uncompressed: 1, sourceMaps: ['https://a.test/b.css'] });
    expect(assets.broken.map((entry) => entry.url)).toEqual(['https://a.test/d.js', 'https://a.test/e.js']);
  });
});

describe('a site on this machine', () => {
  const seen: { method: string; url: string; authorization: string | undefined }[] = [];
  const foreign: (string | undefined)[] = [];
  let base = '';
  let other = '';
  const home = () => `<!doctype html><html lang="en"><head><title>Acme</title><link rel="stylesheet" href="/s.css"></head><body><script src="/app.js"></script><img src="/logo.png"><img src="${other}/pixel.png"><a href="/ok">ok</a><a href="/gone">gone</a></body></html>`;
  const app = http.createServer((request, response) => {
    seen.push({ method: request.method ?? '', url: request.url ?? '', authorization: request.headers.authorization });
    const send = (status: number, headers: http.OutgoingHttpHeaders, body: string | Buffer = '') => response.writeHead(status, headers).end(request.method === 'HEAD' ? undefined : body);
    switch (request.url) {
      case '/':
        return send(200, { 'content-type': 'text/html', 'content-encoding': 'gzip', 'set-cookie': ['sid=topsecret; Path=/; HttpOnly'] }, gzipSync(home()));
      case '/s.css':
        return send(200, { 'content-type': 'text/css', 'cache-control': 'max-age=31536000' }, 'body{}');
      case '/app.js':
        return send(200, { 'content-type': 'text/javascript', 'content-encoding': 'gzip', 'cache-control': 'public, immutable' }, gzipSync('run();\n//# sourceMappingURL=app.js.map\n'));
      case '/app.js.map':
        return send(200, { 'content-type': 'application/json' }, '{}');
      case '/logo.png':
        return request.method === 'HEAD' ? send(405, {}) : send(200, { 'content-type': 'image/png', 'content-length': 3 }, 'png');
      case '/ok':
        return send(200, { 'content-type': 'text/html' }, '<html></html>');
      case '/moved':
        return send(302, { location: '/ok' });
      case '/away':
        return send(302, { location: `${other.replace('127.0.0.1', 'localhost')}/x` });
      case '/sso':
        return send(302, { location: `${other}/login` });
      case '/loop':
        return send(302, { location: '/loop' });
      default:
        return send(404, { 'content-type': 'text/plain' }, 'no');
    }
  });
  const third = http.createServer((request, response) => {
    foreign.push(request.headers.authorization);
    response.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>');
  });
  const listen = (server: http.Server) => new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));

  beforeAll(async () => {
    base = await listen(app);
    other = await listen(third);
  });
  afterAll(() => {
    app.close();
    third.close();
  });

  const config = (patch: Record<string, unknown> = {}) => webappConfigSchema.parse({ url: `${base}/`, health: { auth: { mode: 'bearer' } }, ...patch });
  const secret = { healthToken: 'tok-1' };
  const target = () => ({ config: config(), secret }) as unknown as Reachable;

  it('reads pages, redirects, headers and assets', async () => {
    const { snapshot } = await readWeb('r1', config({ pages: ['/moved', '/missing', '/away', '/loop'] }), secret);
    expect(snapshot.pages.map((page) => [page.path, page.statusCode, page.ok, page.redirects])).toEqual([
      ['/', 200, true, 0],
      ['/moved', 200, true, 1],
      ['/missing', 404, false, 0],
      ['/away', 302, true, 0],
      ['/loop', 302, true, 5],
    ]);
    expect(snapshot.facts).toMatchObject({ title: 'Acme', assets: 4, thirdParty: 1, links: 2 });
    expect(snapshot.headers.find((check) => check.id === 'cookies')?.value).toBe('sid');
    const items = Object.fromEntries((snapshot.assets?.items ?? []).map((item) => [new URL(item.url).pathname, item]));
    expect(Object.keys(items).sort()).toEqual(['/app.js', '/logo.png', '/s.css']);
    expect(items['/app.js']).toMatchObject({ compressed: true, longCache: true, sourceMap: true });
    expect(items['/s.css']).toMatchObject({ bytes: 6, compressed: false, longCache: true, sourceMap: false });
    expect(items['/logo.png']).toMatchObject({ statusCode: 200, bytes: 3 });
  });

  it('keeps the asset reading while the build is the same', async () => {
    const first = await readWeb('r2', config(), secret);
    const before = seen.filter((call) => call.url === '/app.js').length;
    const second = await readWeb('r2', config(), secret);
    expect(seen.filter((call) => call.url === '/app.js')).toHaveLength(before);
    expect(second.snapshot.assets).toEqual(first.snapshot.assets);
  });

  it('does not send the credential to another origin it is redirected to', async () => {
    foreign.length = 0;
    const { snapshot } = await readWeb('r3', config({ assets: false, pages: ['/sso'] }), secret);
    expect(snapshot.pages[1]).toMatchObject({ redirects: 1, statusCode: 200 });
    expect(foreign).toEqual([undefined]);
    expect(seen.at(-1)?.authorization).toBe('Bearer tok-1');
  });

  it('says why a site that does not answer is down', async () => {
    const { snapshot } = await readWeb('r4', webappConfigSchema.parse({ url: 'http://127.0.0.1:1/' }), {});
    expect(snapshot.pages[0]).toMatchObject({ ok: false, statusCode: null, latencyMs: null, bytes: null });
    expect(snapshot.pages[0].error).toBeTruthy();
    expect(snapshot).toMatchObject({ facts: null, assets: null, headers: [] });
  });

  it('shows a page with cookie values masked', async () => {
    const result = await webQuery('web.page', target(), {});
    expect(result.type).toBe('json');
    expect(JSON.stringify(result)).not.toContain('topsecret');
    expect(JSON.stringify(result)).toContain('HttpOnly');
    expect(JSON.stringify(await webQuery('web.headers', target(), {}))).not.toContain('topsecret');
  });

  it('lists assets with third parties unread, and checks links', async () => {
    const assets = (await webQuery('web.assets', target(), {})) as { rows: Record<string, unknown>[]; note?: string };
    expect(assets.rows.filter((row) => row.third_party)).toEqual([expect.objectContaining({ file: `${other}/pixel.png`, status: null, size: null })]);
    expect(assets.note).toBe('explorer.note.thirdParty');
    const links = (await webQuery('web.links', target(), { limit: '1' })) as { rows: Record<string, unknown>[]; truncated: boolean };
    expect(links).toMatchObject({ truncated: true, rows: [expect.objectContaining({ path: '/ok', ok: true, status: 200 })] });
  });

  it('refuses an address outside the site', async () => {
    expect(() => askedUrl({ url: 'https://shop.example.com/' }, 'https://evil.example.net/')).toThrow('web.error.origin');
    expect(() => askedUrl({ url: 'https://shop.example.com/' }, '//evil.example.net/x')).toThrow('web.error.origin');
    expect(askedUrl({ url: 'https://shop.example.com/a/' }, ' b?q=1#f ')).toBe('https://shop.example.com/a/b?q=1');
    await expect(webQuery('web.page', target(), { path: 'http://127.0.0.1:1/' })).rejects.toThrow('web.error.origin');
  });
});
