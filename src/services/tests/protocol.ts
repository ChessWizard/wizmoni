import { jetstreamManager } from '@nats-io/jetstream';
import type { ClickHouseConfig, NatsConfig, PostgresConfig, RedisConfig } from '@/core/resources/kinds';
import { clickhouseConfigSchema, natsConfigSchema, postgresConfigSchema, redisConfigSchema } from '@/core/resources/kinds';
import { textOf } from '@/core/checks/model';
import type { ProtocolStep } from '@/core/tests/model';
import { chQuery, clickhouseAccess, readOnlyStatement } from '@/services/clickhouse/client';
import { withNats } from '@/services/nats/client';
import { pgQuery, pgReadOnly, postgresAccess } from '@/services/postgres/client';
import { RespError, redisCommands } from '@/services/redis/client';
import type { RespValue } from '@/services/redis/client';
import { clickhouseSecretOf, natsSecretOf, postgresSecretOf, redisSecretOf } from '@/services/resources/repo';

export interface ProtocolAnswer {
  ms: number;
  value: string;
  count: number | null;
}

export interface ProtocolContext {
  runId: string;
  timeoutMs: number;
  signal: AbortSignal;
}

export interface ProtocolDriver {
  run(step: ProtocolStep, context: ProtocolContext): Promise<ProtocolAnswer>;
}

export class ProtocolRefused extends Error {}

export const REDIS_READ_COMMANDS = ['PING', 'ECHO', 'INFO', 'DBSIZE', 'TIME', 'EXISTS', 'TYPE', 'TTL', 'PTTL', 'STRLEN', 'LLEN', 'SCARD', 'ZCARD', 'HLEN', 'XLEN', 'GET', 'HGET'];

export function testSubject(step: ProtocolStep, runId: string): string {
  const subject = (step.subject || `_wizmoni.test.{{run}}`).replace(/\{\{\s*run\s*\}\}/g, runId);
  if (!/^[^\s*>]+$/.test(subject)) throw new ProtocolRefused('A test subject has no spaces or wildcards.');
  return subject;
}

export function redisWords(text: string): string[] {
  const words: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) words.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : (match[2] ?? match[3]));
  return words;
}

export function readOnlySql(sql: string): string {
  const checked = readOnlyStatement(sql);
  if (!checked.ok) throw new ProtocolRefused('Only one read-only statement (SELECT, WITH, SHOW, EXPLAIN) runs against an existing system.');
  return checked.statement;
}

function since(started: number): number {
  return performance.now() - started;
}

function within<T>(work: Promise<T>, timeoutMs: number, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer within ${timeoutMs} ms.`)), timeoutMs);
    const stop = () => reject(new Error('Stopped.'));
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    });
  });
}

function natsDriver(config: NatsConfig, id: string): ProtocolDriver {
  return {
    async run(step, context) {
      const secret = await natsSecretOf(id);
      return within(
        withNats(config, secret, async (nc) => {
          const started = performance.now();
          switch (step.op) {
            case 'connect':
            case 'info':
              await nc.flush();
              return { ms: since(started), value: step.op === 'info' ? (nc.info?.version ?? '') : 'connected', count: null };
            case 'ping': {
              const rtt = await nc.rtt();
              return { ms: rtt, value: 'PONG', count: null };
            }
            case 'pubsub':
            case 'write': {
              const subject = testSubject(step, context.runId);
              try {
                const jsm = await jetstreamManager(nc, { timeout: Math.min(5_000, context.timeoutMs) });
                const stream = await jsm.streams.find(subject).catch(() => null);
                if (stream && step.op === 'pubsub') throw new ProtocolRefused(`The stream ${stream} stores ${subject}; pick a subject no stream captures.`);
              } catch (error) {
                if (error instanceof ProtocolRefused) throw error;
              }
              const begun = performance.now();
              if (step.op === 'write') {
                nc.publish(subject, 'wizmoni');
                await nc.flush();
                return { ms: since(begun), value: 'published', count: null };
              }
              const subscription = nc.subscribe(subject, { max: 1 });
              const received = (async () => {
                for await (const message of subscription) return message.subject;
                return null;
              })();
              nc.publish(subject, 'wizmoni');
              const got = await within(received, context.timeoutMs, context.signal).finally(() => subscription.unsubscribe());
              if (!got) throw new Error('The test message did not come back.');
              return { ms: since(begun), value: 'received', count: 1 };
            }
            default:
              throw new ProtocolRefused(`${step.op} is not a NATS check.`);
          }
        }),
        context.timeoutMs + 5_000,
        context.signal,
      );
    },
  };
}

function respText(value: RespValue): string {
  if (value instanceof RespError) return value.message;
  return textOf(value);
}

function redisDriver(config: RedisConfig, id: string): ProtocolDriver {
  return {
    async run(step, context) {
      const secret = await redisSecretOf(id);
      let words: string[];
      if (step.op === 'ping' || step.op === 'connect') words = ['PING'];
      else if (step.op === 'info') words = ['INFO', 'server'];
      else if (step.op === 'write') words = ['SET', step.key || `_wizmoni:test:${context.runId}`, 'wizmoni', 'EX', '60'];
      else if (step.op === 'query') {
        words = redisWords(step.query);
        if (!words.length) throw new ProtocolRefused('The command is empty.');
        if (!REDIS_READ_COMMANDS.includes(words[0].toUpperCase())) throw new ProtocolRefused(`${words[0].toUpperCase()} is not a read-only command; run it in a sandbox.`);
      } else throw new ProtocolRefused(`${step.op} is not a Redis check.`);
      const answer = await within(redisCommands({ ...config, timeoutMs: Math.min(config.timeoutMs, context.timeoutMs) }, secret, [words]), context.timeoutMs + 2_000, context.signal);
      const reply = answer.replies[0];
      if (reply instanceof RespError) throw new Error(reply.message);
      if (step.op === 'info') return { ms: answer.firstReplyMs, value: /redis_version:([^\r\n]+)/.exec(respText(reply))?.[1] ?? '', count: null };
      return { ms: answer.firstReplyMs, value: respText(reply).slice(0, 2000), count: Array.isArray(reply) ? reply.length : null };
    },
  };
}

function postgresDriver(config: PostgresConfig, id: string): ProtocolDriver {
  return {
    async run(step, context) {
      const access = postgresAccess(config, await postgresSecretOf(id));
      const started = performance.now();
      if (step.op === 'connect' || step.op === 'ping') {
        await within(pgQuery(access, 'SELECT 1', [], context.timeoutMs), context.timeoutMs + 2_000, context.signal);
        return { ms: since(started), value: 'connected', count: null };
      }
      if (step.op === 'info') {
        const result = await within(pgQuery<{ server_version: string }>(access, 'SHOW server_version', [], context.timeoutMs), context.timeoutMs + 2_000, context.signal);
        return { ms: since(started), value: String(result.rows[0]?.server_version ?? ''), count: null };
      }
      if (step.op === 'query') {
        const statement = readOnlySql(step.query);
        const result = await within(pgReadOnly(access, statement, { limit: 100, timeoutMs: context.timeoutMs, cursor: /^(SELECT|WITH)\b/i.test(statement) }), context.timeoutMs + 6_000, context.signal);
        return { ms: since(started), value: textOf(result.rows[0] ? Object.values(result.rows[0])[0] : '').slice(0, 2000), count: result.rows.length };
      }
      if (step.op === 'write') {
        if (!step.query.trim()) throw new ProtocolRefused('The statement is empty.');
        const result = await within(pgQuery(access, step.query, [], context.timeoutMs), context.timeoutMs + 2_000, context.signal);
        return { ms: since(started), value: 'done', count: result.rows.length };
      }
      throw new ProtocolRefused(`${step.op} is not a PostgreSQL check.`);
    },
  };
}

function clickhouseDriver(config: ClickHouseConfig, id: string): ProtocolDriver {
  return {
    async run(step, context) {
      const access = clickhouseAccess(config, await clickhouseSecretOf(id));
      const started = performance.now();
      const query = async (sql: string) => within(chQuery<Record<string, unknown>>(access, sql, { timeoutMs: context.timeoutMs, maxBytes: 1024 * 1024 }), context.timeoutMs + 2_000, context.signal);
      if (step.op === 'connect' || step.op === 'ping') {
        await query('SELECT 1');
        return { ms: since(started), value: 'connected', count: null };
      }
      if (step.op === 'info') {
        const result = await query('SELECT version() AS version');
        return { ms: since(started), value: String(result.rows[0]?.version ?? ''), count: null };
      }
      if (step.op === 'query') {
        const result = await query(readOnlySql(step.query));
        return { ms: since(started), value: textOf(result.rows[0] ? Object.values(result.rows[0])[0] : '').slice(0, 2000), count: result.rows.length };
      }
      throw new ProtocolRefused(`${step.op} against an existing ClickHouse runs in a sandbox only.`);
    },
  };
}

export function protocolDriver(resource: { id: string; kind: string; config: unknown }): ProtocolDriver | null {
  switch (resource.kind) {
    case 'nats': {
      const parsed = natsConfigSchema.safeParse(resource.config);
      return parsed.success ? natsDriver(parsed.data, resource.id) : null;
    }
    case 'redis': {
      const parsed = redisConfigSchema.safeParse(resource.config);
      return parsed.success ? redisDriver(parsed.data, resource.id) : null;
    }
    case 'postgres': {
      const parsed = postgresConfigSchema.safeParse(resource.config);
      return parsed.success ? postgresDriver(parsed.data, resource.id) : null;
    }
    case 'clickhouse': {
      const parsed = clickhouseConfigSchema.safeParse(resource.config);
      return parsed.success ? clickhouseDriver(parsed.data, resource.id) : null;
    }
    default:
      return null;
  }
}

