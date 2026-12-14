import { X509Certificate } from 'node:crypto';

export interface CertFacts {
  subject: string;
  issuer: string;
  validFrom: number;
  validTo: number;
  fingerprint: string;
  count: number;
}

const BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

export function isPem(value: unknown): value is string {
  return typeof value === 'string' && value.includes('-----BEGIN CERTIFICATE-----');
}

export function pemFacts(pem: string): CertFacts | null {
  const blocks = pem.match(BLOCK) ?? [];
  let soonest: CertFacts | null = null;
  for (const block of blocks) {
    try {
      const cert = new X509Certificate(block);
      const facts = {
        subject: cert.subject.replace(/\n/g, ', '),
        issuer: cert.issuer.replace(/\n/g, ', '),
        validFrom: new Date(cert.validFrom).getTime(),
        validTo: new Date(cert.validTo).getTime(),
        fingerprint: cert.fingerprint256,
        count: blocks.length,
      };
      if (Number.isFinite(facts.validTo) && (!soonest || facts.validTo < soonest.validTo)) soonest = facts;
    } catch {
      continue;
    }
  }
  return soonest;
}
