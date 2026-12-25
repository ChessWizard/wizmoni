import { connect, credsAuthenticator, nkeyAuthenticator } from '@nats-io/transport-node';
import type { NatsConnection, NodeConnectionOptions } from '@nats-io/transport-node';
import { jetstreamManager } from '@nats-io/jetstream';
import type { NatsConfig, NatsSecret } from '@/core/resources/kinds';
import { describeError } from '@/core/format/errors';
import { checkServerIdentity } from 'node:tls';
import type { PeerCertificate } from 'node:tls';
import { isIP } from 'node:net';
import { isTunnelledUrl, withForward } from '@/services/net/dial';

export function serverNameOptions(serverName: string): { servername?: string; checkServerIdentity?: (host: string, cert: PeerCertificate) => Error | undefined } {
  const name = serverName.trim().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!name) return {};
  return { ...(isIP(name) ? {} : { servername: name }), checkServerIdentity: (_host, cert) => checkServerIdentity(name, cert) };
}

/** Connection options for every client mode a production NATS uses: token, user and password, an NKey seed, a creds file, TLS and mutual TLS. */
export function natsConnectOptions(config: NatsConfig, secret: NatsSecret): NodeConnectionOptions {
  const tls = config.clientTls;
  const useTls = Boolean(tls.ca || tls.cert || secret.clientKey || tls.insecure || /^tls:\/\//i.test(config.serverUrl));
  const encoder = new TextEncoder();
  return {
    servers: config.serverUrl,
    name: 'wizmoni',
    timeout: 5_000,
    maxReconnectAttempts: 0,
    token: config.authMode === 'token' ? secret.token : undefined,
    user: config.authMode === 'userpass' ? config.username : undefined,
    pass: config.authMode === 'userpass' ? secret.password : undefined,
    authenticator:
      config.authMode === 'nkey' && secret.nkeySeed
        ? nkeyAuthenticator(encoder.encode(secret.nkeySeed.trim()))
        : config.authMode === 'creds' && secret.creds
          ? credsAuthenticator(encoder.encode(secret.creds))
          : undefined,
    tls: useTls
      ? ({ ca: tls.ca || undefined, cert: tls.cert || undefined, key: secret.clientKey || undefined, ...(tls.insecure ? { rejectUnauthorized: false } : {}), ...serverNameOptions(tls.serverName) } as NodeConnectionOptions['tls'])
      : undefined,
  };
}

export function withNatsForward<T>(config: NatsConfig, connections: number, work: (near: NatsConfig) => Promise<T>): Promise<T> {
  const url = new URL(config.serverUrl);
  return withForward({ host: url.hostname, port: Number(url.port) || 4222 }, connections, (near) => work({ ...config, serverUrl: `nats://${near.host}:${near.port}`, authMode: 'none', clientTls: { ca: '', cert: '', serverName: '', insecure: false } }));
}

/**
 * A short-lived client connection for what the monitoring endpoints cannot answer: the
 * subjects inside a stream and the headers of its newest messages. Opened per request,
 * closed straight after; wizmoni never subscribes to production traffic.
 */
async function open(config: NatsConfig, secret: NatsSecret): Promise<NatsConnection> {
  if (!config.serverUrl) throw new Error('This resource has no client address (nats://…) configured.');
  return connect(natsConnectOptions(config, secret));
}

export async function withNats<T>(config: NatsConfig, secret: NatsSecret, work: (nc: NatsConnection) => Promise<T>): Promise<T> {
  if (isTunnelledUrl(config.serverUrl)) return withNatsForward(config, 1, (near) => withNats(near, {}, work));
  const nc = await open(config, secret);
  try {
    return await work(nc);
  } finally {
    await nc.close().catch(() => undefined);
  }
}

export async function streamSubjects(
  config: NatsConfig,
  secret: NatsSecret,
  stream: string,
): Promise<{ subject: string; count: number }[]> {
  return withNats(config, secret, async (nc) => {
    const jsm = await jetstreamManager(nc);
    const info = await jsm.streams.info(stream, { subjects_filter: '>' });
    const subjects = (info.state.subjects ?? {}) as Record<string, number>;
    return Object.entries(subjects)
      .map(([subject, count]) => ({ subject, count }))
      .sort((a, b) => b.count - a.count);
  });
}

export interface PeekedMessage {
  seq: number;
  subject: string;
  time: string;
  size: number;
  headers: Record<string, string>;
  preview: string;
}

/** The newest `count` messages of a stream: headers in full, the body cut to a preview. */
export async function peekMessages(
  config: NatsConfig,
  secret: NatsSecret,
  stream: string,
  count: number,
): Promise<PeekedMessage[]> {
  return withNats(config, secret, async (nc) => {
    const jsm = await jetstreamManager(nc);
    const info = await jsm.streams.info(stream);
    const out: PeekedMessage[] = [];
    let seq = info.state.last_seq;
    while (seq >= info.state.first_seq && out.length < count && seq > 0) {
      try {
        const message = await jsm.streams.getMessage(stream, { seq });
        if (message) {
          const headers: Record<string, string> = {};
          for (const [key, values] of message.header ?? []) headers[key] = values.join(', ');
          const body = message.data ?? new Uint8Array();
          out.push({
            seq: message.seq,
            subject: message.subject,
            time: message.time.toISOString(),
            size: body.length,
            headers,
            preview: new TextDecoder().decode(body.slice(0, 600)),
          });
        }
      } catch {
      }
      seq -= 1;
    }
    return out;
  });
}

export async function probeClient(config: NatsConfig, secret: NatsSecret): Promise<{ ok: boolean; error?: string }> {
  try {
    await withNats(config, secret, async (nc) => {
      await nc.flush();
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeError(error) };
  }
}
