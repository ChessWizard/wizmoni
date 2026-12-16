export type CertificateRole = 'client' | 'monitor' | 'http' | 'health' | 'service' | 'endpoint';

export const CERT_PROBLEMS = ['expired', 'not-yet-valid', 'wrong-host', 'untrusted', 'revoked', 'weak-key', 'weak-signature', 'old-protocol'] as const;
export type CertProblemCode = (typeof CERT_PROBLEMS)[number];

export interface CertProblem {
  code: CertProblemCode;
  detail: string;
}

export const CHECK_FAILURES = ['connect', 'timeout', 'protocol', 'no-tls', 'tls', 'config'] as const;
export type CheckFailureStage = (typeof CHECK_FAILURES)[number];

export const CHECK_STATUSES = ['valid', 'problem', 'unreachable'] as const;
export type CheckStatus = (typeof CHECK_STATUSES)[number];

export interface ExpirySteps {
  infoDays: number;
  warnDays: number;
  critDays: number;
  finalDays: number;
}

export type ExpiryAlert = { mode: 'default' } | { mode: 'off' } | ({ mode: 'custom' } & ExpirySteps);

export const DEFAULT_EXPIRY_STEPS: ExpirySteps = { infoDays: 30, warnDays: 14, critDays: 7, finalDays: 1 };

export interface CertificateFacts {
  subject: string;
  subjectDn: string;
  dnsNames: string[];
  ipAddresses: string[];
  issuer: string;
  issuerDn: string;
  serial: string;
  fingerprint256: string;
  validFrom: string;
  validTo: string;
  keyType: string | null;
  keyBits: number | null;
  signatureAlgorithm: string | null;
  isCa: boolean;
  selfSigned: boolean;
}

export interface ChainLink {
  subject: string;
  issuer: string;
  validTo: string | null;
  fingerprint256?: string | null;
  selfSigned?: boolean;
}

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
  role: CertificateRole;
  checkedAt: number;
  ok: boolean;
  status: CheckStatus;
  error: string | null;
  failure: { stage: CheckFailureStage; code: string | null } | null;
  problems: CertProblem[];
  identity: string | null;
  sni: string | null;
  verify: boolean;
  trust: 'system' | 'configured';
  attempts: number;
  confirmed: boolean;
  streak: number;
  recovered: string | null;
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
  signatureAlgorithm: string | null;
  protocol: string | null;
  cipher: string | null;
  /** Whether the chain and the name verified; null when verification was turned off for the resource. */
  authorized: boolean | null;
  authorizationError: string | null;
  selfSigned: boolean;
  chain: ChainLink[];
  ocsp: 'good' | 'revoked' | 'unknown' | null;
  /** Who renews it on its own, when that can be told: Google for `*.run.app` and managed certificates. */
  managedBy: 'google' | null;
  alert?: ExpiryAlert | null;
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
  const type = (check.keyType ?? '').toLowerCase();
  if (type === 'dsa') return true;
  if (check.keyBits === null) return false;
  if (type === 'rsa' || type === 'rsa-pss') return check.keyBits < 2048;
  if (type === 'ec') return check.keyBits < 256;
  return false;
}

const WEAK_SIGNATURES = /(^|[^a-z])(md2|md4|md5|sha1)([^0-9]|$)|^dsa/i;

export function weakSignature(algorithm: string | null): boolean {
  return algorithm !== null && WEAK_SIGNATURES.test(algorithm);
}

export function isGoogleManaged(host: string): boolean {
  return /\.run\.app$/i.test(host) || /\.cloudfunctions\.net$/i.test(host) || /\.appspot\.com$/i.test(host);
}

export const CONFIRMED_PROBLEMS: readonly CertProblemCode[] = ['not-yet-valid', 'wrong-host', 'untrusted', 'revoked'];

export function needsConfirmation(problems: readonly CertProblem[]): boolean {
  return problems.some((problem) => CONFIRMED_PROBLEMS.includes(problem.code));
}

export function outcomeSignature(check: Pick<CertificateCheck, 'status' | 'problems' | 'failure'>): string {
  if (check.status === 'unreachable') return `unreachable:${check.failure?.stage ?? 'tls'}`;
  const codes = check.problems.map((problem) => problem.code).filter((code) => CONFIRMED_PROBLEMS.includes(code));
  return codes.length ? `problem:${[...new Set(codes)].sort().join(',')}` : 'valid';
}

function bounded(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 3650 ? Math.floor(value) : fallback;
}

export function stepsFrom(value: Partial<Record<keyof ExpirySteps, unknown>> | null | undefined, fallback: ExpirySteps = DEFAULT_EXPIRY_STEPS): ExpirySteps {
  return {
    infoDays: bounded(value?.infoDays, fallback.infoDays),
    warnDays: bounded(value?.warnDays, fallback.warnDays),
    critDays: bounded(value?.critDays, fallback.critDays),
    finalDays: bounded(value?.finalDays, fallback.finalDays),
  };
}

export function readAlert(value: unknown): ExpiryAlert | null {
  if (!value || typeof value !== 'object') return null;
  const mode = (value as { mode?: unknown }).mode;
  if (mode === 'off') return { mode: 'off' };
  if (mode === 'default') return { mode: 'default' };
  if (mode === 'custom') return { mode: 'custom', ...stepsFrom(value as Partial<ExpirySteps>) };
  return null;
}

export function effectiveSteps(projectSteps: ExpirySteps, alert: ExpiryAlert | null | undefined): ExpirySteps | null {
  if (alert?.mode === 'off') return null;
  if (alert?.mode === 'custom') return stepsFrom(alert, projectSteps);
  return projectSteps;
}

export type ExpiryLevel = 'CRIT' | 'WARN' | 'INFO';

export function expiryLevel(days: number, steps: ExpirySteps): ExpiryLevel | null {
  if (days < 0 || days <= steps.critDays) return 'CRIT';
  if (days <= steps.warnDays) return 'WARN';
  if (days <= steps.infoDays) return 'INFO';
  return null;
}

export function inFinalStep(days: number, steps: ExpirySteps): boolean {
  return steps.finalDays > 0 && days <= steps.finalDays;
}

export function validateSteps(steps: ExpirySteps): string | null {
  for (const value of [steps.infoDays, steps.warnDays, steps.critDays, steps.finalDays]) {
    if (!Number.isInteger(value) || value < 0 || value > 3650) return 'certs.error.steps';
  }
  if (steps.critDays > steps.warnDays || (steps.infoDays > 0 && steps.warnDays > steps.infoDays)) return 'certs.error.stepOrder';
  if (steps.finalDays > steps.critDays) return 'certs.error.finalStep';
  return null;
}

export function parseAlert(input: unknown): ExpiryAlert | { error: string } | null {
  if (input === null) return null;
  const alert = readAlert(input);
  if (!alert) return { error: 'certs.error.input' };
  if (alert.mode !== 'custom') return alert;
  const raw = input as Record<string, unknown>;
  const exact = (['infoDays', 'warnDays', 'critDays', 'finalDays'] as const).every((field) => typeof raw[field] === 'number' && raw[field] === alert[field]);
  if (!exact) return { error: 'certs.error.steps' };
  const error = validateSteps(alert);
  return error ? { error } : alert;
}
