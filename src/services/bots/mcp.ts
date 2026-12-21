import { createHash } from 'node:crypto';
import type { McpAuthKind, McpToolInfo, RpcResponse } from '@/core/bots/sources';
import { MCP_TOOLS_MAX, SOURCE_TEXT_MAX, mcpMessages, mcpResponse, mcpResultText, mcpToolList } from '@/core/bots/sources';
import { decryptJson, encryptJson } from '@/services/auth/crypto';
import { safeFetch } from '@/services/knowledge/fetch';

export const MCP_PROTOCOL_VERSION = '2025-06-18';
export const MCP_SESSION_MS = 5 * 60_000;
const CALL_TIMEOUT_MS = 30_000;
const LIST_PAGES = 20;

export type McpAuth = { kind: 'none' } | { kind: 'bearer'; token: string } | { kind: 'header'; name: string; value: string };

export class McpError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
    readonly code: number | null = null,
  ) {
    super(message);
    this.name = 'McpError';
  }
}

class SessionExpired extends Error {}

interface Session {
  id: string | null;
  version: string;
  at: number;
  key: string;
}

const sessions: Map<string, Session> = ((globalThis as { __wizmoniMcpSessions?: Map<string, Session> }).__wizmoniMcpSessions ??= new Map());
let nextId = 1;

export function forgetMcpSessions(): void {
  sessions.clear();
}

export function sealMcpAuth(auth: McpAuth): string | null {
  return auth.kind === 'none' ? null : encryptJson(auth);
}

export function openMcpAuth(secret: string | null | undefined): McpAuth {
  const value = decryptJson<McpAuth>(secret);
  if (value?.kind === 'bearer' && typeof value.token === 'string') return value;
  if (value?.kind === 'header' && typeof value.name === 'string' && typeof value.value === 'string') return value;
  return { kind: 'none' };
}

export function mcpAuthKind(auth: McpAuth): McpAuthKind {
  return auth.kind;
}

function authHeaders(auth: McpAuth): Record<string, string> {
  if (auth.kind === 'bearer') return { authorization: `Bearer ${auth.token}` };
  if (auth.kind === 'header') return { [auth.name.toLowerCase()]: auth.value };
  return {};
}

function cacheKey(url: string, auth: McpAuth): string {
  return createHash('sha256').update(JSON.stringify([url, auth])).digest('hex');
}

export function dropMcpSession(key: string): void {
  sessions.delete(key);
}

function statusError(status: number, text: string): McpError {
  const detail = text.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (status === 401 || status === 403) return new McpError(`The MCP server refused the credentials (HTTP ${status}).`, status);
  return new McpError(`The MCP server answered HTTP ${status}${detail ? `: ${detail}` : ''}.`, status);
}

export interface McpTarget {
  key: string;
  url: string;
  auth: McpAuth;
}

async function post(target: McpTarget, body: Record<string, unknown>, session: Session | null, timeoutMs?: number): Promise<{ response: RpcResponse | null; sessionId: string | null }> {
  const id = typeof body.id === 'number' || typeof body.id === 'string' ? body.id : null;
  const headers: Record<string, string> = { ...authHeaders(target.auth) };
  if (session?.id) headers['mcp-session-id'] = session.id;
  if (session) headers['mcp-protocol-version'] = session.version;
  const reply = await safeFetch(target.url, {
    method: 'POST',
    json: body,
    headers,
    accept: 'application/json, text/event-stream',
    timeoutMs,
    done: id === null ? undefined : (text) => mcpResponse(mcpMessages('text/event-stream', text, false), id) !== null,
  });
  if (reply.status === 404 && session?.id) throw new SessionExpired();
  if (reply.status === 202 && id === null) return { response: null, sessionId: reply.headers['mcp-session-id'] ?? null };
  if (reply.status < 200 || reply.status >= 300) throw statusError(reply.status, reply.text);
  const sessionId = reply.headers['mcp-session-id'] ?? null;
  if (id === null) return { response: null, sessionId };
  const response = mcpResponse(mcpMessages(reply.contentType, reply.text, reply.complete), id);
  if (!response) throw new McpError('The MCP server sent no answer to the request.');
  if (response.error) {
    const message = typeof response.error.message === 'string' ? response.error.message : 'unknown error';
    if (session?.id && /session/i.test(message) && /(expired|not found|unknown|invalid)/i.test(message)) throw new SessionExpired();
    throw new McpError(`The MCP server returned an error: ${message}`, null, typeof response.error.code === 'number' ? response.error.code : null);
  }
  return { response, sessionId };
}

async function initialize(target: McpTarget): Promise<Session> {
  const { response, sessionId } = await post(target, {
    jsonrpc: '2.0',
    id: nextId++,
    method: 'initialize',
    params: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'wizmoni', title: 'wizmoni', version: '1.0.0' } },
  }, null);
  const result = response?.result && typeof response.result === 'object' ? (response.result as { protocolVersion?: unknown }) : {};
  const session: Session = { id: sessionId, version: typeof result.protocolVersion === 'string' && result.protocolVersion ? result.protocolVersion : MCP_PROTOCOL_VERSION, at: Date.now(), key: cacheKey(target.url, target.auth) };
  await post(target, { jsonrpc: '2.0', method: 'notifications/initialized' }, session).catch((error: unknown) => {
    if (error instanceof SessionExpired) throw new McpError('The MCP server dropped the session right after it started.');
    throw error;
  });
  return session;
}

async function sessionOf(target: McpTarget, fresh: boolean): Promise<Session> {
  const key = cacheKey(target.url, target.auth);
  const cached = sessions.get(target.key);
  if (!fresh && cached && cached.key === key && Date.now() - cached.at < MCP_SESSION_MS) return cached;
  sessions.delete(target.key);
  const session = await initialize(target);
  sessions.set(target.key, session);
  return session;
}

async function request(target: McpTarget, method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const session = await sessionOf(target, attempt > 0);
    try {
      const { response } = await post(target, { jsonrpc: '2.0', id: nextId++, method, params }, session, timeoutMs);
      session.at = Date.now();
      return response?.result;
    } catch (error) {
      if (!(error instanceof SessionExpired) || attempt > 0) {
        if (error instanceof SessionExpired) throw new McpError('The MCP server keeps ending the session.');
        throw error;
      }
      sessions.delete(target.key);
    }
  }
  throw new McpError('The MCP server keeps ending the session.');
}

export async function mcpListTools(target: McpTarget): Promise<McpToolInfo[]> {
  const tools: McpToolInfo[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < LIST_PAGES; page += 1) {
    const result = await request(target, 'tools/list', cursor ? { cursor } : {});
    const { tools: found, next } = mcpToolList(result);
    for (const tool of found) if (!tools.some((item) => item.name === tool.name)) tools.push(tool);
    if (!next || tools.length >= MCP_TOOLS_MAX) break;
    cursor = next;
  }
  return tools.slice(0, MCP_TOOLS_MAX);
}

export async function mcpCallTool(target: McpTarget, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean; truncated: boolean }> {
  const result = await request(target, 'tools/call', { name, arguments: args }, CALL_TIMEOUT_MS);
  return mcpResultText(result, SOURCE_TEXT_MAX);
}

export function mcpTarget(source: { id: string; url: string; secret: string | null }): McpTarget {
  return { key: source.id, url: source.url, auth: openMcpAuth(source.secret) };
}
