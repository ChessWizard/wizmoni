import type { ExplorerResult } from '@/core/explorer/catalog';
import type { RedisConfig, RedisSecret } from '@/core/resources/kinds';
import type { RespValue } from '@/services/redis/client';
import { redisCommands, RespError } from '@/services/redis/client';
import type { Reachable } from '@/services/hosts/access';

/**
 * Redis answers for the explorer, over the server's own protocol on one short connection per
 * question. Key names and value previews are read only when asked, by someone who may
 * operate, and are never kept.
 */
async function ask(target: Reachable, commands: string[][]): Promise<RespValue[]> {
  const { replies } = await redisCommands(target.config as RedisConfig, target.secret as RedisSecret, commands);
  return replies;
}

function text(value: RespValue): string {
  if (value instanceof RespError) throw value;
  if (value === null) return '';
  if (Array.isArray(value)) return value.map((item) => text(item)).join(' ');
  return String(value);
}

function list(value: RespValue): RespValue[] {
  if (value instanceof RespError) throw value;
  return Array.isArray(value) ? value : [];
}

function pairs(value: RespValue): [string, RespValue][] {
  const items = list(value);
  const out: [string, RespValue][] = [];
  for (let index = 0; index + 1 < items.length; index += 2) out.push([text(items[index]), items[index + 1]]);
  return out;
}

function flatValue(value: RespValue): unknown {
  if (value instanceof RespError) return value.message;
  if (Array.isArray(value)) {
    const items = value as RespValue[];
    if (items.length % 2 === 0 && items.every((item, index) => index % 2 === 1 || typeof item === 'string')) {
      return Object.fromEntries(pairs(items).map(([key, inner]) => [key, flatValue(inner)]));
    }
    return items.map((item) => flatValue(item));
  }
  return value;
}

const CONFIG_KEYS = ['maxmemory', 'maxmemory-policy', 'maxclients', 'timeout', 'tcp-keepalive', 'appendonly', 'appendfsync', 'save', 'hz', 'io-threads', 'repl-backlog-size', 'lazyfree-lazy-eviction', 'latency-monitor-threshold', 'slowlog-log-slower-than', 'slowlog-max-len', 'notify-keyspace-events', 'client-output-buffer-limit'];

const CLIENT_FIELDS = ['id', 'addr', 'name', 'user', 'age', 'idle', 'db', 'cmd', 'flags', 'sub', 'psub', 'qbuf', 'omem', 'tot-mem'];

function preview(value: RespValue, max = 4096): unknown {
  const flat = flatValue(value);
  if (typeof flat === 'string') return flat.length > max ? `${flat.slice(0, max)}…` : flat;
  return flat;
}

export async function redisQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  switch (id) {
    case 'redis.info': {
      const section = params.section && params.section !== 'all' ? [params.section] : ['everything'];
      const [reply] = await ask(target, [['INFO', ...section]]);
      const rows: { section: string; key: string; value: string }[] = [];
      let current = '';
      for (const line of text(reply).split(/\r?\n/)) {
        if (line.startsWith('#')) current = line.slice(1).trim();
        else if (line.includes(':')) {
          const at = line.indexOf(':');
          rows.push({ section: current, key: line.slice(0, at), value: line.slice(at + 1) });
        }
      }
      return { type: 'table', columns: [{ key: 'section' }, { key: 'key', unit: 'code' }, { key: 'value', unit: 'code' }], rows };
    }
    case 'redis.config': {
      const replies = await ask(target, CONFIG_KEYS.map((key) => ['CONFIG', 'GET', key]));
      const rows = replies.flatMap((reply) => (reply instanceof RespError ? [] : pairs(reply).map(([name, value]) => ({ name, value: text(value) }))));
      if (!rows.length && replies[0] instanceof RespError) throw replies[0];
      return { type: 'table', columns: [{ key: 'name', unit: 'code' }, { key: 'value', unit: 'code' }], rows };
    }
    case 'redis.clients': {
      const [reply] = await ask(target, [['CLIENT', 'LIST']]);
      const rows = text(reply)
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const fields = Object.fromEntries(line.split(' ').map((part) => [part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)]));
          return Object.fromEntries(CLIENT_FIELDS.map((field) => [field, ['age', 'idle', 'db', 'sub', 'psub', 'qbuf', 'omem', 'tot-mem', 'id'].includes(field) ? Number(fields[field] ?? 0) : (fields[field] ?? '')]));
        });
      return {
        type: 'table',
        columns: CLIENT_FIELDS.map((key) => ({ key, unit: key === 'age' || key === 'idle' ? ('seconds' as const) : key === 'qbuf' || key === 'omem' || key === 'tot-mem' ? ('bytes' as const) : key === 'id' || key === 'addr' || key === 'flags' ? ('code' as const) : undefined })),
        rows,
      };
    }
    case 'redis.slowlog': {
      const [reply] = await ask(target, [['SLOWLOG', 'GET', params.limit ?? '50']]);
      const rows = list(reply).map((entry) => {
        const fields = list(entry);
        return {
          id: Number(fields[0]),
          at: Number(fields[1]) * 1000,
          duration_us: Number(fields[2]),
          command: list(fields[3])
            .map((arg) => text(arg).slice(0, 80))
            .join(' '),
          client: fields[4] === undefined ? '' : text(fields[4]),
          name: fields[5] === undefined ? '' : text(fields[5]),
        };
      });
      return { type: 'table', columns: [{ key: 'id', unit: 'code' }, { key: 'at', unit: 'time' }, { key: 'duration_us', unit: 'us' }, { key: 'command', unit: 'code' }, { key: 'client', unit: 'code' }, { key: 'name' }], rows };
    }
    case 'redis.latency': {
      const [reply] = await ask(target, [['LATENCY', 'LATEST']]);
      const rows = list(reply).map((entry) => {
        const fields = list(entry);
        return { event: text(fields[0]), at: Number(fields[1]) * 1000, latest_ms: Number(fields[2]), max_ms: Number(fields[3]) };
      });
      return { type: 'table', columns: [{ key: 'event', unit: 'code' }, { key: 'at', unit: 'time' }, { key: 'latest_ms', unit: 'ms' }, { key: 'max_ms', unit: 'ms' }], rows, note: rows.length ? undefined : 'explorer.note.latencyEmpty' };
    }
    case 'redis.memory': {
      const [reply] = await ask(target, [['MEMORY', 'STATS']]);
      const rows = pairs(reply).map(([key, value]) => ({ key, value: Array.isArray(value) ? JSON.stringify(flatValue(value)) : text(value) }));
      return { type: 'table', columns: [{ key: 'key', unit: 'code' }, { key: 'value', unit: 'code' }], rows };
    }
    case 'redis.scan': {
      const limit = Number(params.limit ?? 200);
      const keys: string[] = [];
      let cursor = '0';
      let rounds = 0;
      do {
        const command = ['SCAN', cursor, 'MATCH', params.pattern || '*', 'COUNT', '1000'];
        if (params.type && params.type !== 'any') command.push('TYPE', params.type);
        const [reply] = await ask(target, [command]);
        const [next, found] = list(reply);
        cursor = text(next);
        for (const key of list(found)) if (keys.length < limit) keys.push(text(key));
        rounds += 1;
      } while (cursor !== '0' && keys.length < limit && rounds < 50);
      const details = keys.length ? await ask(target, keys.flatMap((key) => [['TYPE', key], ['PTTL', key], ['MEMORY', 'USAGE', key]])) : [];
      const rows = keys.map((key, index) => {
        const ttl = Number(details[index * 3 + 1]);
        const bytes = details[index * 3 + 2];
        return { key, type: text(details[index * 3]), ttl_s: ttl >= 0 ? Math.round(ttl / 1000) : null, bytes: bytes instanceof RespError || bytes === null ? null : Number(bytes) };
      });
      return { type: 'table', columns: [{ key: 'key', unit: 'code' }, { key: 'type' }, { key: 'ttl_s', unit: 'seconds' }, { key: 'bytes', unit: 'bytes' }], rows, truncated: cursor !== '0' };
    }
    case 'redis.key': {
      const key = params.key;
      const [type, ttl, bytes, encoding] = await ask(target, [['TYPE', key], ['PTTL', key], ['MEMORY', 'USAGE', key], ['OBJECT', 'ENCODING', key]]);
      const kind = text(type);
      if (kind === 'none') throw new Error(`The key ${key} does not exist.`);
      const read: Record<string, string[][]> = {
        string: [['STRLEN', key], ['GETRANGE', key, '0', '4095']],
        list: [['LLEN', key], ['LRANGE', key, '0', '49']],
        set: [['SCARD', key], ['SSCAN', key, '0', 'COUNT', '50']],
        zset: [['ZCARD', key], ['ZRANGE', key, '0', '49', 'WITHSCORES']],
        hash: [['HLEN', key], ['HSCAN', key, '0', 'COUNT', '50']],
        stream: [['XLEN', key], ['XREVRANGE', key, '+', '-', 'COUNT', '20']],
      };
      const [length, value] = read[kind] ? await ask(target, read[kind]) : [null, null];
      const shown = kind === 'set' || kind === 'hash' ? list(value)[1] ?? [] : value;
      const ttlMs = Number(ttl);
      return {
        type: 'json',
        value: {
          key,
          type: kind,
          encoding: encoding instanceof RespError ? null : text(encoding),
          ttlSeconds: ttlMs >= 0 ? Math.round(ttlMs / 1000) : null,
          bytes: bytes instanceof RespError || bytes === null ? null : Number(bytes),
          length: length === null || length instanceof RespError ? null : Number(length),
          value: shown === null ? null : kind === 'hash' ? flatValue(shown) : preview(shown),
        },
        note: 'explorer.note.keyPreview',
      };
    }
    default:
      throw new Error(`Unknown Redis query ${id}`);
  }
}
