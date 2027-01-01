import { randomUUID } from 'node:crypto';
import { describeError } from '@/core/format/errors';
import { RateLimiter } from '@/services/api/rates';
import { SERVER_BEAT_MS, beat, leave, sweepApi } from '@/services/api/servers';
import { hasServerSecret } from '@/services/auth/secret';
import { prisma } from '@/services/db/client';
import type { LogLine } from './app';
import { createApi } from './app';
import type { NodeOptions } from './node';
import { nodeServer } from './node';

const SWEEP_MS = 10 * 60_000;
const FINISH_MS = 30_000;

function proxyHeader(value: string | undefined): NodeOptions['proxyHeader'] {
  const given = (value ?? '').trim().toLowerCase();
  if (['on', 'true', '1', 'yes', 'x-forwarded-for'].includes(given)) return 'x-forwarded-for';
  return given === 'x-real-ip' ? given : null;
}

function portOf(value: string | undefined): number {
  const port = Number(value || 3201);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`WIZMONI_API_PORT "${value}" is not a port.`);
  return port;
}

const say = (line: string) => process.stdout.write(`${line}\n`);
const complain = (what: string, error: unknown) => console.error(`[wizmoni-api] ${what}: ${describeError(error)}`);

function logLine(line: LogLine): void {
  say(`${line.at} ${line.status} ${line.method} ${line.route} ${line.ms}ms ${line.requestId}${line.caller ? ` ${line.caller}` : ''}${line.code ? ` ${line.code}` : ''}`);
}

function settings(env: NodeJS.ProcessEnv) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not set. The API server uses the database of the console.');
  if (!hasServerSecret()) throw new Error('AUTH_SECRET is not set. Give the API server the same AUTH_SECRET as the console, or its keys will not be recognized.');
  return { port: portOf(env.WIZMONI_API_PORT), host: env.WIZMONI_API_HOST || '0.0.0.0', proxyHeader: proxyHeader(env.WIZMONI_API_TRUST_PROXY), log: (env.WIZMONI_API_LOG ?? 'on').toLowerCase() !== 'off' };
}

/** Run the API on its own, beside the console and on the same database. */
export function start(version: string, env: NodeJS.ProcessEnv = process.env): void {
  const { port, host, proxyHeader: trusted, log } = settings(env);
  const id = randomUUID();
  const startedAt = new Date();
  const api = createApi({ version, limiter: new RateLimiter(), log: log ? logLine : undefined, report: (error, requestId) => console.error(`[wizmoni-api] ${requestId}:`, error) });
  const server = nodeServer(api, { proxyHeader: trusted }, (error) => complain('request', error));
  let heard = true;
  const tell = () =>
    void beat({ id, version, startedAt }).then(
      () => (heard = true),
      (error: unknown) => {
        if (heard) complain('the database does not answer', error);
        heard = false;
      },
    );
  const timers = [setInterval(tell, SERVER_BEAT_MS), setInterval(() => void sweepApi(), SWEEP_MS)];
  let stopping = false;

  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    say(`wizmoni API: ${signal}, finishing open requests`);
    timers.forEach(clearInterval);
    server.close();
    const finished = await api.stop(FINISH_MS);
    if (!finished) say('wizmoni API: some answers were still being written when time ran out');
    await leave(id).catch(() => undefined);
    server.closeAllConnections();
    await prisma.$disconnect().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('unhandledRejection', (error) => complain('unhandled', error));
  server.on('error', (error) => {
    complain(`cannot listen on ${host}:${port}`, error);
    process.exit(1);
  });
  server.listen({ port, host, backlog: 1_024 }, () => {
    say(`wizmoni API ${version} on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    tell();
  });
}
