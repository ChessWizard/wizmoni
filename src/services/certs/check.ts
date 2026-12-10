import { connect as netConnect } from 'node:net';
import type { DetailedPeerCertificate, TLSSocket } from 'node:tls';
import { connect as tlsConnect } from 'node:tls';
import type { CertificateTarget } from '@/core/certs/targets';
import { certificateTargets } from '@/core/certs/targets';
import type { CertificateCheck } from '@/core/certs/types';
import { daysLeft, isGoogleManaged } from '@/core/certs/types';
import { describeError } from '@/core/format/errors';
import type { ResourceRecord } from '@/services/resources/repo';
import { getResource, rawSecretOf } from '@/services/resources/repo';
import type { Socket } from 'node:net';

/**
 * Certificate checks: a TLS handshake with each TLS address of a resource, about once an hour.
 * The handshake never sends anything after it; wizmoni reads the certificate the server
 * presents, whether it verifies against the trust the resource was given, the protocol and
 * the cipher, and closes. Readings stay in memory: they are cheap to take again after a restart.
 */
const CHECK_EVERY_MS = 60 * 60_000;
const TIMEOUT_MS = 8_000;

interface Cached {
  at: number;
  checks: CertificateCheck[];
  refreshing: Promise<CertificateCheck[]> | null;
}

const store = globalThis as typeof globalThis & { __wizmoniCerts?: Map<string, Cached> };
const cache: Map<string, Cached> = store.__wizmoniCerts ?? new Map();
store.__wizmoniCerts = cache;

function nameOf(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const entries = Object.entries(value as Record<string, string | string[]>);
  const common = entries.find(([key]) => key === 'CN');
  if (common) return Array.isArray(common[1]) ? common[1].join(', ') : common[1];
  return entries.map(([key, part]) => `${key}=${Array.isArray(part) ? part.join('+') : part}`).join(', ');
}

function isoOf(text: string | undefined): string | null {
  if (!text) return null;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

function chainOf(peer: DetailedPeerCertificate): CertificateCheck['chain'] {
  const chain: CertificateCheck['chain'] = [];
  const seen = new Set<string>([peer.fingerprint256]);
  let current: DetailedPeerCertificate | undefined = peer.issuerCertificate;
  while (current && !seen.has(current.fingerprint256) && chain.length < 6) {
    seen.add(current.fingerprint256);
    chain.push({ subject: nameOf(current.subject), issuer: nameOf(current.issuer), validTo: isoOf(current.valid_to) });
    if (current.issuerCertificate === current) break;
    current = current.issuerCertificate;
  }
  return chain;
}

function readingOf(socket: TLSSocket, target: CertificateTarget): CertificateCheck {
  const peer = socket.getPeerCertificate(true) as DetailedPeerCertificate;
  const now = Date.now();
  const validTo = isoOf(peer.valid_to);
  const subject = nameOf(peer.subject);
  const issuer = nameOf(peer.issuer);
  const keyType = peer.asn1Curve || peer.nistCurve ? 'EC' : peer.modulus ? 'RSA' : null;
  const cipher = socket.getCipher();
  const chain = chainOf(peer);
  return {
    address: `${target.host}:${target.port}`,
    role: target.role,
    checkedAt: now,
    ok: true,
    error: null,
    subject: subject || null,
    altNames: (peer.subjectaltname ?? '')
      .split(',')
      .map((item) => item.trim().replace(/^(DNS|IP Address):/, ''))
      .filter(Boolean),
    issuer: issuer || null,
    validFrom: isoOf(peer.valid_from),
    validTo,
    daysLeft: daysLeft(validTo, now),
    serial: peer.serialNumber ?? null,
    fingerprint256: peer.fingerprint256 ?? null,
    keyType,
    keyBits: typeof peer.bits === 'number' ? peer.bits : null,
    protocol: socket.getProtocol() ?? null,
    cipher: cipher?.standardName ?? cipher?.name ?? null,
    authorized: target.tls.insecure ? null : socket.authorized,
    authorizationError: target.tls.insecure || socket.authorized ? null : String(socket.authorizationError ?? ''),
    selfSigned: chain.length === 0 && nameOf(peer.subject) === nameOf(peer.issuer),
    chain,
    managedBy: isGoogleManaged(target.host) ? 'google' : null,
  };
}

function failed(target: CertificateTarget, error: unknown): CertificateCheck {
  return {
    address: `${target.host}:${target.port}`,
    role: target.role,
    checkedAt: Date.now(),
    ok: false,
    error: describeError(error),
    subject: null,
    altNames: [],
    issuer: null,
    validFrom: null,
    validTo: null,
    daysLeft: null,
    serial: null,
    fingerprint256: null,
    keyType: null,
    keyBits: null,
    protocol: null,
    cipher: null,
    authorized: null,
    authorizationError: null,
    selfSigned: false,
    chain: [],
    managedBy: null,
  };
}

function handshake(target: CertificateTarget, key: string | undefined, socket?: Socket): Promise<CertificateCheck> {
  return new Promise((resolve, reject) => {
    const tls = tlsConnect({
      ...(socket ? { socket } : { host: target.host, port: target.port }),
      servername: target.tls.serverName || (/^[\d.:]+$/.test(target.host) ? undefined : target.host),
      ca: target.tls.ca || undefined,
      cert: target.tls.cert || undefined,
      key: target.tls.cert ? key || undefined : undefined,
      rejectUnauthorized: false,
    });
    const timer = setTimeout(() => tls.destroy(new Error(`No TLS handshake with ${target.host}:${target.port} within ${TIMEOUT_MS} ms.`)), TIMEOUT_MS);
    tls.once('secureConnect', () => {
      clearTimeout(timer);
      try {
        resolve(readingOf(tls, target));
      } catch (error) {
        reject(error);
      } finally {
        tls.end();
        tls.destroy();
      }
    });
    tls.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/**
 * NATS: read the server's INFO line in plain text and switch to TLS when it offers it. A server
 * that wants TLS first (`handshake_first`) sends nothing, so after a short wait the handshake
 * starts on a new connection. A server without TLS gives no reading.
 */
function natsHandshake(target: CertificateTarget, key: string | undefined): Promise<CertificateCheck | null> {
  return new Promise((resolve, reject) => {
    const socket = netConnect({ host: target.host, port: target.port });
    let buffer = '';
    let settled = false;
    const finish = (action: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => {
      finish(() => {
        socket.destroy();
        handshake(target, key).then(resolve, reject);
      });
    }, 2_000);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const end = buffer.indexOf('\r\n');
      if (end < 0) {
        if (buffer.length > 64 * 1024) finish(() => (socket.destroy(), reject(new Error('The server did not send a NATS INFO line.'))));
        return;
      }
      const line = buffer.slice(0, end);
      finish(() => {
        if (!line.startsWith('INFO ')) {
          socket.destroy();
          reject(new Error('The server did not answer like a NATS server.'));
          return;
        }
        let info: { tls_required?: boolean; tls_available?: boolean } = {};
        try {
          info = JSON.parse(line.slice(5)) as typeof info;
        } catch {
        }
        if (!info.tls_required && !info.tls_available) {
          socket.destroy();
          resolve(null);
          return;
        }
        socket.removeAllListeners('data');
        handshake(target, key, socket).then(resolve, reject);
      });
    });
    socket.once('error', (error) => finish(() => reject(error)));
  });
}

async function checkTarget(target: CertificateTarget, secret: Record<string, unknown>): Promise<CertificateCheck | null> {
  const key = typeof secret[target.keyField] === 'string' ? (secret[target.keyField] as string) : undefined;
  try {
    return target.protocol === 'nats' ? await natsHandshake(target, key) : await handshake(target, key);
  } catch (error) {
    return failed(target, error);
  }
}

/** Check every TLS address of the resource now. */
export async function checkResourceCertificates(resource: ResourceRecord): Promise<CertificateCheck[]> {
  const targets = certificateTargets(resource.kind, resource.config);
  if (!targets.length) return [];
  const secret: Record<string, unknown> = await rawSecretOf(resource.id).catch(() => ({}));
  const checks = await Promise.all(targets.map((target) => checkTarget(target, secret)));
  return checks.filter((check): check is CertificateCheck => check !== null);
}

/** Check now and keep the result; at most one check per resource runs at a time. */
export async function refreshCertificates(resourceId: string): Promise<CertificateCheck[]> {
  const cached = cache.get(resourceId) ?? { at: 0, checks: [], refreshing: null };
  cache.set(resourceId, cached);
  if (cached.refreshing) return cached.refreshing;
  cached.refreshing = (async () => {
    const resource = await getResource(resourceId);
    if (!resource) return [];
    const checks = await checkResourceCertificates(resource);
    cached.at = Date.now();
    cached.checks = checks;
    return checks;
  })().finally(() => {
    cached.refreshing = null;
  });
  return cached.refreshing;
}

/**
 * The latest readings, at once. When they are older than an hour a new check starts in the
 * background and the next collection sees its result; the first call after a start returns
 * nothing while the first check runs.
 */
export async function latestCertificates(resourceId: string): Promise<CertificateCheck[]> {
  const cached = cache.get(resourceId);
  if (!cached || (!cached.refreshing && Date.now() - cached.at >= CHECK_EVERY_MS)) {
    void refreshCertificates(resourceId).catch(() => undefined);
  }
  return cached?.checks ?? [];
}

export function certificatesCheckedAt(resourceId: string): number | null {
  return cache.get(resourceId)?.at || null;
}

export function forgetCertificates(resourceId: string): void {
  cache.delete(resourceId);
}
