import type { CertProblem, CertProblemCode, CertificateCheck, CheckFailureStage } from './types';
import { oldProtocol, weakKey, weakSignature } from './types';

const WEAK_KEY_CODES = new Set(['EE_KEY_TOO_SMALL', 'CA_KEY_TOO_SMALL']);
const WEAK_SIGNATURE_CODES = new Set(['CA_MD_TOO_WEAK']);
const DATE_CODES = new Set(['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'ERROR_IN_CERT_NOT_BEFORE_FIELD', 'ERROR_IN_CERT_NOT_AFTER_FIELD']);
const CLOCK_SKEW_MS = 5 * 60_000;

export const VERIFY_PROBLEMS: readonly CertProblemCode[] = ['expired', 'not-yet-valid', 'wrong-host', 'untrusted', 'revoked'];

export interface ReadingFacts {
  validFrom: string | null;
  validTo: string | null;
  verify: boolean;
  authorizationError: string | null;
  identityError: string | null;
  keyType: string | null;
  keyBits: number | null;
  signatureAlgorithm: string | null;
  chainSignatures: { subject: string; algorithm: string | null; selfSigned: boolean }[];
  protocol: string | null;
  ocsp: { status: 'good' | 'revoked' | 'unknown'; revokedAt: string | null } | null;
}

export function problemsOf(facts: ReadingFacts, now: number): CertProblem[] {
  const problems: CertProblem[] = [];
  const add = (code: CertProblemCode, detail: string) => {
    if (!problems.some((problem) => problem.code === code)) problems.push({ code, detail });
  };
  const notAfter = facts.validTo ? Date.parse(facts.validTo) : Number.NaN;
  const notBefore = facts.validFrom ? Date.parse(facts.validFrom) : Number.NaN;
  if (Number.isFinite(notAfter) && notAfter < now) add('expired', `notAfter ${facts.validTo}`);
  if (Number.isFinite(notBefore) && notBefore > now + CLOCK_SKEW_MS) add('not-yet-valid', `notBefore ${facts.validFrom}`);
  if (facts.ocsp?.status === 'revoked') add('revoked', `OCSP: revoked${facts.ocsp.revokedAt ? ` ${facts.ocsp.revokedAt}` : ''}`);
  const code = facts.authorizationError;
  if (code === 'CERT_REVOKED') add('revoked', code);
  if (facts.verify && code && code !== 'CERT_REVOKED') {
    if (WEAK_KEY_CODES.has(code)) add('weak-key', code);
    else if (WEAK_SIGNATURE_CODES.has(code)) add('weak-signature', code);
    else if (DATE_CODES.has(code)) {
      const leafDates = problems.some((problem) => problem.code === 'expired' || problem.code === 'not-yet-valid');
      if (!leafDates) add('untrusted', `${code} (a certificate in the chain)`);
    } else add('untrusted', code);
  }
  if (facts.verify && facts.identityError) add('wrong-host', facts.identityError);
  if (weakKey({ keyType: facts.keyType, keyBits: facts.keyBits })) add('weak-key', `${facts.keyType ?? '?'} ${facts.keyBits ?? ''}`.trim());
  const weakSigned = [{ subject: 'leaf', algorithm: facts.signatureAlgorithm, selfSigned: false }, ...facts.chainSignatures].find((link) => !link.selfSigned && weakSignature(link.algorithm));
  if (weakSigned) add('weak-signature', `${weakSigned.algorithm} (${weakSigned.subject})`);
  if (oldProtocol(facts.protocol)) add('old-protocol', facts.protocol ?? '');
  return problems;
}

export function statusOf(problems: readonly CertProblem[]): 'valid' | 'problem' {
  return problems.some((problem) => VERIFY_PROBLEMS.includes(problem.code)) ? 'problem' : 'valid';
}

const CONNECT_CODES = new Set(['ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME', 'EADDRNOTAVAIL', 'ECONNABORTED']);

export function failureStage(code: string | null, stage: 'connect' | 'preamble' | 'tls', timedOut: boolean): CheckFailureStage {
  if (timedOut) return 'timeout';
  if (code && CONNECT_CODES.has(code)) return 'connect';
  if (stage === 'connect') return code === 'ETIMEDOUT' ? 'timeout' : 'connect';
  if (stage === 'preamble') return 'protocol';
  return 'tls';
}

export function mergeAttempts(first: CertificateCheck, second: CertificateCheck, signature: (check: CertificateCheck) => string): CertificateCheck {
  if (second.status === 'valid') {
    return { ...second, attempts: first.attempts + second.attempts, confirmed: false, recovered: first.status === 'unreachable' ? first.error : first.problems.map((problem) => problem.code).join(', ') || null };
  }
  return { ...second, attempts: first.attempts + second.attempts, confirmed: signature(first) === signature(second), recovered: null };
}
