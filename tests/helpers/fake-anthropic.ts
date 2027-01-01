import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

export interface FakeReply {
  status?: number;
  error?: string;
  content?: Json[];
  stop?: string;
  container?: string;
}

export interface FakeFile {
  name: string;
  data: Buffer;
}

export interface FakeAnthropic {
  url: string;
  asked: Json[];
  uploads: { name: string; body: string }[];
  deleted: string[];
  files: Map<string, FakeFile>;
  replies: FakeReply[];
  close: () => Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function eventsOf(reply: FakeReply, model: string): string {
  const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const lines: [string, Json][] = [['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage, container: null } }]];
  (reply.content ?? []).forEach((block, index) => {
    if (block.type === 'text') {
      lines.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }]);
      lines.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }]);
    } else if (block.type === 'server_tool_use' || block.type === 'tool_use') {
      lines.push(['content_block_start', { type: 'content_block_start', index, content_block: { ...block, input: {} } }]);
      lines.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }]);
    } else lines.push(['content_block_start', { type: 'content_block_start', index, content_block: block }]);
    lines.push(['content_block_stop', { type: 'content_block_stop', index }]);
  });
  lines.push(['message_delta', { type: 'message_delta', delta: { stop_reason: reply.stop ?? 'end_turn', stop_sequence: null, container: reply.container ? { id: reply.container, expires_at: '2027-01-30T00:00:00Z', skills: null } : null }, usage: { output_tokens: 5 } }]);
  lines.push(['message_stop', { type: 'message_stop' }]);
  return lines.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

/** A small stand-in for the Anthropic API: it streams the prepared replies in order and keeps every request it got. */
export async function fakeAnthropic(): Promise<FakeAnthropic> {
  const fake: Omit<FakeAnthropic, 'url' | 'close'> = { asked: [], uploads: [], deleted: [], files: new Map(), replies: [] };
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname;
      const body = await bodyOf(request);
      const json = (status: number, value: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      };
      const refused = (status: number, message: string) => json(status, { type: 'error', error: { type: status === 404 ? 'not_found_error' : 'invalid_request_error', message } });
      if (request.method === 'POST' && path === '/v1/messages') {
        const asked = JSON.parse(body.toString('utf8')) as Json;
        fake.asked.push(asked);
        const reply = fake.replies.shift();
        if (!reply) return refused(400, 'no reply is prepared');
        if (reply.error) return refused(reply.status ?? 400, reply.error);
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(eventsOf(reply, String(asked.model)));
        return;
      }
      if (request.method === 'POST' && path === '/v1/files') {
        const text = body.toString('latin1');
        const name = /filename="([^"]+)"/.exec(text)?.[1] ?? '';
        fake.uploads.push({ name, body: text });
        return json(200, { id: `file_in_${fake.uploads.length}`, type: 'file', filename: name, mime_type: 'text/plain', size_bytes: body.length, created_at: '2026-12-30T00:00:00Z' });
      }
      const [, id, content] = /^\/v1\/files\/([^/]+)(\/content)?$/.exec(path) ?? [];
      if (id && request.method === 'DELETE') {
        fake.deleted.push(id);
        return json(200, { id, type: 'file_deleted' });
      }
      const file = id ? fake.files.get(id) : undefined;
      if (!file) return refused(404, 'not found');
      if (content) {
        response.writeHead(200, { 'content-type': 'application/octet-stream' });
        response.end(file.data);
        return;
      }
      return json(200, { id, type: 'file', filename: file.name, mime_type: 'application/octet-stream', size_bytes: file.data.length, created_at: '2026-12-30T00:00:00Z', downloadable: true });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    ...fake,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(() => resolve()))),
  };
}
