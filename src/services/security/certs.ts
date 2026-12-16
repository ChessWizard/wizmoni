import type { CertificateFacts } from '@/core/certs/types';
import { bundleExpiry, usedAnchors } from '@/services/certs/store';
import { factsOf, parseCertificates } from '@/services/certs/x509';

export interface CertFacts {
  subject: string;
  issuer: string;
  validFrom: number;
  validTo: number;
  fingerprint: string;
  count: number;
  fingerprints: string[];
  basis: 'leaf' | 'anchor' | 'bundle';
}

export function isPem(value: unknown): value is string {
  return typeof value === 'string' && value.includes('-----BEGIN CERTIFICATE-----');
}

export function pemFacts(pem: string, role: 'cert' | 'ca' = 'cert', presented: CertificateFacts[][] = []): CertFacts | null {
  const certificates = parseCertificates(pem);
  if (!certificates.length) return null;
  const all = certificates.map((certificate) => factsOf(certificate));
  const leafAt = role === 'cert' ? Math.max(0, all.findIndex((item) => !item.isCa)) : 0;
  const ordered = [all[leafAt], ...all.filter((_, index) => index !== leafAt)];
  const used = role === 'ca' ? usedAnchors(ordered, presented) : new Set<string>();
  const validTo = bundleExpiry(role === 'ca' ? 'ca' : 'client', { leaf: ordered[0], chain: ordered.slice(1) }, used);
  if (!validTo) return null;
  const basis = role === 'cert' ? 'leaf' : used.size ? 'anchor' : 'bundle';
  const decisive = ordered.find((item) => item.validTo === validTo) ?? ordered[0];
  return {
    subject: decisive.subjectDn,
    issuer: decisive.issuerDn,
    validFrom: Date.parse(decisive.validFrom),
    validTo: Date.parse(validTo),
    fingerprint: decisive.fingerprint256,
    count: certificates.length,
    fingerprints: ordered.map((item) => item.fingerprint256),
    basis,
  };
}
