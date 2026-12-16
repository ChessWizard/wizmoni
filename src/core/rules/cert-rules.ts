import { expiryHits } from '../certs/alerts';
import type { CertProblemCode, CertificateCheck } from '../certs/types';
import { CONFIRMED_PROBLEMS, DEFAULT_EXPIRY_STEPS, effectiveSteps, stepsFrom } from '../certs/types';
import type { RuleDefinition, RuleHit } from './types';

function subjectOf(address: string): string {
  return `cert:${address}`;
}

function picked(check: CertificateCheck, codes: readonly CertProblemCode[]) {
  return (check.problems ?? []).filter((problem) => codes.includes(problem.code));
}

/**
 * A certificate close to its end: past it, every TLS client refuses the server. An API's
 * health check and an endpoint's address have their own expiry rule, so they are left out here.
 */
export const certExpiry: RuleDefinition<{ infoDays: number; warnDays: number; critDays: number; finalDays: number }> = {
  key: 'cert.expiry',
  appliesTo: 'any',
  category: 'availability',
  defaults: { ...DEFAULT_EXPIRY_STEPS },
  fixes: 3,
  evaluate({ certificates = [], params }) {
    const project = stepsFrom(params);
    const hits: RuleHit[] = [];
    for (const check of certificates) {
      if (!check.ok || check.role === 'health' || check.role === 'endpoint' || check.daysLeft === null) continue;
      const steps = effectiveSteps(project, check.alert);
      if (!steps) continue;
      hits.push(
        ...expiryHits({
          subject: subjectOf(check.address),
          address: check.address,
          certSubject: check.subject,
          issuer: check.issuer,
          validTo: check.validTo,
          daysLeft: check.daysLeft,
          steps,
          evidence: { address: check.address, issuer: check.issuer, managedBy: check.managedBy, fingerprint: check.fingerprint256 },
        }),
      );
    }
    return hits;
  },
};

/** A certificate that does not verify: wrong name, unknown issuer, self-signed or already expired. */
export const certInvalid: RuleDefinition<{ _: boolean }> = {
  key: 'cert.invalid',
  appliesTo: 'any',
  category: 'security',
  defaults: { _: true },
  fixes: 3,
  evaluate({ certificates = [] }) {
    const hits: RuleHit[] = [];
    for (const check of certificates) {
      if (!check.ok || !check.confirmed) continue;
      const problems = picked(check, CONFIRMED_PROBLEMS);
      if (!problems.length) continue;
      hits.push({
        subject: subjectOf(check.address),
        severity: problems.some((problem) => problem.code === 'revoked') ? 'CRIT' : 'WARN',
        params: { address: check.address, reason: problems.map((problem) => `${problem.code}: ${problem.detail}`).join('; ') },
        evidence: { address: check.address, problems, identity: check.identity, altNames: check.altNames, issuer: check.issuer, chain: check.chain.map((link) => link.subject), attempts: check.attempts, trust: check.trust },
      });
    }
    return hits;
  },
};

/** TLS was expected on the address but the handshake failed. */
export const certHandshake: RuleDefinition<{ checks: number }> = {
  key: 'cert.handshake',
  appliesTo: 'any',
  category: 'configuration',
  defaults: { checks: 2 },
  fixes: 2,
  evaluate({ certificates = [], params, error }) {
    if (error) return [];
    const needed = Math.max(1, Math.floor(params.checks || 1));
    return certificates
      .filter((check) => check.status === 'unreachable' && check.streak >= needed)
      .map((check) => ({
        subject: subjectOf(check.address),
        severity: 'INFO' as const,
        params: { address: check.address, error: check.error ?? '—' },
        evidence: { address: check.address, stage: check.failure?.stage ?? null, code: check.failure?.code ?? null, attempts: check.attempts, streak: check.streak },
      }));
  },
};

/** A protocol older than TLS 1.2 was negotiated, or the key is short: both are broken or about to be. */
export const certWeak: RuleDefinition<{ _: boolean }> = {
  key: 'cert.weak',
  appliesTo: 'any',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  evaluate({ certificates = [] }) {
    return certificates
      .filter((check) => check.ok && picked(check, ['weak-key', 'weak-signature', 'old-protocol']).length > 0)
      .map((check) => ({
        subject: subjectOf(check.address),
        severity: 'WARN' as const,
        params: {
          address: check.address,
          protocol: check.protocol ?? '—',
          key: check.keyType && check.keyBits ? `${check.keyType} ${check.keyBits}` : check.keyType ?? '—',
          signature: check.signatureAlgorithm ?? '—',
        },
        evidence: { address: check.address, problems: picked(check, ['weak-key', 'weak-signature', 'old-protocol']), protocol: check.protocol, keyType: check.keyType, keyBits: check.keyBits, signatureAlgorithm: check.signatureAlgorithm },
      }));
  },
};

export const CERT_RULES = [certExpiry, certInvalid, certHandshake, certWeak];
