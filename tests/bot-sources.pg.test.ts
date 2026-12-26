import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { prisma as Client } from '@/services/db/client';
import type * as EnginesModule from '@/services/claude/engines';
import type { ChatChunk, ChatTools } from '@/services/claude/engines';
import type * as HelpModule from '@/services/help/public';
import type { SafeRequest, SafeResponse } from '@/services/knowledge/fetch';
import type * as FetchModule from '@/services/knowledge/fetch';
import type * as SettingsModule from '@/services/settings/settings';

const url = process.env.WIZMONI_TEST_DATABASE_URL;

const fake = vi.hoisted(() => ({
  pages: new Map<string, { status?: number; type?: string; body: string; location?: string }>(),
  requested: [] as string[],
  mcpCalls: [] as string[],
  steps: [] as { name: string; input: Record<string, unknown> }[],
  results: [] as { content: string; isError?: boolean }[],
  tools: [] as string[][],
  helpProject: '',
}));

function vectorOf(text: string): number[] {
  const out = new Array<number>(24).fill(0);
  for (const word of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((item) => item.length > 2)) {
    let hash = 0;
    for (const char of word) hash = (hash * 31 + char.charCodeAt(0)) % 24;
    out[hash] += 1;
  }
  return out;
}

vi.mock('@/services/knowledge/embedder', () => ({
  embedderFor: vi.fn(async () => ({ model: 'test:hash-24', embed: async (texts: string[]) => texts.map(vectorOf) })),
}));

vi.mock('@/services/knowledge/fetch', async (importOriginal) => {
  const original = await importOriginal<typeof FetchModule>();
  const reply = (target: string, status: number, contentType: string, text: string, headers: Record<string, string> = {}): SafeResponse => ({ status, url: target, headers: { 'content-type': contentType, ...headers }, contentType, text, complete: true });
  return {
    ...original,
    safeFetch: vi.fn(async (target: string, init: SafeRequest = {}): Promise<SafeResponse> => {
      if (init.json !== undefined) {
        const body = init.json as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } };
        fake.mcpCalls.push(body.method);
        if (init.headers?.['x-api-key'] !== 'key-1') return reply(target, 401, 'text/plain', 'no');
        if (body.method === 'initialize') return reply(target, 200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18', capabilities: {} } }), { 'mcp-session-id': 'sess' });
        if (body.method === 'notifications/initialized') return reply(target, 202, '', '');
        if (body.method === 'tools/list') return reply(target, 200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'lookup_order', description: 'Find an order by number', inputSchema: { type: 'object', properties: { number: { type: 'string' } }, required: ['number'] } }, { name: 'refund', description: 'Refund an order', inputSchema: { type: 'object' } }] } }));
        if (body.method === 'tools/call') return reply(target, 200, 'text/event-stream', `data: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: `Order ${String(body.params?.arguments?.number)} ships on Monday.` }] } })}\n\n`);
        return reply(target, 400, 'text/plain', 'unexpected');
      }
      fake.requested.push(target);
      const page = fake.pages.get(target);
      if (!page) return reply(target, 404, 'text/html', 'missing');
      if (page.location) return reply(page.location, page.status ?? 200, page.type ?? 'text/html', page.body);
      return reply(target, page.status ?? 200, page.type ?? 'text/html; charset=utf-8', page.body);
    }),
  };
});

vi.mock('@/services/settings/settings', async (importOriginal) => {
  const original = await importOriginal<typeof SettingsModule>();
  return { ...original, anthropicKey: vi.fn(async () => ({ key: 'sk-ant-test', source: 'settings' as const })) };
});

vi.mock('@/services/help/public', async (importOriginal) => ({
  ...(await importOriginal<typeof HelpModule>()),
  enabledHelpProjects: vi.fn(async (ids: readonly string[]) => new Set(ids.filter((id) => id === fake.helpProject))),
  helpSearchFor: vi.fn(async () => ({ helpCenter: 'Acme help', results: [{ center: 'acme', page: 'refunds', title: 'Refunds', excerpt: 'Refunds take five days.', url: 'https://help.acme.test/refunds' }] })),
}));

vi.mock('@/services/claude/engines', async (importOriginal) => ({
  ...(await importOriginal<typeof EnginesModule>()),
  apiChat: async function* (input: { tools?: ChatTools }): AsyncGenerator<ChatChunk> {
    fake.tools.push((input.tools?.definitions ?? []).map((tool) => tool.name));
    for (const step of fake.steps) if (input.tools) fake.results.push(await input.tools.run(step.name, step.input));
    yield { kind: 'delta', text: 'Here you go.' };
    yield { kind: 'done', text: 'Here you go.', meta: { model: 'claude-test', inputTokens: 10, outputTokens: 5, cacheReadTokens: 7, cacheWriteTokens: 3 } };
  },
}));

const html = (title: string, body: string, extra = '') => `<!doctype html><html lang="en"><head><title>${title}</title>${extra}</head><body><nav><a href="/">Home</a></nav><main>${body}</main></body></html>`;

describe.skipIf(!url)('bot sources on PostgreSQL', () => {
  let prisma: typeof Client;
  const bots: string[] = [];
  const projects: string[] = [];
  const users: string[] = [];
  const suffix = Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ prisma } = await import('@/services/db/client'));
  });

  afterAll(async () => {
    if (!prisma) return;
    if (bots.length) await prisma.bot.deleteMany({ where: { id: { in: bots } } });
    if (projects.length) await prisma.project.deleteMany({ where: { id: { in: projects } } });
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
    await prisma.$disconnect();
  });

  async function newBot(name: string) {
    const { botFormSchema } = await import('@/core/bots/model');
    const repo = await import('@/services/bots/repo');
    const user = await prisma.user.create({ data: { email: `src-${name}-${suffix}@example.test`, name: `Src ${suffix}`, passwordHash: 'x', allProjects: true, role: 'OWNER' } });
    users.push(user.id);
    const bot = await repo.createBot(botFormSchema.parse({ name: `${name} ${suffix}`, purpose: 'support', audience: 'external', config: {} }), [], user.id);
    bots.push(bot.id);
    return bot;
  }

  it('creates, edits, toggles and deletes sources, and connects MCP servers with a stored secret', async () => {
    const { sourceFormSchema } = await import('@/core/bots/sources');
    const sources = await import('@/services/bots/sources');
    const bot = await newBot('Crud');
    const form = (input: object) => sourceFormSchema.parse({ name: 'Docs', ...input });

    await expect(sources.saveSource(bot.id, null, form({ kind: 'pages', urls: 'nope' }))).rejects.toMatchObject({ key: 'bots.sources.error.urls' });
    const pages = await sources.saveSource(bot.id, null, form({ kind: 'pages', urls: 'https://a.acme.test/one\nhttps://a.acme.test/two', refreshHours: 0 }));
    expect(pages.sync).toBe(true);
    const unchanged = await sources.saveSource(bot.id, pages.id, form({ kind: 'pages', name: 'Renamed', urls: 'https://a.acme.test/one\nhttps://a.acme.test/two', refreshHours: 12, liveRead: false }));
    expect(unchanged).toEqual({ id: pages.id, sync: false });
    await expect(sources.saveSource(bot.id, pages.id, form({ kind: 'site', url: 'https://a.acme.test/' }))).rejects.toMatchObject({ key: 'bots.sources.error.kind' });
    expect(await sources.setSourceEnabled(bot.id, pages.id, false)).toMatchObject({ enabled: false });
    expect(await sources.setSourceEnabled('other-bot', pages.id, true)).toBeNull();

    await expect(sources.saveSource(bot.id, null, form({ kind: 'mcp', name: 'Orders', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', headerValue: 'wrong' }))).rejects.toMatchObject({ key: 'bots.sources.error.connect' });
    expect(await sources.probeMcp(bot.id, null, form({ kind: 'mcp', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', headerValue: 'key-1' }))).toEqual([
      { name: 'lookup_order', description: 'Find an order by number' },
      { name: 'refund', description: 'Refund an order' },
    ]);
    const mcp = await sources.saveSource(bot.id, null, form({ kind: 'mcp', name: 'Orders', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', headerValue: 'key-1', allowed: ['lookup_order', 'missing'] }));
    const second = await sources.saveSource(bot.id, null, form({ kind: 'mcp', name: 'Orders 2', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', headerValue: 'key-1' }));
    const row = await prisma.botSource.findUniqueOrThrow({ where: { id: mcp.id } });
    expect(row.secret).toBeTruthy();
    expect(row.secret).not.toContain('key-1');
    const calls = fake.mcpCalls.length;
    await sources.saveSource(bot.id, mcp.id, form({ kind: 'mcp', name: 'Orders', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', allowed: ['lookup_order'] }));
    expect(fake.mcpCalls.length).toBe(calls);

    const list = await sources.listSources(bot.id);
    expect(list.map((item) => [item.name, item.kind, item.enabled])).toEqual([
      ['Renamed', 'pages', false],
      ['Orders', 'mcp', true],
      ['Orders 2', 'mcp', true],
    ]);
    expect(list[0].config).toMatchObject({ urls: ['https://a.acme.test/one', 'https://a.acme.test/two'], refreshHours: 12, liveRead: false });
    expect(list[1]).toMatchObject({ status: 'ready', secretHint: expect.any(String), config: { slot: 1, auth: 'header', headerName: 'X-Api-Key', allowed: ['lookup_order'], tools: [{ name: 'lookup_order' }, { name: 'refund' }] } });
    expect(list[1].secretHint).not.toContain('key-1');
    expect(list[2].config.slot).toBe(2);
    expect(JSON.stringify(list)).not.toContain('key-1');

    expect(await sources.deleteSource(bot.id, second.id)).toMatchObject({ id: second.id });
    expect(await sources.deleteSource(bot.id, second.id)).toBeNull();
    expect(await sources.sourceCount(bot.id)).toBe(2);
  });

  it('crawls a site from its sitemap and links, respects robots and removes pages that are gone', async () => {
    const { sourceFormSchema, sourceOwner } = await import('@/core/bots/sources');
    const sources = await import('@/services/bots/sources');
    const bot = await newBot('Crawl');
    const base = 'https://docs.acme.test';
    fake.pages.clear();
    fake.pages.set(`${base}/robots.txt`, { type: 'text/plain', body: 'User-agent: *\nDisallow: /docs/secret\nSitemap: https://docs.acme.test/sitemap-docs.xml' });
    fake.pages.set(`${base}/sitemap-docs.xml`, { type: 'application/xml', body: `<urlset><url><loc>${base}/docs/install</loc></url><url><loc>${base}/docs/secret</loc></url><url><loc>${base}/docs/broken</loc></url></urlset>` });
    fake.pages.set(`${base}/docs/`, { body: html('Docs home', '<h1>Docs</h1><p>Welcome to the Acme agent documentation.</p><a href="/docs/refunds">Refunds</a> <a href="/blog/news">News</a> <a href="https://elsewhere.test/x">Out</a> <a href="/docs/hidden">Hidden</a>') });
    fake.pages.set(`${base}/docs/install`, { body: html('Install', '<h1>Install the agent</h1><p>Download the installer and run acme install with the license key.</p>') });
    fake.pages.set(`${base}/docs/refunds`, { body: html('Refund policy', '<h1>Refunds</h1><p>Refunds are paid back within fourteen days to the original card.</p>', `<link rel="canonical" href="${base}/docs/refunds">`) });
    fake.pages.set(`${base}/docs/hidden`, { body: html('Hidden', '<p>Do not index this.</p><a href="/docs/deep">deep</a>', '<meta name="robots" content="noindex">') });
    fake.pages.set(`${base}/docs/deep`, { body: html('Deep', '<p>Deep page about webhooks and retries.</p>') });
    fake.pages.set(`${base}/docs/secret`, { body: html('Secret', '<p>secret</p>') });
    const saved = await sources.saveSource(bot.id, null, sourceFormSchema.parse({ kind: 'site', name: 'Acme docs', url: `${base}/docs/`, include: '/docs/', maxDepth: 2 }));

    fake.requested = [];
    const outcome = await sources.syncSource(saved.id, { delayMs: 0 });
    expect(fake.requested).not.toContain(`${base}/docs/secret`);
    expect(fake.requested.some((item) => item.includes('/blog/') || item.includes('elsewhere'))).toBe(false);
    expect(fake.requested).toContain(`${base}/docs/deep`);
    expect(outcome).toMatchObject({ status: 'partial', documents: 4 });
    expect(outcome.error).toContain(`${base}/docs/broken (HTTP 404)`);
    const chunks = await prisma.knowledgeChunk.findMany({ where: { owner: sourceOwner(saved.id) }, orderBy: { docKey: 'asc' } });
    expect([...new Set(chunks.map((chunk) => chunk.docKey))]).toEqual([`${base}/docs/`, `${base}/docs/deep`, `${base}/docs/install`, `${base}/docs/refunds`]);
    expect(chunks.every((chunk) => chunk.sourceId === saved.id && chunk.model === 'test:hash-24' && chunk.language === 'en')).toBe(true);
    expect(chunks.find((chunk) => chunk.docKey.endsWith('/install'))?.text).toContain('Download the installer');
    const row = await prisma.botSource.findUniqueOrThrow({ where: { id: saved.id } });
    expect(row).toMatchObject({ status: 'partial', documents: 4, chunks: chunks.length });
    expect(row.lastSyncedAt).not.toBeNull();

    fake.pages.delete(`${base}/docs/install`);
    fake.pages.set(`${base}/sitemap-docs.xml`, { type: 'application/xml', body: `<urlset><url><loc>${base}/docs/install</loc></url></urlset>` });
    const again = await sources.syncSource(saved.id, { delayMs: 0 });
    expect(again.documents).toBe(3);
    expect(await prisma.knowledgeChunk.count({ where: { owner: sourceOwner(saved.id), docKey: `${base}/docs/install` } })).toBe(0);

    fake.pages.set(`${base}/robots.txt`, { status: 503, type: 'text/plain', body: 'down' });
    const down = await sources.syncSource(saved.id, { delayMs: 0 });
    expect(down.status).toBe('failed');
    expect(down.error).toContain('robots.txt');
    expect(await prisma.knowledgeChunk.count({ where: { owner: sourceOwner(saved.id) } })).toBeGreaterThan(0);

    await prisma.botSource.update({ where: { id: saved.id }, data: { status: 'syncing' } });
    expect((await sources.syncSource(saved.id, { delayMs: 0 })).status).toBe('busy');
    await prisma.botSource.update({ where: { id: saved.id }, data: { status: 'ready' } });

    const pages = await sources.saveSource(bot.id, null, sourceFormSchema.parse({ kind: 'pages', name: 'Faq', urls: `${base}/docs/refunds\n${base}/docs/gone\nhttps://files.acme.test/manual.pdf` }));
    fake.pages.set('https://files.acme.test/manual.pdf', { type: 'application/pdf', body: '%PDF' });
    const listed = await sources.syncSource(pages.id, { delayMs: 0 });
    expect(listed).toMatchObject({ status: 'partial', documents: 1 });
    expect(listed.error).toContain('unsupported content');

    const hits = await sources.testSearch(bot.id, 'refund fourteen days', 'en');
    expect(hits[0]).toMatchObject({ title: expect.stringContaining('Refund'), url: `${base}/docs/refunds` });
    expect(hits.every((hit) => ['semantic', 'lexical', 'both'].includes(hit.via))).toBe(true);
  });

  it('runs search_sources, live reads only on source hosts, calls allowed MCP tools and logs every source an answer used', async () => {
    const { sourceFormSchema } = await import('@/core/bots/sources');
    const sources = await import('@/services/bots/sources');
    const { answerAsBot } = await import('@/services/bots/answer');
    const { appendAnswer, openConversation } = await import('@/services/bots/conversations');
    const { listSourceUses } = await import('@/services/bots/source-log');
    const bot = await newBot('Answer');
    const base = 'https://kb.acme.test';
    fake.pages.set(`${base}/shipping`, { body: html('Shipping', '<h1>Shipping</h1><p>Orders ship within two working days from the Berlin warehouse.</p>') });
    fake.pages.set(`${base}/returns`, { body: html('Returns', '<h1>Returns</h1><p>Returns are accepted for thirty days.</p>') });
    const kb = await sources.saveSource(bot.id, null, sourceFormSchema.parse({ kind: 'pages', name: 'Knowledge base', urls: `${base}/shipping` }));
    expect((await sources.syncSource(kb.id, { delayMs: 0 })).status).toBe('ready');
    const orders = await sources.saveSource(bot.id, null, sourceFormSchema.parse({ kind: 'mcp', name: 'Orders', url: 'https://mcp.acme.test/mcp', auth: 'header', headerName: 'X-Api-Key', headerValue: 'key-1', allowed: ['lookup_order'] }));

    const project = await prisma.project.create({ data: { slug: `src-${suffix}`, name: `Src ${suffix}` } });
    projects.push(project.id);
    fake.helpProject = project.id;
    const access = [{ projectId: project.id, slug: project.slug, name: project.name, scopes: new Set(['help'] as const), resources: null, propose: false }];
    fake.steps = [
      { name: 'search_help_center', input: { project: project.slug, query: 'refund' } },
      { name: 'search_sources', input: { query: 'when do orders ship', language: 'en' } },
      { name: 'read_source_page', input: { url: `${base}/returns` } },
      { name: 'read_source_page', input: { url: 'https://evil.test/steal' } },
      { name: 'mcp_1_lookup_order', input: { number: 'A-42' } },
      { name: 'mcp_1_refund', input: { number: 'A-42' } },
    ];
    fake.results = [];
    const result = await answerAsBot({ bot, knowledge: [], access, provider: 'whatsapp', mode: 'chat', asker: null, focus: null, history: [], question: 'Where is order A-42?' });
    fake.steps = [];
    expect(fake.tools.at(-1)).toEqual(['search_help_center', 'read_help_page', 'search_sources', 'read_source_page', 'mcp_1_lookup_order']);
    const [help, search, live, refused, called, notAllowed] = fake.results;
    expect(JSON.parse(help.content)).toMatchObject({ results: [{ title: 'Refunds' }] });
    expect(JSON.parse(search.content).results[0]).toMatchObject({ source: 'Knowledge base', title: 'Shipping', url: `${base}/shipping`, text: expect.stringContaining('two working days') });
    expect(JSON.parse(live.content)).toMatchObject({ source: 'Knowledge base', title: 'Returns', url: `${base}/returns`, content: expect.stringContaining('thirty days') });
    expect(refused.isError).toBe(true);
    expect(fake.requested).not.toContain('https://evil.test/steal');
    expect(called).toEqual({ content: 'Order A-42 ships on Monday.' });
    expect(notAllowed.isError).toBe(true);
    expect(result.meta.tools.filter((use) => use.denied).map((use) => use.tool)).toEqual(['read_source_page', 'mcp_1_refund']);
    expect(result.meta).toMatchObject({ cacheReadTokens: 7, cacheWriteTokens: 3 });
    expect(result.meta.sources.map((use) => [use.kind, use.title, use.tool])).toEqual([
      ['help', 'Refunds', 'search_help_center'],
      ['source', 'Shipping', 'search_sources'],
      ['live', 'Returns', 'read_source_page'],
      ['mcp', 'Orders', 'lookup_order'],
    ]);
    expect(result.meta.sources[0]).toMatchObject({ project: project.slug, url: 'https://help.acme.test/refunds', sourceId: null });
    expect(result.meta.sources[1]).toMatchObject({ sourceId: kb.id, score: expect.any(Number) });
    expect(result.meta.sources[3]).toMatchObject({ sourceId: orders.id, url: '', excerpt: 'Order A-42 ships on Monday.' });
    expect(result.text).toBe('Here you go.');

    const conversation = await openConversation({ botId: bot.id, channelId: null, provider: 'whatsapp', externalKey: `src-${suffix}`, title: 'Order', contactName: 'Lin', contactKey: '+100', userId: null, projectId: null });
    const message = await appendAnswer(bot.id, conversation.id, { author: bot.name, text: result.text, meta: result.meta });
    expect(message).not.toBeNull();
    const rows = await prisma.botSourceUse.findMany({ where: { messageId: message?.id }, orderBy: { kind: 'asc' } });
    expect(rows.map((item) => item.kind)).toEqual(['help', 'live', 'mcp', 'source']);
    expect(rows.every((item) => item.botId === bot.id && item.conversationId === conversation.id)).toBe(true);
    const stored = await prisma.botMessage.findUniqueOrThrow({ where: { id: message?.id } });
    expect((stored.meta as { sources: unknown[] }).sources).toHaveLength(4);

    const all = await listSourceUses(bot.id, { take: 3 });
    expect(all.items).toHaveLength(3);
    expect(all.next).not.toBeNull();
    const rest = await listSourceUses(bot.id, { take: 3, cursor: all.next });
    expect(rest.items).toHaveLength(1);
    expect((await listSourceUses(bot.id, { kind: 'mcp' })).items.map((item) => [item.tool, item.source])).toEqual([['lookup_order', 'Orders']]);
    expect((await listSourceUses(bot.id, { sourceId: kb.id })).items.map((item) => item.kind).sort()).toEqual(['live', 'source']);

    await prisma.botSource.updateMany({ where: { botId: bot.id }, data: { enabled: false } });
    fake.steps = [];
    await answerAsBot({ bot, knowledge: [], access: [], provider: 'whatsapp', mode: 'chat', asker: null, focus: null, history: [], question: 'Hi' });
    expect(fake.tools.at(-1)).toEqual([]);
  });
});
