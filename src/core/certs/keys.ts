import { base64Bytes } from './der';

export type TokenFormat = 'jwt' | 'nats-creds' | 'opaque' | 'unreadable';

export interface TokenFacts {
  format: TokenFormat;
  expiresAt: number | null;
  notBefore: number | null;
  issuedAt: number | null;
  subject: string | null;
  issuer: string | null;
  audience: string | null;
  permissions: string[];
  note: string | null;
}

const EMPTY: Omit<TokenFacts, 'format'> = { expiresAt: null, notBefore: null, issuedAt: null, subject: null, issuer: null, audience: null, permissions: [], note: null };

function decodeJson(segment: string): unknown {
  const base = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base + '='.repeat((4 - (base.length % 4)) % 4);
  return JSON.parse(new TextDecoder().decode(base64Bytes(padded)));
}

export function epochMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  if (value < 1e11) return Math.round(value * 1000);
  if (value < 1e14) return Math.round(value);
  return null;
}

function text(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) return value.join(', ') || null;
  return null;
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];
}

function permissionsOf(claims: Record<string, unknown>): string[] {
  const out: string[] = [];
  const nats = claims.nats && typeof claims.nats === 'object' ? (claims.nats as Record<string, unknown>) : null;
  if (nats) {
    for (const side of ['pub', 'sub'] as const) {
      const rules = nats[side] && typeof nats[side] === 'object' ? (nats[side] as Record<string, unknown>) : null;
      const allow = list(rules?.allow);
      const deny = list(rules?.deny);
      if (allow.length) out.push(`${side} allow: ${allow.join(' ')}`);
      if (deny.length) out.push(`${side} deny: ${deny.join(' ')}`);
    }
    if (nats.bearer_token === true) out.push('bearer token');
    if (typeof nats.issuer_account === 'string' && nats.issuer_account) out.push(`account: ${nats.issuer_account}`);
    if (typeof nats.type === 'string' && nats.type !== 'user') out.push(`type: ${nats.type}`);
  }
  const kube = claims['kubernetes.io'] && typeof claims['kubernetes.io'] === 'object' ? (claims['kubernetes.io'] as Record<string, unknown>) : null;
  if (kube) {
    const account = kube.serviceaccount && typeof kube.serviceaccount === 'object' ? (kube.serviceaccount as Record<string, unknown>).name : null;
    if (typeof kube.namespace === 'string') out.push(`service account: ${kube.namespace}/${typeof account === 'string' ? account : '?'}`);
  } else if (typeof claims['kubernetes.io/serviceaccount/namespace'] === 'string') {
    out.push(`service account: ${claims['kubernetes.io/serviceaccount/namespace']}/${String(claims['kubernetes.io/serviceaccount/service-account.name'] ?? '?')}`);
  }
  const scope = typeof claims.scope === 'string' ? claims.scope.split(/\s+/).filter(Boolean) : list(claims.scp);
  if (scope.length) out.push(`scope: ${scope.join(' ')}`);
  return out;
}

function jwtFacts(token: string, format: 'jwt' | 'nats-creds'): TokenFacts {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) return { format: 'opaque', ...EMPTY };
  let header: unknown;
  let claims: unknown;
  try {
    header = decodeJson(parts[0]);
    claims = decodeJson(parts[1]);
  } catch {
    return { format: 'unreadable', ...EMPTY, note: 'The token has three parts but they do not decode as JSON.' };
  }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) return { format: 'unreadable', ...EMPTY, note: 'The token does not carry a JSON header and claims.' };
  const payload = claims as Record<string, unknown>;
  return {
    format,
    expiresAt: epochMs(payload.exp),
    notBefore: epochMs(payload.nbf),
    issuedAt: epochMs(payload.iat),
    subject: text(payload.sub) ?? text(payload.name),
    issuer: text(payload.iss),
    audience: text(payload.aud),
    permissions: permissionsOf(payload),
    note: null,
  };
}

export function natsCredsJwt(creds: string): string | null {
  const match = /-----BEGIN NATS USER JWT-----\s*([A-Za-z0-9_\-.=]+)\s*-+END NATS USER JWT-+/.exec(creds);
  return match ? match[1] : null;
}

export function tokenFacts(raw: string, field: string): TokenFacts {
  const value = raw.trim();
  if (!value) return { format: 'opaque', ...EMPTY };
  if (field === 'creds' || value.includes('BEGIN NATS USER JWT')) {
    const jwt = natsCredsJwt(value);
    return jwt ? jwtFacts(jwt, 'nats-creds') : { format: 'unreadable', ...EMPTY, note: 'No NATS user JWT block was found in the credentials file.' };
  }
  const bare = value.replace(/^bearer\s+/i, '');
  if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(bare)) return jwtFacts(bare, 'jwt');
  return { format: 'opaque', ...EMPTY };
}

export interface SshKeyFacts {
  format: 'openssh' | 'pem' | 'unreadable';
  keyType: string | null;
  bits: number | null;
  encrypted: boolean;
  publicBlob: Uint8Array | null;
  note: string | null;
}

function reader(bytes: Uint8Array) {
  let offset = 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    uint32(): number {
      if (offset + 4 > bytes.length) throw new Error('short');
      const value = view.getUint32(offset);
      offset += 4;
      return value;
    },
    bytes(): Uint8Array {
      const length = this.uint32();
      if (offset + length > bytes.length) throw new Error('short');
      const out = bytes.subarray(offset, offset + length);
      offset += length;
      return out;
    },
    string(): string {
      return new TextDecoder().decode(this.bytes());
    },
    raw(length: number): Uint8Array {
      if (offset + length > bytes.length) throw new Error('short');
      const out = bytes.subarray(offset, offset + length);
      offset += length;
      return out;
    },
  };
}

function bitLength(mpint: Uint8Array): number {
  let index = 0;
  while (index < mpint.length && mpint[index] === 0) index++;
  if (index === mpint.length) return 0;
  return (mpint.length - index - 1) * 8 + (32 - Math.clz32(mpint[index]));
}

const CURVE_BITS: Record<string, number> = { nistp256: 256, nistp384: 384, nistp521: 521 };

export function sshPublicBlobFacts(blob: Uint8Array): { keyType: string; bits: number | null } {
  const read = reader(blob);
  const keyType = read.string();
  if (keyType === 'ssh-rsa') {
    read.bytes();
    return { keyType, bits: bitLength(read.bytes()) };
  }
  if (keyType === 'ssh-dss') return { keyType, bits: bitLength(read.bytes()) };
  if (keyType === 'ssh-ed25519') return { keyType, bits: 256 };
  if (keyType === 'ssh-ed448') return { keyType, bits: 456 };
  if (keyType.startsWith('ecdsa-sha2-')) return { keyType, bits: CURVE_BITS[read.string()] ?? null };
  return { keyType, bits: null };
}

const OPENSSH_MAGIC = 'openssh-key-v1\0';

export function sshKeyFacts(privateKey: string): SshKeyFacts {
  const value = privateKey.trim();
  const openssh = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/.exec(value);
  if (!openssh) {
    if (/-----BEGIN (RSA |EC |DSA |ENCRYPTED )?PRIVATE KEY-----/.test(value)) return { format: 'pem', keyType: null, bits: null, encrypted: /ENCRYPTED|Proc-Type: 4,ENCRYPTED/.test(value), publicBlob: null, note: null };
    return { format: 'unreadable', keyType: null, bits: null, encrypted: false, publicBlob: null, note: 'This is not an OpenSSH or PEM private key.' };
  }
  try {
    const bytes = base64Bytes(openssh[1]);
    const read = reader(bytes);
    const magic = new TextDecoder().decode(read.raw(OPENSSH_MAGIC.length));
    if (magic !== OPENSSH_MAGIC) throw new Error('magic');
    const cipher = read.string();
    read.string();
    read.bytes();
    const count = read.uint32();
    if (count < 1) throw new Error('no key');
    const blob = read.bytes();
    const facts = sshPublicBlobFacts(blob);
    return { format: 'openssh', keyType: facts.keyType, bits: facts.bits, encrypted: cipher !== 'none', publicBlob: blob, note: null };
  } catch {
    return { format: 'unreadable', keyType: null, bits: null, encrypted: false, publicBlob: null, note: 'The OpenSSH key could not be read.' };
  }
}

export function weakSshKey(keyType: string | null, bits: number | null): boolean {
  if (keyType === 'ssh-dss') return true;
  if (keyType === 'ssh-rsa' || keyType === 'rsa') return bits !== null && bits < 2048;
  return false;
}
