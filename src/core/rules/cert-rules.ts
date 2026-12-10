import { oldProtocol, weakKey } from '../certs/types';
import type { RuleDefinition, RuleHit } from './types';

function subjectOf(address: string): string {
  return `cert:${address}`;
}

/**
 * A certificate close to its end: past it, every TLS client refuses the server. An API's
 * health check and an endpoint's address have their own expiry rule, so they are left out here.
 */
export const certExpiry: RuleDefinition<{ warnDays: number; critDays: number }> = {
  key: 'cert.expiry',
  appliesTo: 'any',
  category: 'availability',
  defaults: { warnDays: 21, critDays: 7 },
  fixes: 3,
  evaluate({ certificates = [], params }) {
    const hits: RuleHit[] = [];
    for (const check of certificates) {
      if (!check.ok || check.role === 'health' || check.role === 'endpoint' || check.daysLeft === null || check.daysLeft > params.warnDays) continue;
      const days = Math.floor(check.daysLeft);
      hits.push({
        subject: subjectOf(check.address),
        severity: check.daysLeft <= params.critDays ? 'CRIT' : 'WARN',
        params: { address: check.address, days, validTo: check.validTo ?? '—', issuer: check.issuer ?? '—', subject: check.subject ?? '—' },
        evidence: { address: check.address, validTo: check.validTo, daysLeft: check.daysLeft, issuer: check.issuer, managedBy: check.managedBy },
      });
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
    return certificates
      .filter((check) => check.ok && check.authorized === false)
      .map((check) => ({
        subject: subjectOf(check.address),
        severity: (check.daysLeft !== null && check.daysLeft < 0 ? 'CRIT' : 'WARN') as RuleHit['severity'],
        params: { address: check.address, reason: check.authorizationError ?? '—' },
        evidence: { address: check.address, reason: check.authorizationError, selfSigned: check.selfSigned, subject: check.subject, altNames: check.altNames },
      }));
  },
};

/** TLS was expected on the address but the handshake failed. */
export const certHandshake: RuleDefinition<{ _: boolean }> = {
  key: 'cert.handshake',
  appliesTo: 'any',
  category: 'availability',
  defaults: { _: true },
  fixes: 2,
  evaluate({ certificates = [] }) {
    return certificates
      .filter((check) => !check.ok)
      .map((check) => ({ subject: subjectOf(check.address), severity: 'WARN' as const, params: { address: check.address, error: check.error ?? '—' }, evidence: { address: check.address, error: check.error } }));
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
      .filter((check) => check.ok && (oldProtocol(check.protocol) || weakKey(check)))
      .map((check) => ({
        subject: subjectOf(check.address),
        severity: 'WARN' as const,
        params: { address: check.address, protocol: check.protocol ?? '—', key: check.keyType && check.keyBits ? `${check.keyType} ${check.keyBits}` : '—' },
        evidence: { address: check.address, protocol: check.protocol, keyType: check.keyType, keyBits: check.keyBits },
      }));
  },
};

export const CERT_RULES = [certExpiry, certInvalid, certHandshake, certWeak];
