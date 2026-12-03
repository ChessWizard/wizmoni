import { connect as connectTcp } from 'node:net';
import type { Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import type { RedisConfig, RedisSecret } from '@/core/resources/kinds';

/**
 * Just enough of the Redis protocol (RESP2) for read-only monitoring: one connection, the
 * commands written in one go, the replies read back in order. No pool and no retries; a
 * collection that fails is reported as one.
 */
export type RespValue = string | number | null | RespValue[] | RespError;

export class RespError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RespError';
  }
}

function encode(args: string[]): Buffer {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) parts.push(`$${Buffer.byteLength(arg)}\r\n${arg}\r\n`);
  return Buffer.from(parts.join(''));
}

/** Read one reply from `buffer` at `offset`; null when it is not all there yet. */
export function parseReply(buffer: Buffer, offset = 0): { value: RespValue; next: number } | null {
  if (offset >= buffer.length) return null;
  const end = buffer.indexOf('\r\n', offset);
  if (end === -1) return null;
  const type = String.fromCharCode(buffer[offset]);
  const line = buffer.toString('utf8', offset + 1, end);
  const after = end + 2;
  switch (type) {
    case '+':
      return { value: line, next: after };
    case '-':
      return { value: new RespError(line), next: after };
    case ':':
      return { value: Number(line), next: after };
    case '$': {
      const length = Number(line);
      if (length < 0) return { value: null, next: after };
      if (buffer.length < after + length + 2) return null;
      return { value: buffer.toString('utf8', after, after + length), next: after + length + 2 };
    }
    case '*': {
      const count = Number(line);
      if (count < 0) return { value: null, next: after };
      const items: RespValue[] = [];
      let cursor = after;
      for (let index = 0; index < count; index += 1) {
        const item = parseReply(buffer, cursor);
        if (!item) return null;
        items.push(item.value);
        cursor = item.next;
      }
      return { value: items, next: cursor };
    }
    default:
      throw new Error(`Unexpected reply from Redis (type ${JSON.stringify(type)}).`);
  }
}

function openSocket(config: RedisConfig, secret: RedisSecret): Promise<Socket> {
  const url = new URL(config.address);
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const port = Number(url.port) || 6379;
  const secure = url.protocol === 'rediss:';
  return new Promise((resolve, reject) => {
    const socket = secure
      ? connectTls({
          host,
          port,
          ca: config.tls.ca || undefined,
          cert: config.tls.cert || undefined,
          key: secret.key || undefined,
          servername: config.tls.serverName || host,
          rejectUnauthorized: !config.tls.insecure,
        })
      : connectTcp({ host, port });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(config.timeoutMs, () => fail(new Error(`No answer from ${host}:${port} within ${config.timeoutMs} ms.`)));
    socket.once('error', fail);
    socket.once(secure ? 'secureConnect' : 'connect', () => {
      socket.off('error', fail);
      resolve(socket);
    });
  });
}

/**
 * Send commands on one connection and return their replies in order, plus the time the
 * first one took to come back, which is the round trip of a PING when that is first. The
 * login, when there is one, is sent first and its reply is checked, not returned.
 */
export async function redisCommands(config: RedisConfig, secret: RedisSecret, commands: string[][]): Promise<{ replies: RespValue[]; firstReplyMs: number }> {
  const socket = await openSocket(config, secret);
  const login: string[][] = secret.password ? [config.username ? ['AUTH', config.username, secret.password] : ['AUTH', secret.password]] : [];
  const all = [...login, ...commands];
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const replies: RespValue[] = [];
    let firstReplyMs = -1;
    const started = performance.now();
    const finish = (error: Error | null) => {
      socket.removeAllListeners('data');
      socket.end();
      socket.destroy();
      if (error) reject(error);
      else resolve({ replies: replies.slice(login.length), firstReplyMs: Math.max(0, firstReplyMs) });
    };
    socket.setTimeout(config.timeoutMs, () => finish(new Error(`Redis stopped answering after ${config.timeoutMs} ms.`)));
    socket.once('error', (error) => finish(error));
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        let parsed = parseReply(buffer);
        while (parsed) {
          if (replies.length === login.length && firstReplyMs < 0) firstReplyMs = performance.now() - started;
          replies.push(parsed.value);
          buffer = buffer.subarray(parsed.next);
          if (replies.length === login.length && login.length && parsed.value instanceof RespError) {
            finish(new Error(`Redis refused the login: ${parsed.value.message}`));
            return;
          }
          if (replies.length === all.length) {
            finish(null);
            return;
          }
          parsed = parseReply(buffer);
        }
      } catch (error) {
        finish(error as Error);
      }
    });
    socket.write(Buffer.concat(all.map(encode)));
  });
}
