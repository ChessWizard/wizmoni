import type { KeyObject } from 'node:crypto';
import { X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';
import tls from 'node:tls';
import { signatureAlgorithmOf } from '@/core/certs/der';
import type { CertificateFacts } from '@/core/certs/types';

const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const KEY_BLOCK = /-----BEGIN (?:RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----/;

export const MAX_PEM_BYTES = 256 * 1024;
export const MAX_BLOCKS = 64;

export function certificateBlocks(text: string): string[] {
  return text.match(CERT_BLOCK) ?? [];
}

export function keyBlock(text: string): string | null {
  return KEY_BLOCK.exec(text)?.[0] ?? null;
}

export function parseCertificates(text: string): X509Certificate[] {
  const out: X509Certificate[] = [];
  for (const block of certificateBlocks(text).slice(0, MAX_BLOCKS)) {
    try {
      out.push(new X509Certificate(block));
    } catch {
      continue;
    }
  }
  return out;
}

function lines(dn: string): string[] {
  return dn.split('\n').map((part) => part.trim()).filter(Boolean);
}

export function commonName(dn: string): string {
  const parts = lines(dn);
  const common = parts.find((part) => part.startsWith('CN='));
  return common ? common.slice(3) : parts.join(', ');
}

export function altNamesOf(value: string | undefined): { dns: string[]; ips: string[] } {
  const dns: string[] = [];
  const ips: string[] = [];
  for (const match of (value ?? '').matchAll(/(DNS|IP Address):("(?:[^"\\]|\\.)*"|[^,]*)/g)) {
    const item = match[2].trim().replace(/^"|"$/g, '');
    if (!item) continue;
    if (match[1] === 'DNS') dns.push(item);
    else ips.push(item);
  }
  return { dns, ips };
}

const CURVE_BITS: Record<string, number> = { prime256v1: 256, 'P-256': 256, secp256k1: 256, secp384r1: 384, 'P-384': 384, secp521r1: 521, 'P-521': 521, secp224r1: 224, prime192v1: 192 };

export function keyFacts(key: KeyObject): { keyType: string | null; keyBits: number | null } {
  const type = key.asymmetricKeyType ?? null;
  const details = (key.asymmetricKeyDetails ?? {}) as { modulusLength?: number; namedCurve?: string; divisorLength?: number };
  if (type === 'rsa' || type === 'rsa-pss') return { keyType: 'RSA', keyBits: details.modulusLength ?? null };
  if (type === 'dsa') return { keyType: 'DSA', keyBits: details.modulusLength ?? null };
  if (type === 'ec') return { keyType: 'EC', keyBits: details.namedCurve ? CURVE_BITS[details.namedCurve] ?? null : null };
  if (type === 'ed25519') return { keyType: 'Ed25519', keyBits: 256 };
  if (type === 'ed448') return { keyType: 'Ed448', keyBits: 456 };
  return { keyType: type, keyBits: null };
}

function iso(text: string): string {
  const at = Date.parse(text);
  return Number.isNaN(at) ? text : new Date(at).toISOString();
}

export function factsOf(certificate: X509Certificate): CertificateFacts {
  const names = altNamesOf(certificate.subjectAltName);
  const key = keyFacts(certificate.publicKey);
  const selfSigned = certificate.subject === certificate.issuer && certificate.checkIssued(certificate) && safeVerify(certificate, certificate.publicKey);
  return {
    subject: commonName(certificate.subject),
    subjectDn: lines(certificate.subject).join(', '),
    dnsNames: names.dns,
    ipAddresses: names.ips,
    issuer: commonName(certificate.issuer),
    issuerDn: lines(certificate.issuer).join(', '),
    serial: certificate.serialNumber.toUpperCase(),
    fingerprint256: certificate.fingerprint256,
    validFrom: iso(certificate.validFrom),
    validTo: iso(certificate.validTo),
    keyType: key.keyType,
    keyBits: key.keyBits,
    signatureAlgorithm: signatureAlgorithmOf(new Uint8Array(certificate.raw)),
    isCa: certificate.ca,
    selfSigned,
  };
}

function safeVerify(certificate: X509Certificate, key: KeyObject): boolean {
  try {
    return certificate.verify(key);
  } catch {
    return false;
  }
}

export function issuedBy(child: X509Certificate, parent: X509Certificate): boolean {
  return child.checkIssued(parent) && safeVerify(child, parent.publicKey);
}

export interface ChainCheck {
  ordered: boolean;
  issues: string[];
}

export function chainCheck(certificates: X509Certificate[]): ChainCheck {
  const issues: string[] = [];
  let ordered = true;
  for (let index = 0; index + 1 < certificates.length; index++) {
    if (!issuedBy(certificates[index], certificates[index + 1])) {
      ordered = false;
      issues.push(`${commonName(certificates[index].subject)} is not issued by ${commonName(certificates[index + 1].subject)}`);
    }
  }
  return { ordered, issues };
}

export function readPrivateKey(pem: string, passphrase?: string): { key: KeyObject } | { error: string } {
  try {
    return { key: createPrivateKey(passphrase ? { key: pem, passphrase } : pem) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown } | null)?.code;
    const encrypted = /ENCRYPTED/.test(pem) || /passphrase|bad decrypt|interrupted or cancelled/i.test(message) || code === 'ERR_MISSING_PASSPHRASE';
    if (encrypted) return { error: passphrase ? 'certs.error.passphrase' : 'certs.error.keyEncrypted' };
    return { error: 'certs.error.keyFormat' };
  }
}

export function keyMatches(certificate: X509Certificate, key: KeyObject): boolean {
  try {
    if (certificate.checkPrivateKey(key)) return true;
  } catch {
    return false;
  }
  try {
    const mine = createPublicKey(key).export({ type: 'spki', format: 'der' });
    return Buffer.compare(mine, certificate.publicKey.export({ type: 'spki', format: 'der' })) === 0;
  } catch {
    return false;
  }
}

export function exportKey(key: KeyObject): string {
  return key.export({ type: 'pkcs8', format: 'pem' }).toString();
}

export function pemOf(raw: Buffer | Uint8Array): string {
  const body = Buffer.from(raw).toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
}

export function defaultRoots(): string[] {
  const reader = (tls as unknown as { getCACertificates?: (type?: string) => string[] }).getCACertificates;
  if (typeof reader === 'function') {
    try {
      return reader('default');
    } catch {
      return [...tls.rootCertificates];
    }
  }
  return [...tls.rootCertificates];
}
