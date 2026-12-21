import type { BotSource, Prisma } from '@prisma/client';
import type { McpToolInfo, SourceConfig, SourceForm, SourceKind, SourceStatus } from '@/core/bots/sources';
import { MAX_SOURCES, SOURCE_KINDS, SOURCE_STATUSES, SOURCE_TEXT_MAX, clip, liveReadSource, nextSlot, pathAllowed, sameSite, sourceConfig, sourceDue, sourceOwner, sourceSettings } from '@/core/bots/sources';
import { describeError } from '@/core/format/errors';
import type { PageDocument, RobotsRules } from '@/core/knowledge/html';
import { pageUrl, parseRobots, robotsAllows, sitemapUrls, toDocument } from '@/core/knowledge/html';
import { maskSecret } from '@/services/auth/crypto';
import { prisma } from '@/services/db/client';
import type { SafeRequest, SafeResponse } from '@/services/knowledge/fetch';
import { safeFetch } from '@/services/knowledge/fetch';
import type { KnowledgeHit } from '@/services/knowledge/store';
import { indexDocument, knowledgeStats, removeDocuments, searchKnowledge } from '@/services/knowledge/store';
import type { McpAuth } from './mcp';
import { dropMcpSession, mcpListTools, mcpTarget, openMcpAuth, sealMcpAuth } from './mcp';

export const CRAWL_DELAY_MS = 300;
export const SYNC_STALE_MS = 3_600_000;
const SITEMAP_FILES = 10;
const ERROR_MAX = 2000;
const TICK_SOURCES = 10;

export class SourceError extends Error {
  constructor(
    readonly key: string,
    readonly detail?: string,
  ) {
    super(key);
    this.name = 'SourceError';
  }
}

export type Fetcher = (url: string, init?: SafeRequest) => Promise<SafeResponse>;

export interface SourceView {
  id: string;
  kind: SourceKind;
  name: string;
  url: string;
  enabled: boolean;
  status: SourceStatus;
  error: string | null;
  documents: number;
  chunks: number;
  lastSyncedAt: number | null;
  createdAt: number;
  config: Omit<SourceConfig, 'tools'> & { tools: { name: string; description: string }[] };
  secretHint: string | null;
}

function kindOf(value: string): SourceKind {
  return (SOURCE_KINDS as readonly string[]).includes(value) ? (value as SourceKind) : 'pages';
}

function statusOf(value: string): SourceStatus {
  return (SOURCE_STATUSES as readonly string[]).includes(value) ? (value as SourceStatus) : 'pending';
}

function secretHint(auth: McpAuth): string | null {
  if (auth.kind === 'bearer') return maskSecret(auth.token);
  if (auth.kind === 'header') return maskSecret(auth.value);
  return null;
}

export function sourceView(row: BotSource): SourceView {
  const config = sourceConfig(row.config);
  return {
    id: row.id,
    kind: kindOf(row.kind),
    name: row.name,
    url: row.url,
    enabled: row.enabled,
    status: statusOf(row.status),
    error: row.error,
    documents: row.documents,
    chunks: row.chunks,
    lastSyncedAt: row.lastSyncedAt?.getTime() ?? null,
    createdAt: row.createdAt.getTime(),
    config: { ...config, tools: config.tools.map((tool) => ({ name: tool.name, description: tool.description })) },
    secretHint: row.kind === 'mcp' ? secretHint(openMcpAuth(row.secret)) : null,
  };
}

export async function listSources(botId: string): Promise<SourceView[]> {
  const rows = await prisma.botSource.findMany({ where: { botId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return rows.map(sourceView);
}

export async function sourceCount(botId: string): Promise<number> {
  return prisma.botSource.count({ where: { botId } });
}

export async function botSource(botId: string, id: string): Promise<BotSource | null> {
  return prisma.botSource.findFirst({ where: { id, botId } });
}

function authOf(form: SourceForm, existing: McpAuth | null): McpAuth {
  if (form.auth === 'none') return { kind: 'none' };
  if (form.auth === 'bearer') {
    const token = form.token.trim();
    if (token) return { kind: 'bearer', token };
    if (existing?.kind === 'bearer') return existing;
    throw new SourceError('bots.sources.error.token');
  }
  const name = form.headerName.trim();
  const value = form.headerValue.trim();
  if (value) return { kind: 'header', name, value };
  if (existing?.kind === 'header' && existing.name.toLowerCase() === name.toLowerCase()) return { kind: 'header', name, value: existing.value };
  throw new SourceError('bots.sources.error.token');
}

function sameAuth(a: McpAuth, b: McpAuth): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export async function probeMcp(botId: string, id: string | null, form: SourceForm): Promise<{ name: string; description: string }[]> {
  const settings = sourceSettings({ ...form, kind: 'mcp' });
  if ('error' in settings) throw new SourceError(settings.error);
  const existing = id ? await botSource(botId, id) : null;
  if (id && !existing) throw new SourceError('bots.sources.error.missing');
  const auth = authOf(form, existing ? openMcpAuth(existing.secret) : null);
  const key = `probe:${botId}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  try {
    const tools = await mcpListTools({ key, url: settings.settings.url, auth });
    return tools.map((tool) => ({ name: tool.name, description: tool.description }));
  } catch (error) {
    throw new SourceError('bots.sources.error.connect', describeError(error));
  } finally {
    dropMcpSession(key);
  }
}

export async function saveSource(botId: string, id: string | null, form: SourceForm): Promise<{ id: string; sync: boolean }> {
  const settings = sourceSettings(form);
  if ('error' in settings) throw new SourceError(settings.error);
  const { url, urls, include, exclude } = settings.settings;
  const existing = id ? await botSource(botId, id) : null;
  if (id && !existing) throw new SourceError('bots.sources.error.missing');
  if (existing && existing.kind !== form.kind) throw new SourceError('bots.sources.error.kind');
  if (!existing && (await prisma.botSource.count({ where: { botId } })) >= MAX_SOURCES) throw new SourceError('bots.sources.error.tooMany');
  const before = existing ? sourceConfig(existing.config) : null;
  const base = { maxPages: form.maxPages, maxDepth: form.maxDepth, liveRead: form.liveRead, refreshHours: form.refreshHours };

  if (form.kind === 'mcp') {
    const auth = authOf(form, existing ? openMcpAuth(existing.secret) : null);
    const changed = !existing || !before || existing.url !== url || !sameAuth(auth, openMcpAuth(existing.secret)) || !before.tools.length;
    let tools: McpToolInfo[] = before?.tools ?? [];
    if (changed) {
      try {
        tools = await mcpListTools({ key: `probe:${botId}:${url}`, url, auth });
      } catch (error) {
        throw new SourceError('bots.sources.error.connect', describeError(error));
      } finally {
        dropMcpSession(`probe:${botId}:${url}`);
      }
    }
    const names = new Set(tools.map((tool) => tool.name));
    const slot =
      before?.slot ??
      nextSlot(
        (await prisma.botSource.findMany({ where: { botId, kind: 'mcp' }, select: { config: true } })).map((row) => sourceConfig(row.config).slot),
      );
    const config: SourceConfig = { ...sourceConfig({}), ...base, slot, auth: auth.kind, headerName: auth.kind === 'header' ? auth.name : '', tools, allowed: form.allowed.filter((name) => names.has(name)), toolsAt: changed ? Date.now() : (before?.toolsAt ?? Date.now()) };
    const data = { name: form.name, url, config: config as unknown as Prisma.InputJsonObject, secret: sealMcpAuth(auth), enabled: form.enabled, ...(changed ? { status: 'ready', error: null, lastSyncedAt: new Date(), documents: 0, chunks: 0 } : {}) };
    const row = existing ? await prisma.botSource.update({ where: { id: existing.id }, data }) : await prisma.botSource.create({ data: { botId, kind: 'mcp', ...data } });
    dropMcpSession(row.id);
    return { id: row.id, sync: false };
  }

  const config: SourceConfig = { ...sourceConfig({}), ...base, urls, include, exclude };
  const changed = !existing || !before || existing.url !== url || JSON.stringify([before.urls, before.include, before.exclude, before.maxPages, before.maxDepth]) !== JSON.stringify([urls, include, exclude, form.maxPages, form.maxDepth]);
  const data = { name: form.name, url, config: config as unknown as Prisma.InputJsonObject, secret: null, enabled: form.enabled, ...(changed ? { status: 'pending' } : {}) };
  const row = existing ? await prisma.botSource.update({ where: { id: existing.id }, data }) : await prisma.botSource.create({ data: { botId, kind: form.kind, ...data } });
  return { id: row.id, sync: changed && form.enabled };
}

export async function setSourceEnabled(botId: string, id: string, enabled: boolean): Promise<BotSource | null> {
  const existing = await botSource(botId, id);
  if (!existing) return null;
  return prisma.botSource.update({ where: { id }, data: { enabled } });
}

export async function deleteSource(botId: string, id: string): Promise<BotSource | null> {
  const existing = await botSource(botId, id);
  if (!existing) return null;
  await removeDocuments(sourceOwner(id));
  await prisma.botSource.delete({ where: { id } });
  dropMcpSession(id);
  return existing;
}

const syncing: Set<string> = ((globalThis as { __wizmoniSourceSync?: Set<string> }).__wizmoniSourceSync ??= new Set());

export function sourceSyncing(id: string): boolean {
  return syncing.has(id);
}

async function claim(id: string, now: number): Promise<boolean> {
  const { count } = await prisma.botSource.updateMany({ where: { id, OR: [{ status: { not: 'syncing' } }, { updatedAt: { lt: new Date(now - SYNC_STALE_MS) } }] }, data: { status: 'syncing' } });
  return count > 0;
}

interface Failure {
  url: string;
  reason: string;
}

interface Crawl {
  kept: Set<string>;
  retained: Set<string>;
  failures: Failure[];
  attempted: number;
  succeeded: number;
  embedError: string | null;
  fatal: string | null;
}

export interface SyncOptions {
  fetcher?: Fetcher;
  delayMs?: number;
}

export interface SyncOutcome {
  status: SourceStatus | 'busy' | 'missing';
  documents: number;
  chunks: number;
  error: string | null;
}

const sleep = (ms: number) => (ms > 0 ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

function reasonOf(response: SafeResponse): string {
  return `HTTP ${response.status}`;
}

async function fetchPage(fetcher: Fetcher, url: string): Promise<{ response: SafeResponse; document: PageDocument | null } | { failure: string }> {
  try {
    const response = await fetcher(url);
    if (response.status < 200 || response.status >= 300) return { failure: reasonOf(response) };
    return { response, document: toDocument(response.text, response.contentType, response.url) };
  } catch (error) {
    return { failure: describeError(error) };
  }
}

async function store(source: BotSource, crawl: Crawl, url: string, document: PageDocument): Promise<void> {
  const key = pageUrl(url) ?? url;
  if (crawl.kept.has(key)) return;
  crawl.kept.add(key);
  try {
    await indexDocument({ owner: sourceOwner(source.id), sourceId: source.id, docKey: key, url: key, title: document.title, language: document.language, markdown: document.markdown });
  } catch (error) {
    crawl.embedError ??= describeError(error);
  }
}

async function crawlPages(source: BotSource, config: SourceConfig, fetcher: Fetcher, delayMs: number, crawl: Crawl): Promise<void> {
  for (const [index, url] of config.urls.entries()) {
    if (index > 0) await sleep(delayMs);
    crawl.attempted += 1;
    const page = await fetchPage(fetcher, url);
    if ('failure' in page) {
      crawl.failures.push({ url, reason: page.failure });
      if (!/^HTTP 4(04|10)$/.test(page.failure)) crawl.retained.add(url);
      continue;
    }
    crawl.succeeded += 1;
    if (!page.document) {
      crawl.failures.push({ url, reason: `unsupported content (${page.response.contentType || 'unknown type'})` });
      continue;
    }
    if (!page.document.markdown.trim()) continue;
    await store(source, crawl, page.response.url, page.document);
  }
}

async function robotsOf(fetcher: Fetcher, origin: string): Promise<RobotsRules | { fatal: string }> {
  try {
    const response = await fetcher(`${origin}/robots.txt`, { accept: 'text/plain,*/*;q=0.5' });
    if (response.status >= 200 && response.status < 300) return parseRobots(response.text);
    if (response.status >= 500) return { fatal: `robots.txt could not be read (HTTP ${response.status}), so the site is not crawled.` };
    return { groups: [], sitemaps: [] };
  } catch (error) {
    return { fatal: `robots.txt could not be read: ${describeError(error)}` };
  }
}

async function sitemapPages(fetcher: Fetcher, origin: string, start: string, robots: RobotsRules, delayMs: number): Promise<string[]> {
  const queue = [...new Set([...robots.sitemaps.filter((item) => sameSite(start, item)), `${origin}/sitemap.xml`])];
  const seen = new Set<string>();
  const pages: string[] = [];
  while (queue.length && seen.size < SITEMAP_FILES) {
    const next = queue.shift() as string;
    if (seen.has(next)) continue;
    seen.add(next);
    await sleep(delayMs);
    try {
      const response = await fetcher(next, { accept: 'application/xml,text/xml;q=0.9,*/*;q=0.5' });
      if (response.status < 200 || response.status >= 300) continue;
      const found = sitemapUrls(response.text);
      for (const item of found.sitemaps) if (sameSite(start, item) && !seen.has(item)) queue.push(item);
      pages.push(...found.pages);
    } catch {
      continue;
    }
  }
  return pages;
}

async function crawlSite(source: BotSource, config: SourceConfig, fetcher: Fetcher, delayMs: number, crawl: Crawl): Promise<void> {
  const start = pageUrl(source.url);
  if (!start) {
    crawl.fatal = 'The start address is not a valid http or https address.';
    return;
  }
  const origin = new URL(start).origin;
  const robots = await robotsOf(fetcher, origin);
  if ('fatal' in robots) {
    crawl.fatal = robots.fatal;
    return;
  }
  const crawlable = (url: string) => {
    if (!sameSite(start, url)) return false;
    const parsed = new URL(url);
    return robotsAllows(robots, `${parsed.pathname}${parsed.search}`);
  };
  const indexable = (url: string) => crawlable(url) && pathAllowed(new URL(url).pathname, config.include, config.exclude);
  if (!crawlable(start)) {
    crawl.fatal = `robots.txt does not allow ${start} to be read.`;
    return;
  }
  const queue: { url: string; depth: number }[] = [{ url: start, depth: 0 }];
  const seen = new Set<string>([start]);
  const push = (raw: string, depth: number) => {
    const url = pageUrl(raw);
    if (!url || seen.has(url) || !indexable(url)) return;
    seen.add(url);
    queue.push({ url, depth });
  };
  for (const url of await sitemapPages(fetcher, origin, start, robots, delayMs)) push(url, 0);
  let fetched = 0;
  while (queue.length && fetched < config.maxPages) {
    const item = queue.shift() as { url: string; depth: number };
    await sleep(delayMs);
    fetched += 1;
    crawl.attempted += 1;
    const page = await fetchPage(fetcher, item.url);
    if ('failure' in page) {
      crawl.failures.push({ url: item.url, reason: page.failure });
      if (!/^HTTP 4(04|10)$/.test(page.failure)) crawl.retained.add(item.url);
      continue;
    }
    const final = pageUrl(page.response.url) ?? item.url;
    if (!crawlable(final)) continue;
    crawl.succeeded += 1;
    seen.add(final);
    const document = page.document;
    if (!document) continue;
    if (item.depth < config.maxDepth) for (const link of document.links) push(link, item.depth + 1);
    if (document.noindex || !document.markdown.trim()) continue;
    const canonical = document.canonical && indexable(document.canonical) ? document.canonical : final;
    if (!indexable(canonical)) continue;
    await store(source, crawl, canonical, document);
  }
}

function summary(crawl: Crawl): string | null {
  const lines: string[] = [];
  if (crawl.fatal) lines.push(crawl.fatal);
  if (crawl.failures.length) {
    const shown = crawl.failures.slice(0, 8).map((item) => `${item.url} (${item.reason})`);
    const more = crawl.failures.length - shown.length;
    lines.push(`${crawl.failures.length} of ${crawl.attempted} pages failed: ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}.`);
  }
  if (crawl.embedError) lines.push(`Some passages could not be embedded and are found by words only: ${crawl.embedError}`);
  if (!lines.length) return null;
  const text = lines.join('\n');
  return text.length > ERROR_MAX ? `${text.slice(0, ERROR_MAX - 1)}…` : text;
}

async function syncMcp(source: BotSource): Promise<SyncOutcome> {
  const config = sourceConfig(source.config);
  try {
    const tools = await mcpListTools(mcpTarget(source));
    const names = new Set(tools.map((tool) => tool.name));
    const next: SourceConfig = { ...config, tools, allowed: config.allowed.filter((name) => names.has(name)), toolsAt: Date.now() };
    await prisma.botSource.update({ where: { id: source.id }, data: { config: next as unknown as Prisma.InputJsonObject, status: 'ready', error: null, lastSyncedAt: new Date(), documents: 0, chunks: 0 } });
    return { status: 'ready', documents: 0, chunks: 0, error: null };
  } catch (error) {
    const message = describeError(error).slice(0, ERROR_MAX);
    await prisma.botSource.update({ where: { id: source.id }, data: { status: 'failed', error: message, lastSyncedAt: new Date() } });
    return { status: 'failed', documents: source.documents, chunks: source.chunks, error: message };
  }
}

export async function syncSource(id: string, options: SyncOptions = {}): Promise<SyncOutcome> {
  if (syncing.has(id)) return { status: 'busy', documents: 0, chunks: 0, error: null };
  syncing.add(id);
  try {
    const source = await prisma.botSource.findUnique({ where: { id } });
    if (!source) return { status: 'missing', documents: 0, chunks: 0, error: null };
    if (!(await claim(id, Date.now()))) return { status: 'busy', documents: source.documents, chunks: source.chunks, error: null };
    if (source.kind === 'mcp') return await syncMcp(source);
    const config = sourceConfig(source.config);
    const fetcher = options.fetcher ?? safeFetch;
    const delayMs = options.delayMs ?? CRAWL_DELAY_MS;
    const crawl: Crawl = { kept: new Set(), retained: new Set(), failures: [], attempted: 0, succeeded: 0, embedError: null, fatal: null };
    try {
      if (source.kind === 'site') await crawlSite(source, config, fetcher, delayMs, crawl);
      else await crawlPages(source, config, fetcher, delayMs, crawl);
    } catch (error) {
      crawl.fatal = describeError(error);
    }
    const owner = sourceOwner(id);
    const failed = Boolean(crawl.fatal) || crawl.succeeded === 0 || crawl.kept.size === 0;
    if (!crawl.fatal && crawl.succeeded > 0) await removeDocuments(owner, [...crawl.kept, ...crawl.retained]);
    const stats = await knowledgeStats([owner]);
    const documents = (await prisma.knowledgeChunk.findMany({ where: { owner }, distinct: ['docKey'], select: { docKey: true } })).length;
    let error = summary(crawl);
    if (!error && crawl.kept.size === 0) error = 'No page with readable text was found.';
    const status: SourceStatus = failed ? 'failed' : crawl.failures.length || crawl.embedError ? 'partial' : 'ready';
    await prisma.botSource.update({ where: { id }, data: { status, error, documents, chunks: stats.chunks, lastSyncedAt: new Date() } });
    return { status, documents, chunks: stats.chunks, error };
  } catch (error) {
    const message = describeError(error).slice(0, ERROR_MAX);
    await prisma.botSource.update({ where: { id }, data: { status: 'failed', error: message, lastSyncedAt: new Date() } }).catch(() => undefined);
    return { status: 'failed', documents: 0, chunks: 0, error: message };
  } finally {
    syncing.delete(id);
  }
}

let ticking = false;

export async function sourcesTick(now = Date.now()): Promise<number> {
  if (ticking) return 0;
  ticking = true;
  try {
    const rows = await prisma.botSource.findMany({ where: { enabled: true, bot: { enabled: true } }, select: { id: true, kind: true, enabled: true, status: true, config: true, lastSyncedAt: true, updatedAt: true } });
    const due = rows.filter((row) => sourceDue({ enabled: row.enabled, kind: row.kind, status: row.status, config: sourceConfig(row.config), lastSyncedAt: row.lastSyncedAt?.getTime() ?? null, updatedAt: row.updatedAt.getTime() }, now)).slice(0, TICK_SOURCES);
    let synced = 0;
    for (const row of due) {
      const outcome = await syncSource(row.id).catch((error: unknown) => {
        console.error(`[wizmoni] source sync: ${describeError(error)}`);
        return null;
      });
      if (outcome && outcome.status !== 'busy') synced += 1;
    }
    return synced;
  } finally {
    ticking = false;
  }
}

export interface SourceHit {
  sourceId: string | null;
  source: string;
  title: string;
  url: string;
  excerpt: string;
  text: string;
  score: number;
  via: KnowledgeHit['via'];
}

export async function searchSources(sources: readonly { id: string; name: string }[], query: string, language: string | null, limit = 6): Promise<SourceHit[]> {
  if (!sources.length) return [];
  const names = new Map(sources.map((source) => [source.id, source.name]));
  const hits = await searchKnowledge({ owners: sources.map((source) => sourceOwner(source.id)), query, limit, language });
  return hits.map((hit) => ({ sourceId: hit.sourceId, source: (hit.sourceId && names.get(hit.sourceId)) || '', title: hit.title, url: hit.url, excerpt: hit.excerpt, text: hit.text, score: hit.score, via: hit.via }));
}

export async function testSearch(botId: string, query: string, language: string | null): Promise<SourceHit[]> {
  const rows = await prisma.botSource.findMany({ where: { botId, kind: { not: 'mcp' } }, select: { id: true, name: true } });
  return searchSources(rows, query, language, 10);
}

export interface ToolSource {
  id: string;
  kind: SourceKind;
  name: string;
  url: string;
  enabled: boolean;
  secret: string | null;
  config: SourceConfig;
}

export async function botToolSources(botId: string): Promise<ToolSource[]> {
  const rows = await prisma.botSource.findMany({ where: { botId, enabled: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  return rows.map((row) => ({ id: row.id, kind: kindOf(row.kind), name: row.name, url: row.url, enabled: row.enabled, secret: row.secret, config: sourceConfig(row.config) }));
}

export interface LivePage {
  source: ToolSource;
  title: string;
  url: string;
  content: string;
  truncated: boolean;
}

export async function readLivePage(sources: readonly ToolSource[], raw: string, fetcher: Fetcher = safeFetch): Promise<LivePage> {
  const url = pageUrl(raw);
  if (!url) throw new SourceError('bots.sources.error.url', 'Give a full http or https address.');
  const source = liveReadSource(sources, url);
  if (!source) throw new SourceError('bots.sources.error.notLive', 'This address does not belong to a source that may be read live.');
  const response = await fetcher(url);
  const final = pageUrl(response.url) ?? url;
  if (!liveReadSource(sources, final)) throw new SourceError('bots.sources.error.notLive', 'The page redirected to an address outside the sources.');
  if (response.status < 200 || response.status >= 300) throw new SourceError('bots.sources.error.read', `The page answered HTTP ${response.status}.`);
  const document = toDocument(response.text, response.contentType, final);
  if (!document) throw new SourceError('bots.sources.error.read', `The page is not text (${response.contentType || 'unknown type'}).`);
  const clipped = clip(document.markdown, SOURCE_TEXT_MAX);
  return { source, title: document.title, url: final, content: clipped.text, truncated: clipped.truncated };
}
