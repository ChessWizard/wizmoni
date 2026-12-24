import { createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, randomInt, sign, verify } from 'node:crypto';
import type { LicencePayload } from '@/core/onprem/licence';
import type { KeyPurpose } from '@/core/onprem/model';
import { CODE_ALPHABET, CODE_LENGTH, looksPrivate } from '@/core/onprem/model';
import { serverSecret } from '@/services/auth/secret';
import { OnpremError } from './errors';

export interface TrustedKey {
  kid: string;
  publicKey: string;
}

export function digestOf(value: string): string {
  return createHmac('sha256', serverSecret()).update(`onprem:${value}`).digest('base64url');
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function newToken(prefix: string): string {
  return `${prefix}${randomBytes(30).toString('base64url')}`;
}

function letters(count: number): string {
  let out = '';
  for (let index = 0; index < count; index += 1) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return out;
}

export function newCode(): string {
  return letters(CODE_LENGTH);
}

export function newSerial(): string {
  return `LIC-${letters(4)}-${letters(4)}-${letters(4)}`;
}

function derOf(publicKey: string): Buffer {
  return createPublicKey(publicKey).export({ type: 'spki', format: 'der' });
}

export function spkiOf(publicKey: string): string {
  return derOf(publicKey).toString('base64');
}

export function fingerprintOf(publicKey: string): string {
  return sha256Hex(derOf(publicKey));
}

const KID_PREFIX: Record<KeyPurpose, string> = { licence: 'lk', release: 'rk' };

export function kidOf(publicKey: string, purpose: KeyPurpose): string {
  return `${KID_PREFIX[purpose]}-${fingerprintOf(publicKey).slice(0, 12)}`;
}

export function newKeyPair(): { publicKey: string; privateKey: string } {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
}

export function readPublicKey(text: string): string {
  if (looksPrivate(text)) throw new OnpremError('products.error.privateKey');
  let key;
  try {
    key = createPublicKey(text.trim());
  } catch {
    throw new OnpremError('products.error.publicKey');
  }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new OnpremError('products.error.keyType');
  return key.export({ type: 'spki', format: 'pem' }).toString();
}

export function jwksOf(keys: readonly TrustedKey[]): { keys: Record<string, unknown>[] } {
  return { keys: keys.map((key) => ({ ...createPublicKey(key.publicKey).export({ format: 'jwk' }), kid: key.kid, alg: 'ES256', use: 'sig' })) };
}

export function signLicence(payload: LicencePayload, kid: string, privateKey: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${part({ alg: 'ES256', typ: 'JWT', kid })}.${part(payload)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

export function readLicence(token: string, keys: readonly TrustedKey[]): LicencePayload | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || token.length > 20_000) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; kid?: string };
    const key = keys.find((item) => item.kid === header.kid);
    if (header.alg !== 'ES256' || !key) return null;
    const valid = verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: key.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(parts[2], 'base64url'));
    return valid ? (JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as LicencePayload) : null;
  } catch {
    return null;
  }
}

export function signerOf(manifest: string, signature: string, keys: readonly TrustedKey[]): string | null {
  const bytes = Buffer.from(signature.trim(), 'base64');
  if (!bytes.length || bytes.length > 200) return null;
  for (const key of keys) {
    try {
      if (verify('sha256', Buffer.from(manifest, 'utf8'), key.publicKey, bytes)) return key.kid;
    } catch {
      continue;
    }
  }
  return null;
}
