import { z } from 'zod';
import { pageUrl } from '../knowledge/html';

export const SOURCE_KINDS = ['pages', 'site', 'mcp'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SOURCE_STATUSES = ['pending', 'syncing', 'ready', 'partial', 'failed'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const SOURCE_USE_KINDS = ['help', 'source', 'live', 'mcp'] as const;
export type SourceUseKind = (typeof SOURCE_USE_KINDS)[number];

export const MCP_AUTH_KINDS = ['none', 'bearer', 'header'] as const;
export type McpAuthKind = (typeof MCP_AUTH_KINDS)[number];

export const SEARCH_SOURCES_TOOL = 'search_sources';
export const READ_SOURCE_TOOL = 'read_source_page';
export const MCP_TOOL_PREFIX = 'mcp_';

export const MAX_SOURCES = 30;
export const MAX_PAGE_URLS = 500;
export const MAX_PATH_RULES = 50;
export const SOURCE_NAME_MAX = 80;
export const SITE_PAGES_DEFAULT = 100;
export const SITE_PAGES_MAX = 1000;
export const SITE_DEPTH_DEFAULT = 3;
export const SITE_DEPTH_MAX = 10;
export const REFRESH_HOURS_DEFAULT = 24;
export const REFRESH_HOURS_MAX = 720;
export const SOURCE_TEXT_MAX = 20_000;
export const SOURCE_EXCERPT_MAX = 280;
export const MCP_TOOLS_MAX = 300;
export const TOOL_NAME_MAX = 64;

export interface SourceUse {
  kind: SourceUseKind;
  sourceId: string | null;
  project: string | null;
  title: string;
  url: string;
  tool: string;
  excerpt: string;
  score: number | null;
}

export const mcpToolSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(4000).default(''),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
});
export type McpToolInfo = z.infer<typeof mcpToolSchema>;

export const sourceConfigSchema = z.object({
  urls: z.array(z.string()).max(MAX_PAGE_URLS).default([]),
  include: z.array(z.string()).max(MAX_PATH_RULES).default([]),
  exclude: z.array(z.string()).max(MAX_PATH_RULES).default([]),
  maxPages: z.number().int().min(1).max(SITE_PAGES_MAX).default(SITE_PAGES_DEFAULT),
  maxDepth: z.number().int().min(0).max(SITE_DEPTH_MAX).default(SITE_DEPTH_DEFAULT),
  liveRead: z.boolean().default(true),
  refreshHours: z.number().int().min(0).max(REFRESH_HOURS_MAX).default(REFRESH_HOURS_DEFAULT),
  slot: z.number().int().min(1).max(999).nullable().default(null),
  auth: z.enum(MCP_AUTH_KINDS).default('none'),
  headerName: z.string().max(100).default(''),
  tools: z.array(mcpToolSchema).max(MCP_TOOLS_MAX).default([]),
  allowed: z.array(z.string().max(200)).max(MCP_TOOLS_MAX).default([]),
  toolsAt: z.number().nullable().default(null),
});
export type SourceConfig = z.infer<typeof sourceConfigSchema>;

export function sourceConfig(raw: unknown): SourceConfig {
  const parsed = sourceConfigSchema.safeParse(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  return parsed.success ? parsed.data : sourceConfigSchema.parse({});
}

export const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/;
const RESERVED_HEADERS = new Set(['host', 'content-type', 'content-length', 'accept', 'accept-encoding', 'connection', 'transfer-encoding', 'mcp-session-id', 'mcp-protocol-version', 'user-agent', 'cookie', 'te', 'upgrade', 'keep-alive', 'proxy-authorization', 'expect']);

export function reservedHeader(name: string): boolean {
  return RESERVED_HEADERS.has(name.trim().toLowerCase());
}

export const sourceFormSchema = z.object({
  kind: z.enum(SOURCE_KINDS),
  name: z.string().trim().min(1, 'bots.sources.error.name').max(SOURCE_NAME_MAX, 'bots.sources.error.name'),
  url: z.string().trim().max(2000, 'bots.sources.error.url').default(''),
  urls: z.string().max(200_000, 'bots.sources.error.urls').default(''),
  include: z.string().max(10_000, 'bots.sources.error.path').default(''),
  exclude: z.string().max(10_000, 'bots.sources.error.path').default(''),
  maxPages: z.number().int('bots.sources.error.maxPages').min(1, 'bots.sources.error.maxPages').max(SITE_PAGES_MAX, 'bots.sources.error.maxPages').default(SITE_PAGES_DEFAULT),
  maxDepth: z.number().int('bots.sources.error.maxDepth').min(0, 'bots.sources.error.maxDepth').max(SITE_DEPTH_MAX, 'bots.sources.error.maxDepth').default(SITE_DEPTH_DEFAULT),
  liveRead: z.boolean().default(true),
  refreshHours: z.number().int('bots.sources.error.refresh').min(0, 'bots.sources.error.refresh').max(REFRESH_HOURS_MAX, 'bots.sources.error.refresh').default(REFRESH_HOURS_DEFAULT),
  enabled: z.boolean().default(true),
  auth: z.enum(MCP_AUTH_KINDS).default('none'),
  token: z.string().max(8000, 'bots.sources.error.token').default(''),
  headerName: z.string().trim().max(100, 'bots.sources.error.header').default(''),
  headerValue: z.string().max(8000, 'bots.sources.error.token').default(''),
  allowed: z.array(z.string().max(200)).max(MCP_TOOLS_MAX).default([]),
});
export type SourceForm = z.infer<typeof sourceFormSchema>;
export type SourceFormInput = z.input<typeof sourceFormSchema>;

export function lines(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\r\n]+/)
        .map((line) => line.trim())
        .filter(Boolean),
    ),
  ];
}

export function pathRule(raw: string): string | null {
  const value = raw.trim();
  if (!value.startsWith('/') || value.length > 300 || /\s/.test(value)) return null;
  return value;
}

export interface SourceSettings {
  url: string;
  urls: string[];
  include: string[];
  exclude: string[];
}

export function sourceSettings(form: SourceForm): { settings: SourceSettings } | { error: string } {
  if (form.kind === 'pages') {
    const raw = lines(form.urls);
    if (!raw.length) return { error: 'bots.sources.error.noUrls' };
    if (raw.length > MAX_PAGE_URLS) return { error: 'bots.sources.error.urls' };
    const urls: string[] = [];
    for (const line of raw) {
      const url = pageUrl(line);
      if (!url) return { error: 'bots.sources.error.urls' };
      if (!urls.includes(url)) urls.push(url);
    }
    return { settings: { url: urls[0], urls, include: [], exclude: [] } };
  }
  const url = pageUrl(form.url);
  if (!url) return { error: 'bots.sources.error.url' };
  if (form.kind === 'mcp') {
    if (form.auth === 'header' && (!HEADER_NAME.test(form.headerName) || reservedHeader(form.headerName))) return { error: 'bots.sources.error.header' };
    return { settings: { url, urls: [], include: [], exclude: [] } };
  }
  const include: string[] = [];
  const exclude: string[] = [];
  for (const [text, into] of [
    [form.include, include],
    [form.exclude, exclude],
  ] as const) {
    const rules = lines(text);
    if (rules.length > MAX_PATH_RULES) return { error: 'bots.sources.error.path' };
    for (const line of rules) {
      const rule = pathRule(line);
      if (!rule) return { error: 'bots.sources.error.path' };
      into.push(rule);
    }
  }
  return { settings: { url, urls: [], include, exclude } };
}

export function sourceOwner(id: string): string {
  return `source:${id}`;
}

export function pathAllowed(path: string, include: readonly string[], exclude: readonly string[]): boolean {
  if (exclude.some((prefix) => path.startsWith(prefix))) return false;
  return !include.length || include.some((prefix) => path.startsWith(prefix));
}

export function sameSite(start: string, candidate: string): boolean {
  try {
    const a = new URL(start);
    const b = new URL(candidate);
    return a.protocol === b.protocol && a.host === b.host;
  } catch {
    return false;
  }
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export interface LiveReadSource {
  id: string;
  kind: string;
  url: string;
  enabled: boolean;
  config: Pick<SourceConfig, 'urls' | 'liveRead'>;
}

export function liveReadSource<T extends LiveReadSource>(sources: readonly T[], url: string): T | null {
  const host = hostOf(url);
  if (!host) return null;
  for (const source of sources) {
    if (!source.enabled || !source.config.liveRead) continue;
    if (source.kind === 'site' && hostOf(source.url) === host) return source;
    if (source.kind === 'pages' && source.config.urls.some((item) => hostOf(item) === host)) return source;
  }
  return null;
}

export function sourceDue(source: { enabled: boolean; kind: string; status: string; config: Pick<SourceConfig, 'refreshHours'>; lastSyncedAt: number | null; updatedAt: number }, now: number, staleMs = 3_600_000): boolean {
  if (!source.enabled) return false;
  if (source.status === 'syncing') return now - source.updatedAt > staleMs;
  if (source.lastSyncedAt === null) return source.status === 'pending';
  if (source.config.refreshHours <= 0) return false;
  return now - source.lastSyncedAt >= source.config.refreshHours * 3_600_000;
}

export function nextSlot(used: readonly (number | null)[]): number {
  const taken = new Set(used.filter((value): value is number => typeof value === 'number'));
  let slot = 1;
  while (taken.has(slot)) slot += 1;
  return slot;
}

export function mcpToolName(slot: number, tool: string): string {
  const clean = tool.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `${MCP_TOOL_PREFIX}${slot}_${clean}`.slice(0, TOOL_NAME_MAX);
}

export function allowedTools(config: Pick<SourceConfig, 'tools' | 'allowed'>): McpToolInfo[] {
  const wanted = new Set(config.allowed);
  return config.tools.filter((tool) => wanted.has(tool.name));
}

export function toolSchema(schema: Record<string, unknown> | undefined): { type: 'object'; properties: Record<string, unknown>; required?: string[]; [key: string]: unknown } {
  const base = Object.fromEntries(Object.entries(schema && typeof schema === 'object' && !Array.isArray(schema) ? schema : {}).filter(([key]) => key !== '$schema'));
  const properties = base.properties && typeof base.properties === 'object' && !Array.isArray(base.properties) ? (base.properties as Record<string, unknown>) : {};
  const required = Array.isArray(base.required) ? base.required.filter((item): item is string => typeof item === 'string') : undefined;
  return { ...base, type: 'object', properties, ...(required ? { required } : {}) };
}

export function clip(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${text.slice(0, max)}…`, truncated: true };
}

export function shortExcerpt(text: string, max = SOURCE_EXCERPT_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trim()}…`;
}

export function parseSse(text: string, complete = true): string[] {
  const out: string[] = [];
  const events = text.replace(/\r\n?/g, '\n').split('\n\n');
  const last = events.length - 1;
  events.forEach((event, index) => {
    if (index === last && !complete) return;
    const data = event
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    if (data.length) out.push(data.join('\n'));
  });
  return out;
}

export function mcpMessages(contentType: string, text: string, complete = true): unknown[] {
  const type = contentType.toLowerCase();
  const payloads = type.includes('text/event-stream') ? parseSse(text, complete) : text.trim() ? [text] : [];
  const out: unknown[] = [];
  for (const payload of payloads) {
    try {
      const value = JSON.parse(payload) as unknown;
      if (Array.isArray(value)) out.push(...value);
      else out.push(value);
    } catch {
      continue;
    }
  }
  return out;
}

export interface RpcResponse {
  id: number | string;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

export function mcpResponse(messages: readonly unknown[], id: number | string): RpcResponse | null {
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    const item = message as Record<string, unknown>;
    if (item.id !== id || (!('result' in item) && !('error' in item))) continue;
    return { id, ...('result' in item ? { result: item.result } : {}), ...('error' in item && item.error && typeof item.error === 'object' ? { error: item.error as RpcResponse['error'] } : {}) };
  }
  return null;
}

export function mcpToolList(result: unknown): { tools: McpToolInfo[]; next: string | null } {
  const value = result && typeof result === 'object' ? (result as { tools?: unknown; nextCursor?: unknown }) : {};
  const tools = Array.isArray(value.tools)
    ? value.tools.flatMap((item) => {
        if (!item || typeof item !== 'object') return [];
        const raw = item as { name?: unknown; description?: unknown; title?: unknown; inputSchema?: unknown };
        if (typeof raw.name !== 'string' || !raw.name.trim()) return [];
        const description = typeof raw.description === 'string' ? raw.description : typeof raw.title === 'string' ? raw.title : '';
        const schema = raw.inputSchema && typeof raw.inputSchema === 'object' && !Array.isArray(raw.inputSchema) ? (raw.inputSchema as Record<string, unknown>) : { type: 'object', properties: {} };
        return [{ name: raw.name.trim().slice(0, 200), description: description.slice(0, 4000), inputSchema: schema }];
      })
    : [];
  return { tools, next: typeof value.nextCursor === 'string' && value.nextCursor ? value.nextCursor : null };
}

export function mcpResultText(result: unknown, max = SOURCE_TEXT_MAX): { text: string; isError: boolean; truncated: boolean } {
  const value = result && typeof result === 'object' ? (result as { content?: unknown; structuredContent?: unknown; isError?: unknown }) : {};
  const parts: string[] = [];
  const content = Array.isArray(value.content) ? value.content : [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const part = item as { type?: unknown; text?: unknown; mimeType?: unknown; resource?: unknown; uri?: unknown; name?: unknown };
    if (part.type === 'text' && typeof part.text === 'string') parts.push(part.text);
    else if (part.type === 'image' || part.type === 'audio') parts.push(`[${part.type}${typeof part.mimeType === 'string' ? `: ${part.mimeType}` : ''}]`);
    else if (part.type === 'resource' && part.resource && typeof part.resource === 'object') {
      const resource = part.resource as { uri?: unknown; text?: unknown; mimeType?: unknown };
      if (typeof resource.text === 'string') parts.push(resource.text);
      else parts.push(`[resource${typeof resource.uri === 'string' ? `: ${resource.uri}` : ''}${typeof resource.mimeType === 'string' ? ` (${resource.mimeType})` : ''}]`);
    } else if (part.type === 'resource_link') parts.push(`[resource link${typeof part.name === 'string' ? `: ${part.name}` : ''}${typeof part.uri === 'string' ? ` ${part.uri}` : ''}]`);
    else if (typeof part.type === 'string') parts.push(`[${part.type}]`);
  }
  if (!parts.length && value.structuredContent !== undefined) parts.push(JSON.stringify(value.structuredContent));
  const joined = parts.join('\n\n').trim();
  const clipped = clip(joined, max);
  return { text: clipped.text, isError: value.isError === true, truncated: clipped.truncated };
}
