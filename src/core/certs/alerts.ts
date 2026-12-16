import type { RuleHit } from '../rules/types';
import type { ExpirySteps } from './types';
import { expiryLevel, inFinalStep } from './types';

export interface ExpiryInput {
  subject: string;
  address: string;
  certSubject: string | null;
  issuer: string | null;
  validTo: string | null;
  daysLeft: number;
  steps: ExpirySteps;
  evidence: Record<string, unknown>;
}

export function expiryHits(input: ExpiryInput): RuleHit[] {
  const level = expiryLevel(input.daysLeft, input.steps);
  if (!level) return [];
  const params = {
    address: input.address,
    days: Math.max(0, Math.floor(input.daysLeft)),
    validTo: input.validTo ? input.validTo.slice(0, 10) : '—',
    issuer: input.issuer ?? '—',
    subject: input.certSubject ?? '—',
  };
  const evidence = { ...input.evidence, validTo: input.validTo, daysLeft: input.daysLeft, steps: input.steps };
  const hits: RuleHit[] = [{ subject: input.subject, severity: level, params, evidence }];
  if (inFinalStep(input.daysLeft, input.steps)) hits.push({ subject: `${input.subject}:final`, severity: 'CRIT', params, evidence: { ...evidence, final: true } });
  return hits;
}
