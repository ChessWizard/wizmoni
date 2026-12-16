import { X509Certificate } from 'node:crypto';
import type { Socket } from 'node:net';
import { connect as netConnect } from 'node:net';
import type { ConnectionOptions, DetailedPeerCertificate, SecureContext, TLSSocket } from 'node:tls';
import tls from 'node:tls';
import type { OcspStatus } from '@/core/certs/der';
import { ocspStatus } from '@/core/certs/der';
import { failureStage } from '@/core/certs/problems';
import type { CertificateProtocol } from '@/core/certs/targets';
import type { CheckFailureStage } from '@/core/certs/types';
import { defaultRoots } from './x509';

export interface ProbeOptions {
  host: string;
  port: number;
  protocol: CertificateProtocol;
  identity: string;
  sni: string | null;
  ca: string[];
  cert?: string;
  key?: string;
  timeoutMs?: number;
  natsInfoWaitMs?: number;
  closeWaitMs?: number;
}

export interface PeerReading {
  leaf: X509Certificate;
  chain: X509Certificate[];
  protocol: string | null;
  cipher: string | null;
  authorized: boolean;
  authorizationError: string | null;
  identityError: string | null;
  ocsp: OcspStatus | null;
  clientCertNote: string | null;
  tlsFirst: boolean;
}

export type ProbeResult =
  | { kind: 'certificate'; peer: PeerReading }
  | { kind: 'no-tls'; detail: string }
  | { kind: 'failed'; stage: CheckFailureStage; code: string | null; message: string };

const SSL_REQUEST = Buffer.from([0x00, 0x00, 0x00, 0x08, 0x04, 0xd2, 0x16, 0x2f]);

function contextFor(options: ProbeOptions): { context: SecureContext; note: string | null } {
  const base = { minVersion: 'TLSv1' as const, ciphers: 'DEFAULT:@SECLEVEL=0', ...(options.ca.length ? { ca: [...defaultRoots(), ...options.ca] } : {}) };
  if (options.cert && options.key) {
    try {
      return { context: tls.createSecureContext({ ...base, cert: options.cert, key: options.key }), note: null };
    } catch (error) {
      return { context: tls.createSecureContext(base), note: `The client certificate was not used: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  return { context: tls.createSecureContext(base), note: options.cert && !options.key ? 'The client certificate was not used: its private key is missing.' : null };
}

function chainOf(peer: DetailedPeerCertificate): X509Certificate[] {
  const out: X509Certificate[] = [];
  const seen = new Set<string>([peer.fingerprint256]);
  let current: DetailedPeerCertificate | undefined = peer.issuerCertificate;
  while (current && current.raw && !seen.has(current.fingerprint256) && out.length < 8) {
    seen.add(current.fingerprint256);
    try {
      out.push(new X509Certificate(current.raw));
    } catch {
      break;
    }
    if (current.issuerCertificate === current) break;
    current = current.issuerCertificate;
  }
  return out;
}

function codeOf(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function probe(options: ProbeOptions): Promise<ProbeResult> {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const closeWaitMs = options.closeWaitMs ?? 1_500;
  return new Promise((resolve) => {
    let stage: 'connect' | 'preamble' | 'tls' = 'connect';
    let settled = false;
    let secure: TLSSocket | null = null;
    let tlsFirst = false;
    let infoTimer: NodeJS.Timeout | null = null;
    let ocspDer: Buffer | null = null;
    const plain: Socket = netConnect({ host: options.host, port: options.port });

    const closeGracefully = (socket: Socket | TLSSocket, done: () => void) => {
      let finished = false;
      const end = () => {
        if (finished) return;
        finished = true;
        clearTimeout(cap);
        if (!socket.destroyed) socket.destroy();
        if (!plain.destroyed) plain.destroy();
        done();
      };
      const cap = setTimeout(end, closeWaitMs);
      socket.once('close', end);
      socket.on('error', () => undefined);
      socket.resume();
      socket.end();
    };

    const settle = (result: ProbeResult, socket: Socket | TLSSocket | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (infoTimer) clearTimeout(infoTimer);
      if (socket) closeGracefully(socket, () => resolve(result));
      else {
        secure?.destroy();
        plain.destroy();
        resolve(result);
      }
    };

    const fail = (error: unknown, timedOut = false) => {
      const code = codeOf(error);
      const hint = tlsFirst && stage === 'tls' ? ' (the server sent no NATS INFO line, so TLS was started first)' : '';
      settle({ kind: 'failed', stage: failureStage(code, stage, timedOut), code, message: `${messageOf(error)}${hint}` }, null);
    };

    const timer = setTimeout(() => fail(new Error(`No ${stage === 'tls' ? 'TLS handshake' : stage === 'connect' ? 'connection' : 'answer'} from ${options.host}:${options.port} within ${timeoutMs} ms.`), true), timeoutMs);

    const upgrade = () => {
      if (settled) return;
      stage = 'tls';
      plain.removeAllListeners('data');
      let context: { context: SecureContext; note: string | null };
      try {
        context = contextFor(options);
      } catch (error) {
        settle({ kind: 'failed', stage: 'config', code: codeOf(error), message: messageOf(error) }, plain);
        return;
      }
      const connectOptions: ConnectionOptions & { requestOCSP: boolean } = {
        socket: plain,
        secureContext: context.context,
        servername: options.sni ?? undefined,
        rejectUnauthorized: false,
        checkServerIdentity: () => undefined,
        requestOCSP: true,
      };
      const socket = tls.connect(connectOptions);
      secure = socket;
      socket.once('OCSPResponse', (response: Buffer) => {
        ocspDer = response;
      });
      socket.once('secureConnect', () => {
        if (settled) return;
        const peer = socket.getPeerCertificate(true) as DetailedPeerCertificate;
        if (!peer || !peer.raw) {
          settle({ kind: 'failed', stage: 'tls', code: null, message: 'The server finished the handshake without presenting a certificate.' }, socket);
          return;
        }
        let leaf: X509Certificate;
        try {
          leaf = new X509Certificate(peer.raw);
        } catch (error) {
          settle({ kind: 'failed', stage: 'tls', code: null, message: `The server's certificate could not be read: ${messageOf(error)}` }, socket);
          return;
        }
        const identity = tls.checkServerIdentity(options.identity, peer);
        const cipher = socket.getCipher();
        const authorizationError = socket.authorizationError as unknown;
        settle(
          {
            kind: 'certificate',
            peer: {
              leaf,
              chain: chainOf(peer),
              protocol: socket.getProtocol() ?? null,
              cipher: cipher?.standardName ?? cipher?.name ?? null,
              authorized: socket.authorized,
              authorizationError: socket.authorized ? null : authorizationError instanceof Error ? codeOf(authorizationError) ?? authorizationError.message : authorizationError ? String(authorizationError) : null,
              identityError: identity ? identity.message : null,
              ocsp: ocspDer && ocspDer.length ? ocspStatus(new Uint8Array(ocspDer), leaf.serialNumber, Date.now()) : null,
              clientCertNote: context.note,
              tlsFirst,
            },
          },
          socket,
        );
      });
      socket.on('error', (error) => fail(error));
    };

    plain.on('error', (error) => fail(error));
    plain.once('end', () => {
      if (stage === 'preamble') settle({ kind: 'failed', stage: 'protocol', code: null, message: 'The server closed the connection before TLS started.' }, null);
    });
    plain.once('connect', () => {
      stage = 'preamble';
      if (options.protocol === 'tls') {
        upgrade();
        return;
      }
      if (options.protocol === 'postgres') {
        plain.once('data', (chunk: Buffer) => {
          if (settled) return;
          const answer = String.fromCharCode(chunk[0]);
          if (answer === 'S' && chunk.length === 1) upgrade();
          else if (answer === 'N' && chunk.length === 1) settle({ kind: 'no-tls', detail: 'The PostgreSQL server answered the SSLRequest with N: it does not offer TLS.' }, plain);
          else settle({ kind: 'failed', stage: 'protocol', code: null, message: answer === 'S' ? 'The server sent data after accepting TLS, before the handshake.' : 'The server did not answer the PostgreSQL SSLRequest.' }, plain);
        });
        plain.write(SSL_REQUEST);
        return;
      }
      let buffer = '';
      infoTimer = setTimeout(() => {
        if (settled || buffer.length) return;
        tlsFirst = true;
        upgrade();
      }, options.natsInfoWaitMs ?? 1_500);
      plain.on('data', (chunk: Buffer) => {
        if (settled || stage !== 'preamble') return;
        buffer += chunk.toString('utf8');
        const end = buffer.indexOf('\r\n');
        if (end < 0) {
          const looksLikeInfo = buffer.length >= 5 ? buffer.startsWith('INFO ') : 'INFO '.startsWith(buffer);
          if (buffer.length > 64 * 1024 || !looksLikeInfo) settle({ kind: 'failed', stage: 'protocol', code: null, message: 'The server did not answer like a NATS server.' }, plain);
          return;
        }
        if (infoTimer) clearTimeout(infoTimer);
        const line = buffer.slice(0, end);
        if (!line.startsWith('INFO ')) {
          settle({ kind: 'failed', stage: 'protocol', code: null, message: 'The server did not answer like a NATS server.' }, plain);
          return;
        }
        let info: { tls_required?: boolean; tls_available?: boolean } = {};
        try {
          info = JSON.parse(line.slice(5)) as typeof info;
        } catch {
          info = {};
        }
        if (info.tls_required || info.tls_available) upgrade();
        else settle({ kind: 'no-tls', detail: 'The NATS server does not offer TLS on this port.' }, plain);
      });
    });
  });
}
