import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { Socket } from 'node:net';
import type { SyncHeader } from '@/core/backups/formats';
import { parseSyncHeader } from '@/core/backups/formats';
import { readableAddress } from '@/core/remote/model';
import type { RedisConfig, RedisSecret } from '@/core/resources/kinds';
import { dial, dialTls } from '@/services/net/dial';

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
      ? dialTls(
          { host, port },
          {
            ca: config.tls.ca || undefined,
            cert: config.tls.cert || undefined,
            key: secret.key || undefined,
            servername: config.tls.serverName || host,
            rejectUnauthorized: !config.tls.insecure,
          },
        )
      : dial({ host, port });
    const fail = (error: Error) => {
      socket.destroy();
      reject(error);
    };
    socket.setTimeout(config.timeoutMs, () => fail(new Error(`No answer from ${readableAddress(host)}:${port} within ${config.timeoutMs} ms.`)));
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

/**
 * Copy the server's snapshot to a file the way `redis-cli --rdb` does: log in, say that only
 * the snapshot is wanted (`REPLCONF rdb-only`, which servers before 7.0 refuse and which is
 * then simply skipped), ask for a full synchronisation as a new replica would, write the
 * snapshot as it arrives and hang up before any replication stream follows. The server forks
 * once to make the snapshot, exactly as it does for a new replica. The file is written as the
 * bytes come, so a large snapshot never sits in memory. Each command waits for the answer to
 * the one before: Redis refuses SYNC while an earlier reply is still on its way out.
 */
export async function redisRdbDump(config: RedisConfig, secret: RedisSecret, file: string, idleMs = 120_000): Promise<{ bytes: number }> {
  const socket = await openSocket(config, secret);
  const out = createWriteStream(file, { mode: 0o600 });
  const login: string[][] = secret.password ? [config.username ? ['AUTH', config.username, secret.password] : ['AUTH', secret.password]] : [];
  const steps = [...login, ['REPLCONF', 'rdb-only', '1']];
  const prelude = steps.length;
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    let lines = 0;
    let header: SyncHeader | null = null;
    let received = 0;
    let tail = Buffer.alloc(0);
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      out.destroy();
      void rm(file, { force: true }).finally(() => reject(error));
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners('data');
      socket.destroy();
      out.end(() => resolve({ bytes: received }));
    };
    const write = (chunk: Buffer) => {
      if (!chunk.length) return;
      if (!out.write(chunk)) {
        socket.pause();
        out.once('drain', () => socket.resume());
      }
    };
    const payload = (chunk: Buffer) => {
      if (!header || header.kind === 'error') return;
      if (header.kind === 'sized') {
        const take = chunk.subarray(0, header.bytes - received);
        write(take);
        received += take.length;
        if (received >= header.bytes) finish();
        return;
      }
      const mark = Buffer.from(header.mark, 'latin1');
      const joined = Buffer.concat([tail, chunk]);
      if (joined.length >= mark.length && joined.subarray(joined.length - mark.length).equals(mark)) {
        const body = joined.subarray(0, joined.length - mark.length);
        write(body);
        received += body.length;
        finish();
        return;
      }
      const keep = Math.min(mark.length, joined.length);
      const body = joined.subarray(0, joined.length - keep);
      write(body);
      received += body.length;
      tail = Buffer.from(joined.subarray(joined.length - keep));
    };

    socket.setTimeout(idleMs, () => fail(new Error(`Redis sent nothing for ${Math.round(idleMs / 1000)} s while the snapshot was being copied.`)));
    socket.once('error', (error) => fail(error));
    socket.once('close', () => fail(new Error('Redis closed the connection before the snapshot was complete.')));
    out.once('error', (error) => fail(error));
    socket.on('data', (chunk: Buffer) => {
      if (header) {
        payload(chunk);
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      while (!header) {
        if (lines >= prelude) {
          let skip = 0;
          while (skip < buffer.length && buffer[skip] === 0x0a) skip++;
          buffer = buffer.subarray(skip);
        }
        const end = buffer.indexOf('\r\n');
        if (end < 0) return;
        const line = buffer.subarray(0, end).toString('latin1');
        buffer = buffer.subarray(end + 2);
        if (lines < prelude) {
          lines++;
          if (lines <= login.length && line.startsWith('-')) {
            fail(new Error(`Redis refused the login: ${line.slice(1).trim()}`));
            return;
          }
          socket.write(encode(lines < prelude ? steps[lines] : ['SYNC']));
          continue;
        }
        const parsed = parseSyncHeader(line);
        if (!parsed) {
          fail(new Error(`Redis answered the synchronisation request with ${JSON.stringify(line.slice(0, 80))}.`));
          return;
        }
        if (parsed.kind === 'error') {
          fail(new Error(`Redis refused to send a snapshot: ${parsed.message}`));
          return;
        }
        header = parsed;
        const rest = buffer;
        buffer = Buffer.alloc(0);
        payload(rest);
      }
    });
    socket.write(encode(steps[0]));
  });
}
