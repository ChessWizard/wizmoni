import type { RedisSnapshot } from '@/core/redis/derive';
import { parseInfo } from '@/core/redis/info';
import type { RedisConfig, RedisSecret } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { RespError, redisCommands } from './client';

function hostOf(address: string): string {
  const url = new URL(address);
  return `${url.hostname}:${url.port || '6379'}`;
}

/**
 * One reading of a Redis server: a PING for the round trip, INFO for everything it
 * reports about itself, and the slow log's length. A command a managed service refuses
 * (SLOWLOG on some) leaves its figure unknown instead of failing the collection.
 */
export async function collectRedis(config: RedisConfig, secret: RedisSecret): Promise<RedisSnapshot> {
  const at = Date.now();
  const { replies, firstReplyMs } = await redisCommands(config, secret, [['PING'], ['INFO', 'all'], ['SLOWLOG', 'LEN']]);
  const [ping, info, slowlog] = replies;
  if (ping instanceof RespError) throw new Error(`Redis answered PING with an error: ${ping.message}`);
  if (info instanceof RespError || typeof info !== 'string') throw new Error(`Redis did not answer INFO${info instanceof RespError ? `: ${info.message}` : ''}.`);
  return {
    at,
    address: hostOf(config.address),
    latencyMs: Math.round(firstReplyMs * 100) / 100,
    info: parseInfo(info),
    slowlogLen: typeof slowlog === 'number' ? slowlog : null,
    own: { commands: 3 + (secret.password ? 1 : 0), connections: 1 },
  };
}

/** For the form's test button: whether the server answers, its version and its role. */
export async function probeRedis(config: RedisConfig, secret: RedisSecret): Promise<{ ok: boolean; version?: string; role?: string; latencyMs?: number; error?: string }> {
  try {
    const snapshot = await collectRedis(config, secret);
    return { ok: true, version: snapshot.info.server?.redis_version, role: snapshot.info.replication?.role, latencyMs: snapshot.latencyMs };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}
