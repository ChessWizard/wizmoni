/**
 * The certificate a server presents, read with a TLS handshake from where wizmoni runs. It is
 * checked about once an hour per address; the reading says who the certificate is for, who
 * issued it, until when it is valid and whether it verifies against the trust wizmoni was
 * given (the system's CAs or the resource's own CA).
 */
export interface CertificateCheck {
  /** `host:port` that was dialled. */
  address: string;
  /** What the address is to the resource: `client`, `monitor`, `http`, `health`, `service`. */
  role: 'client' | 'monitor' | 'http' | 'health' | 'service' | 'endpoint';
  checkedAt: number;
  ok: boolean;
  error: string | null;
  subject: string | null;
  altNames: string[];
  issuer: string | null;
  validFrom: string | null;
  validTo: string | null;
  daysLeft: number | null;
  serial: string | null;
  fingerprint256: string | null;
  keyType: string | null;
  keyBits: number | null;
  protocol: string | null;
  cipher: string | null;
  /** Whether the chain and the name verified; null when verification was turned off for the resource. */
  authorized: boolean | null;
  authorizationError: string | null;
  selfSigned: boolean;
  chain: { subject: string; issuer: string; validTo: string | null }[];
  /** Who renews it on its own, when that can be told: Google for `*.run.app` and managed certificates. */
  managedBy: 'google' | null;
}

export const DAY_MS = 86_400_000;

export function daysLeft(validTo: string | null, now: number): number | null {
  if (!validTo) return null;
  const at = Date.parse(validTo);
  return Number.isNaN(at) ? null : (at - now) / DAY_MS;
}

/** Whether a protocol name is older than TLS 1.2. */
export function oldProtocol(protocol: string | null): boolean {
  return protocol === 'TLSv1' || protocol === 'TLSv1.1' || protocol === 'SSLv3';
}

export function weakKey(check: Pick<CertificateCheck, 'keyType' | 'keyBits'>): boolean {
  if (check.keyBits === null) return false;
  if (check.keyType === 'RSA' || check.keyType === 'rsa') return check.keyBits < 2048;
  if (check.keyType === 'EC' || check.keyType === 'ec') return check.keyBits < 256;
  return false;
}

export function isGoogleManaged(host: string): boolean {
  return /\.run\.app$/i.test(host) || /\.cloudfunctions\.net$/i.test(host) || /\.appspot\.com$/i.test(host);
}
