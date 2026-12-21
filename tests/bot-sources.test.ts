import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as FetchModule from '@/services/knowledge/fetch';
import type { SafeRequest, SafeResponse } from '@/services/knowledge/fetch';

const fake = vi.hoisted(() => ({
  handler: null as null | ((url: string, init: SafeRequest) => Promise<SafeResponse>),
}));

vi.mock('@/services/knowledge/fetch', async (importOriginal) => {
  const original = await importOriginal<typeof FetchModule>();
  return { ...original, safeFetch: vi.fn((url: string, init: SafeRequest = {}) => (fake.handler ? fake.handler(url, init) : original.safeFetch(url, init))) };
});

import { allowedTools, liveReadSource, mcpMessages, mcpResponse, mcpResultText, mcpToolList, mcpToolName, nextSlot, parseSse, pathAllowed, sameSite, sourceConfig, sourceDue, sourceFormSchema, sourceSettings, toolSchema } from '@/core/bots/sources';
import { bodyKind, decodeEntities, htmlToDocument, pageUrl, parseRobots, robotsAllows, sitemapUrls, toDocument } from '@/core/knowledge/html';
import { BlockedAddressError, FetchFailure, blockedAddress, checkUrl, privateAllowed, safeFetch, safeLookup } from '@/services/knowledge/fetch';

const PAGE = `<!DOCTYPE html>
<html lang="en-GB">
<head>
  <title>Setup &amp; install — Acme Docs</title>
  <link rel="canonical" href="/docs/setup">
  <meta name="description" content="x">
  <style>body { color: red }</style>
  <script>var a = "</div>"; if (a < b) {}</script>
</head>
<body>
  <nav><a href="/docs/nav-only">Nav link</a> Menu</nav>
  <header class="site">Acme</header>
  <main>
    <!-- a comment that is dropped -->
    <h1>Install the agent</h1>
    <p>Run   the
       installer&nbsp;first &#8212; then <code>acme start</code>.</p>
    <h2>Steps</h2>
    <ol><li>Download<li>Unpack <a href="unpack.html#top">more</a></li></ol>
    <ul><li>Outer<ul><li>Inner</li></ul></li></ul>
    <pre><code>acme init
  --force</code></pre>
    <table><tr><th>Code</th><th>Meaning</th></tr><tr><td>E1</td><td>Retry</td></tr></table>
    <form><input name="q"><button>Search</button></form>
    <div hidden>Secret hidden text</div>
    <aside>Related posts</aside>
    <p>See <a href="https://other.example.com/x" rel="nofollow">elsewhere</a> and <a href="mailto:a@b.c">mail</a>.</p>
  </main>
  <footer>Copyright</footer>
</body>
</html>`;

describe('html to document', () => {
  it('keeps the main content as Markdown and collects links', () => {
    const doc = htmlToDocument(PAGE, 'https://docs.acme.test/docs/setup-guide');
    expect(doc.title).toBe('Setup & install — Acme Docs');
    expect(doc.language).toBe('en');
    expect(doc.canonical).toBe('https://docs.acme.test/docs/setup');
    expect(doc.noindex).toBe(false);
    expect(doc.markdown).toContain('# Install the agent');
    expect(doc.markdown).toContain('Run the installer first — then `acme start`.');
    expect(doc.markdown).toContain('## Steps');
    expect(doc.markdown).toContain('- Download\n- Unpack more');
    expect(doc.markdown).toContain('- Outer\n  - Inner');
    expect(doc.markdown).toContain('```\nacme init\n  --force\n```');
    expect(doc.markdown).toContain('Code | Meaning\nE1 | Retry');
    for (const gone of ['Menu', 'Copyright', 'Related posts', 'Secret hidden', 'Search', 'color: red', 'var a', 'comment', 'Acme\n']) expect(doc.markdown).not.toContain(gone);
    expect(doc.links).toEqual(['https://docs.acme.test/docs/nav-only', 'https://docs.acme.test/docs/unpack.html']);
  });

  it('falls back to articles, the body and the first heading, and honours robots meta', () => {
    const article = htmlToDocument('<body><div>Header junk</div><article><h1>Post</h1><p>Body text</p></article></body>', 'https://blog.test/posts/first-post.html');
    expect(article.markdown).toBe('# Post\n\nBody text');
    expect(article.title).toBe('Post');
    const plain = htmlToDocument('<p>Only a paragraph</p><a href="/next">Next</a>', 'https://blog.test/notes/my-note');
    expect(plain.title).toBe('my note');
    expect(plain.markdown).toBe('Only a paragraph\n\nNext');
    const hidden = htmlToDocument('<html><head><meta name="robots" content="noindex, nofollow"></head><body><a href="/x">x</a></body></html>', 'https://blog.test/');
    expect(hidden).toMatchObject({ noindex: true, links: [] });
    expect(htmlToDocument('<base href="https://cdn.test/a/"><a href="b">b</a>', 'https://blog.test/').links).toEqual(['https://cdn.test/a/b']);
  });

  it('decodes entities and normalises addresses', () => {
    expect(decodeEntities('&lt;a&gt; &amp;amp; &#x1F600; &#65; &copy; &unknown;')).toBe('<a> &amp; 😀 A © &unknown;');
    expect(pageUrl('/a#b', 'https://x.test/c/')).toBe('https://x.test/a');
    expect(pageUrl('javascript:alert(1)')).toBeNull();
    expect(pageUrl('ftp://x.test/file')).toBeNull();
    expect(pageUrl('https://user:pw@x.test/')).toBeNull();
  });

  it('passes plain text, Markdown and JSON through and refuses binaries', () => {
    expect(toDocument('# Guide\n\nHello', 'text/markdown; charset=utf-8', 'https://x.test/guide.md')).toMatchObject({ title: 'Guide', markdown: '# Guide\n\nHello' });
    expect(toDocument('{"a":1}', 'application/json', 'https://x.test/api/info.json')).toMatchObject({ title: 'info', markdown: '```json\n{\n  "a": 1\n}\n```' });
    expect(toDocument('line one\r\nline two', 'text/plain', 'https://x.test/readme.txt')).toMatchObject({ markdown: 'line one\nline two' });
    expect(toDocument('%PDF-1.7', 'application/pdf', 'https://x.test/a.pdf')).toBeNull();
    expect(bodyKind('text/plain', 'https://x.test/', '<!doctype html><p>x')).toBe('html');
    expect(bodyKind('text/css', 'https://x.test/a.css', 'a{}')).toBeNull();
  });
});

describe('robots.txt and sitemaps', () => {
  const robots = parseRobots(`# comment
User-agent: *
Disallow: /private/
Allow: /private/open$
Disallow: /*.pdf$
Disallow:

User-agent: otherbot
Disallow: /

Sitemap: https://docs.acme.test/sitemap-index.xml`);

  it('applies the longest matching rule for the wildcard group', () => {
    expect(robots.sitemaps).toEqual(['https://docs.acme.test/sitemap-index.xml']);
    expect(robotsAllows(robots, '/docs/setup')).toBe(true);
    expect(robotsAllows(robots, '/private/keys')).toBe(false);
    expect(robotsAllows(robots, '/private/open')).toBe(true);
    expect(robotsAllows(robots, '/private/open/more')).toBe(false);
    expect(robotsAllows(robots, '/files/manual.pdf')).toBe(false);
    expect(robotsAllows(robots, '/files/manual.pdf?x=1')).toBe(true);
    expect(robotsAllows(robots, '/robots.txt')).toBe(true);
  });

  it('prefers a group naming wizmoni and lets Allow win a tie', () => {
    const own = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: Wizmoni\nUser-agent: other\nDisallow: /drafts\nAllow: /drafts');
    expect(robotsAllows(own, '/docs')).toBe(true);
    expect(robotsAllows(own, '/drafts/x')).toBe(true);
    expect(robotsAllows(parseRobots('User-agent: *\nDisallow: /'), '/docs')).toBe(false);
    expect(robotsAllows(parseRobots(''), '/anything')).toBe(true);
  });

  it('reads url sets and sitemap indexes', () => {
    expect(sitemapUrls('<?xml version="1.0"?><urlset><url><loc> https://x.test/a?x=1&amp;y=2 </loc><lastmod>2026</lastmod></url><url><loc><![CDATA[https://x.test/b]]></loc></url></urlset>')).toEqual({ pages: ['https://x.test/a?x=1&y=2', 'https://x.test/b'], sitemaps: [] });
    expect(sitemapUrls('<sitemapindex><sitemap><loc>https://x.test/s1.xml</loc></sitemap><sitemap><loc>https://x.test/s2.xml</loc></sitemap></sitemapindex>')).toEqual({ pages: [], sitemaps: ['https://x.test/s1.xml', 'https://x.test/s2.xml'] });
  });
});

describe('safe addresses', () => {
  const saved = process.env.WIZMONI_SOURCES_ALLOW_PRIVATE;
  afterEach(() => {
    if (saved === undefined) delete process.env.WIZMONI_SOURCES_ALLOW_PRIVATE;
    else process.env.WIZMONI_SOURCES_ALLOW_PRIVATE = saved;
    fake.handler = null;
  });

  it('blocks private, loopback, link-local, CGNAT, unspecified, multicast and mapped addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::', '::1', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:127.0.0.1', '64:ff9b::a9fe:a9fe', '2002:a00:1::1', 'not-an-ip']) {
      expect(blockedAddress(address, false), address).toBe(true);
    }
    for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '::ffff:8.8.8.8']) expect(blockedAddress(address, false), address).toBe(false);
  });

  it('opens private ranges only when allowed, never link-local or metadata', () => {
    for (const address of ['10.1.2.3', '192.168.1.1', '100.64.0.1', 'fd00::1', '::ffff:192.168.0.10']) expect(blockedAddress(address, true), address).toBe(false);
    for (const address of ['169.254.169.254', '::ffff:169.254.169.254', 'fe80::1', '127.0.0.1', '::1', '0.0.0.0']) expect(blockedAddress(address, true), address).toBe(true);
    process.env.WIZMONI_SOURCES_ALLOW_PRIVATE = 'true';
    expect(privateAllowed()).toBe(true);
    delete process.env.WIZMONI_SOURCES_ALLOW_PRIVATE;
    expect(privateAllowed()).toBe(false);
  });

  it('refuses bad schemes, credentials, literal private hosts and localhost before connecting', async () => {
    expect(() => checkUrl('ftp://x.test/a')).toThrow(FetchFailure);
    expect(() => checkUrl('https://u:p@x.test/')).toThrow(FetchFailure);
    expect(() => checkUrl('http://127.0.0.1:3200/')).toThrow(BlockedAddressError);
    expect(() => checkUrl('http://[::1]/')).toThrow(BlockedAddressError);
    expect(() => checkUrl('http://169.254.169.254/latest/meta-data/', true)).toThrow(BlockedAddressError);
    expect(() => checkUrl('http://app.localhost/')).toThrow(BlockedAddressError);
    expect(checkUrl('https://docs.acme.test/a').hostname).toBe('docs.acme.test');
    await expect(safeFetch('http://169.254.169.254/latest/meta-data/')).rejects.toBeInstanceOf(BlockedAddressError);
    await expect(safeFetch('file:///etc/passwd')).rejects.toBeInstanceOf(FetchFailure);
  });

  it('checks every resolved address at connect time', async () => {
    const lookup = safeLookup(false);
    const single = await new Promise<{ error: Error | null }>((resolve) => lookup('localhost', {}, (error) => resolve({ error })));
    expect(single.error).toBeInstanceOf(BlockedAddressError);
    const all = await new Promise<{ error: Error | null }>((resolve) => lookup('localhost', { all: true }, (error) => resolve({ error })));
    expect(all.error).toBeInstanceOf(BlockedAddressError);
  });
});

describe('source settings', () => {
  it('validates the form for each kind', () => {
    const form = (input: object) => sourceFormSchema.parse({ name: 'Docs', ...input });
    expect(sourceSettings(form({ kind: 'pages', urls: 'https://x.test/a#top\n\nhttps://x.test/b\nhttps://x.test/a' }))).toEqual({ settings: { url: 'https://x.test/a', urls: ['https://x.test/a', 'https://x.test/b'], include: [], exclude: [] } });
    expect(sourceSettings(form({ kind: 'pages', urls: 'https://x.test/a\nnot a url' }))).toEqual({ error: 'bots.sources.error.urls' });
    expect(sourceSettings(form({ kind: 'pages', urls: ' ' }))).toEqual({ error: 'bots.sources.error.noUrls' });
    expect(sourceSettings(form({ kind: 'site', url: 'https://x.test/docs/', include: '/docs/', exclude: '/docs/old/' }))).toEqual({ settings: { url: 'https://x.test/docs/', urls: [], include: ['/docs/'], exclude: ['/docs/old/'] } });
    expect(sourceSettings(form({ kind: 'site', url: 'https://x.test/', include: 'docs/' }))).toEqual({ error: 'bots.sources.error.path' });
    expect(sourceSettings(form({ kind: 'site', url: 'javascript:x' }))).toEqual({ error: 'bots.sources.error.url' });
    expect(sourceSettings(form({ kind: 'mcp', url: 'https://mcp.test/mcp', auth: 'header', headerName: 'Mcp-Session-Id' }))).toEqual({ error: 'bots.sources.error.header' });
    expect(sourceSettings(form({ kind: 'mcp', url: 'https://mcp.test/mcp', auth: 'header', headerName: 'X-Api-Key' }))).toMatchObject({ settings: { url: 'https://mcp.test/mcp' } });
    expect(sourceFormSchema.safeParse({ kind: 'site', name: 'x', maxPages: 1001 }).success).toBe(false);
    expect(sourceConfig({ maxPages: 'many' })).toMatchObject({ maxPages: 100, maxDepth: 3, liveRead: true, refreshHours: 24, tools: [], allowed: [] });
  });

  it('limits crawling and live reading to the source hosts and paths', () => {
    expect(pathAllowed('/docs/a', ['/docs/'], ['/docs/old/'])).toBe(true);
    expect(pathAllowed('/docs/old/a', ['/docs/'], ['/docs/old/'])).toBe(false);
    expect(pathAllowed('/blog', ['/docs/'], [])).toBe(false);
    expect(pathAllowed('/blog', [], [])).toBe(true);
    expect(sameSite('https://x.test/docs', 'https://x.test/other')).toBe(true);
    expect(sameSite('https://x.test/docs', 'http://x.test/other')).toBe(false);
    expect(sameSite('https://x.test/docs', 'https://api.x.test/')).toBe(false);
    const sources = [
      { id: 's1', kind: 'site', url: 'https://docs.acme.test/', enabled: true, config: { urls: [], liveRead: true } },
      { id: 's2', kind: 'pages', url: 'https://a.test/x', enabled: true, config: { urls: ['https://a.test/x', 'https://b.test/y'], liveRead: true } },
      { id: 's3', kind: 'site', url: 'https://off.test/', enabled: true, config: { urls: [], liveRead: false } },
      { id: 's4', kind: 'site', url: 'https://disabled.test/', enabled: false, config: { urls: [], liveRead: true } },
    ];
    expect(liveReadSource(sources, 'https://docs.acme.test/deep/page')?.id).toBe('s1');
    expect(liveReadSource(sources, 'https://b.test/other')?.id).toBe('s2');
    expect(liveReadSource(sources, 'https://off.test/a')).toBeNull();
    expect(liveReadSource(sources, 'https://disabled.test/a')).toBeNull();
    expect(liveReadSource(sources, 'https://evil.test/')).toBeNull();
  });

  it('knows when a source is due', () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const base = { enabled: true, kind: 'site', status: 'ready', config: { refreshHours: 24 }, lastSyncedAt: now - 25 * 3_600_000, updatedAt: now - 25 * 3_600_000 };
    expect(sourceDue(base, now)).toBe(true);
    expect(sourceDue({ ...base, lastSyncedAt: now - 3_600_000 }, now)).toBe(false);
    expect(sourceDue({ ...base, config: { refreshHours: 0 } }, now)).toBe(false);
    expect(sourceDue({ ...base, status: 'pending', lastSyncedAt: null }, now)).toBe(true);
    expect(sourceDue({ ...base, status: 'syncing', updatedAt: now - 60_000 }, now)).toBe(false);
    expect(sourceDue({ ...base, status: 'syncing', updatedAt: now - 2 * 3_600_000 }, now)).toBe(true);
    expect(sourceDue({ ...base, enabled: false }, now)).toBe(false);
  });
});

describe('MCP tools', () => {
  it('names each tool after a stable source slot within 64 safe characters', () => {
    expect(mcpToolName(3, 'search_docs')).toBe('mcp_3_search_docs');
    expect(mcpToolName(12, 'repo.read/file v2!')).toBe('mcp_12_repo_read_file_v2_');
    const long = mcpToolName(1, 'x'.repeat(100));
    expect(long).toHaveLength(64);
    expect(long).toMatch(/^[a-zA-Z0-9_-]+$/);
    expect(nextSlot([1, 2, null, 4])).toBe(3);
    expect(nextSlot([])).toBe(1);
    expect(allowedTools({ tools: [{ name: 'a', description: '', inputSchema: {} }, { name: 'b', description: '', inputSchema: {} }], allowed: ['b', 'gone'] }).map((tool) => tool.name)).toEqual(['b']);
    expect(toolSchema({ type: 'string', properties: [], required: ['q', 3] })).toEqual({ type: 'object', properties: {}, required: ['q'] });
  });

  it('parses JSON and event-stream answers', () => {
    const stream = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}\n\nid: 2\ndata: {"jsonrpc":"2.0",\ndata: "id":7,"result":{"ok":true}}\n\n: keep-alive\n\ndata: {"partial":';
    expect(parseSse(stream, false)).toEqual(['{"jsonrpc":"2.0","method":"notifications/progress","params":{}}', '{"jsonrpc":"2.0",\n"id":7,"result":{"ok":true}}']);
    expect(mcpResponse(mcpMessages('text/event-stream', stream, false), 7)).toEqual({ id: 7, result: { ok: true } });
    expect(mcpResponse(mcpMessages('application/json', '[{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"no"}}]'), 1)).toEqual({ id: 1, error: { code: -32601, message: 'no' } });
    expect(mcpResponse(mcpMessages('application/json', 'not json'), 1)).toBeNull();
    expect(mcpToolList({ tools: [{ name: 'a', description: 'A', inputSchema: { type: 'object' } }, { name: '' }, { title: 'x' }], nextCursor: 'c2' })).toEqual({ tools: [{ name: 'a', description: 'A', inputSchema: { type: 'object' } }], next: 'c2' });
  });

  it('joins text content, summarises other parts and caps the result', () => {
    const result = mcpResultText({
      content: [
        { type: 'text', text: 'First' },
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'file:///a.txt', text: 'Embedded' } },
        { type: 'resource', resource: { uri: 'file:///b.bin', mimeType: 'application/octet-stream', blob: 'AAA' } },
        { type: 'resource_link', uri: 'https://x.test/r', name: 'Report' },
      ],
    });
    expect(result).toEqual({ text: 'First\n\n[image: image/png]\n\nEmbedded\n\n[resource: file:///b.bin (application/octet-stream)]\n\n[resource link: Report https://x.test/r]', isError: false, truncated: false });
    expect(mcpResultText({ structuredContent: { n: 1 }, isError: true })).toEqual({ text: '{"n":1}', isError: true, truncated: false });
    const big = mcpResultText({ content: [{ type: 'text', text: 'y'.repeat(25_000) }] });
    expect(big.truncated).toBe(true);
    expect(big.text).toHaveLength(20_001);
  });

  it('talks Streamable HTTP with sessions, pagination and one re-initialise on expiry', async () => {
    const { mcpCallTool, mcpListTools, forgetMcpSessions } = await import('@/services/bots/mcp');
    forgetMcpSessions();
    const calls: { method: string; headers: Record<string, string>; done: boolean }[] = [];
    let sessions = 0;
    let expireOnce = true;
    const reply = (status: number, contentType: string, text: string, headers: Record<string, string> = {}): SafeResponse => ({ status, url: 'https://mcp.acme.test/mcp', headers: { 'content-type': contentType, ...headers }, contentType, text, complete: true });
    fake.handler = async (_url, init) => {
      const body = init.json as { id?: number; method: string; params?: { cursor?: string; name?: string } };
      const headers = init.headers ?? {};
      calls.push({ method: body.method, headers, done: Boolean(init.done) });
      expect(init.accept).toBe('application/json, text/event-stream');
      expect(headers.authorization).toBe('Bearer tok-1');
      if (body.method === 'initialize') {
        sessions += 1;
        return reply(200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'acme' } } }), { 'mcp-session-id': `s${sessions}` });
      }
      if (body.method === 'notifications/initialized') return reply(202, '', '');
      if (body.method === 'tools/list' && !body.params?.cursor) {
        const text = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'search', description: 'Search docs', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }], nextCursor: 'p2' } })}\n\n`;
        expect(init.done?.(text)).toBe(true);
        return reply(200, 'text/event-stream', text);
      }
      if (body.method === 'tools/list') return reply(200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'get_page', inputSchema: { type: 'object' } }] } }));
      if (body.method === 'tools/call') {
        if (expireOnce && headers['mcp-session-id'] === 's1') {
          expireOnce = false;
          return reply(404, 'application/json', '{"error":"session not found"}');
        }
        return reply(200, 'text/event-stream', `data: {"jsonrpc":"2.0","method":"notifications/message","params":{}}\n\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `found ${body.params?.name}` }] } })}\n\n`);
      }
      return reply(400, 'text/plain', 'unexpected');
    };
    const target = { key: 'src-1', url: 'https://mcp.acme.test/mcp', auth: { kind: 'bearer' as const, token: 'tok-1' } };
    const tools = await mcpListTools(target);
    expect(tools.map((tool) => tool.name)).toEqual(['search', 'get_page']);
    expect(calls.map((call) => call.method)).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/list']);
    expect(calls[0].headers['mcp-session-id']).toBeUndefined();
    expect(calls[1].headers).toMatchObject({ 'mcp-session-id': 's1', 'mcp-protocol-version': '2025-06-18' });
    expect(calls[2].headers['mcp-session-id']).toBe('s1');

    const called = await mcpCallTool(target, 'search', { q: 'install' });
    expect(called).toEqual({ text: 'found search', isError: false, truncated: false });
    expect(calls.slice(4).map((call) => `${call.method}:${call.headers['mcp-session-id'] ?? ''}`)).toEqual(['tools/call:s1', 'initialize:', 'notifications/initialized:s2', 'tools/call:s2']);
    expect(sessions).toBe(2);

    fake.handler = async () => reply(401, 'text/plain', 'no');
    forgetMcpSessions();
    await expect(mcpListTools(target)).rejects.toThrow('refused the credentials');
  });
});

describe('bot tools with sources only', () => {
  it('offers source tools to a bot without projects and only the allowed MCP tools', async () => {
    const { botTools } = await import('@/services/bots/tools');
    const config = sourceConfig({ slot: 2, tools: [{ name: 'search', description: 'Search the wiki', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }, { name: 'delete_page', description: 'Delete', inputSchema: {} }], allowed: ['search'] });
    const tools = botTools(
      {
        audience: 'external',
        access: [],
        userId: null,
        handoff: false,
        sessionFor: null,
        onHandOff: async () => undefined,
        sources: [
          { id: 'a', kind: 'site', name: 'Docs', url: 'https://docs.acme.test/', enabled: true, secret: null, config: sourceConfig({}) },
          { id: 'b', kind: 'mcp', name: 'Wiki', url: 'https://mcp.acme.test/mcp', enabled: true, secret: null, config },
        ],
      },
      [],
    );
    expect(tools?.definitions.map((definition) => definition.name)).toEqual(['search_sources', 'read_source_page', 'mcp_2_search']);
    const mcp = tools?.definitions.find((definition) => definition.name === 'mcp_2_search');
    expect(mcp?.description).toBe('Wiki: Search the wiki');
    expect(mcp?.input_schema).toEqual({ type: 'object', properties: { q: { type: 'string' } }, required: ['q'] });
    const uses: { tool: string; ok: boolean; denied?: boolean }[] = [];
    const none = botTools({ audience: 'external', access: [], userId: null, handoff: false, sessionFor: null, onHandOff: async () => undefined, sources: [] }, uses as never);
    expect(none).toBeUndefined();
    const refused = await tools?.run('mcp_2_delete_page', {});
    expect(refused?.isError).toBe(true);
  });
});
