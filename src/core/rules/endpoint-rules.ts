import type { EndpointDerived } from '../endpoints/derive';
import type { RuleDefinition } from './types';
import { lastValues } from './types';

function endpoint(derived: unknown): EndpointDerived | null {
  return derived && (derived as { kind?: string }).kind === 'endpoint' ? (derived as EndpointDerived) : null;
}

export const endpointDown: RuleDefinition<{ failures: number }> = {
  key: 'endpoint.down',
  appliesTo: 'endpoint',
  category: 'availability',
  defaults: { failures: 2 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = endpoint(derived);
    if (!current || current.up) return [];
    const recent = lastValues(history, 'endpoint.up', params.failures);
    if (recent.length < params.failures || recent.some((value) => value !== 0)) return [];
    return [
      {
        subject: 'endpoint',
        severity: 'CRIT',
        params: { target: current.target, error: current.error ?? '—', failures: params.failures },
        evidence: { statusCode: current.statusCode, error: current.error },
      },
    ];
  },
};

export const endpointSlow: RuleDefinition<{ checks: number }> = {
  key: 'endpoint.slow',
  appliesTo: 'endpoint',
  category: 'performance',
  defaults: { checks: 3 },
  fixes: 3,
  evaluate({ derived, history, params, resource }) {
    const current = endpoint(derived);
    if (!current || !current.up || current.latencyMs === null) return [];
    const slowMs = (resource.config as { slowMs?: number }).slowMs ?? 1_000;
    const recent = lastValues(history, 'endpoint.latency_ms', params.checks);
    if (recent.length < params.checks || recent.some((value) => value <= slowMs)) return [];
    return [
      {
        subject: 'endpoint',
        severity: 'WARN',
        params: { target: current.target, latency: Math.round(current.latencyMs), threshold: slowMs, checks: params.checks },
        evidence: { recent },
      },
    ];
  },
};

export const endpointCertificate: RuleDefinition<{ warnDays: number; critDays: number }> = {
  key: 'endpoint.cert_expiring',
  appliesTo: 'endpoint',
  category: 'security',
  defaults: { warnDays: 21, critDays: 5 },
  fixes: 2,
  evaluate({ derived, params }) {
    const current = endpoint(derived);
    const certificate = current?.certificate;
    if (!current || !certificate || certificate.daysLeft > params.warnDays) return [];
    return [
      {
        subject: 'certificate',
        severity: certificate.daysLeft <= params.critDays ? 'CRIT' : 'WARN',
        params: { target: current.target, days: certificate.daysLeft, expires: new Date(certificate.validTo).toISOString().slice(0, 10) },
        evidence: { subject: certificate.subject, issuer: certificate.issuer },
      },
    ];
  },
};

export const ENDPOINT_RULES = [endpointDown, endpointSlow, endpointCertificate];
