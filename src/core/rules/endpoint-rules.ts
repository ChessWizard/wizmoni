import type { EndpointDerived } from '../endpoints/derive';
import { CONFIRM_GAP, CONFIRM_INTERMITTENT, CONFIRM_STATE } from '../insights/confirm';
import type { FailureClass } from '../insights/reach';
import { accessGap, classifyFailure, failureParams, targetSide } from '../insights/reach';
import type { RuleDefinition } from './types';
import { lastValues } from './types';

function endpoint(derived: unknown): EndpointDerived | null {
  return derived && (derived as { kind?: string }).kind === 'endpoint' ? (derived as EndpointDerived) : null;
}

function usesAuth(config: unknown): boolean {
  return ((config as { auth?: { mode?: string } } | null)?.auth?.mode ?? 'none') !== 'none';
}

function probeFailure(current: EndpointDerived, config: unknown): FailureClass | null {
  if (current.up) return null;
  const failure = classifyFailure(current.error, current.statusCode) ?? 'other';
  return failure === 'auth' && current.statusCode !== null && !usesAuth(config) ? 'http' : failure;
}

function answersWrong(failure: FailureClass | null): boolean {
  return failure !== null && (targetSide(failure) || failure === 'http' || failure === 'tls');
}

export const endpointDown: RuleDefinition<{ failures: number; windowFrames: number }> = {
  key: 'endpoint.down',
  appliesTo: 'endpoint',
  category: 'availability',
  defaults: { failures: 2, windowFrames: 6 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  confirmGroup: 'probe',
  evaluate({ derived, history, params, resource, reach }) {
    const current = endpoint(derived);
    const failure = current ? probeFailure(current, resource.config) : null;
    if (!current || failure === null || reach?.outage || !answersWrong(failure)) return [];
    const recent = lastValues(history, 'endpoint.up', params.failures);
    if (recent.length < params.failures || recent.some((value) => value !== 0)) return [];
    if (failure === 'timeout' && lastValues(history, 'endpoint.up', params.windowFrames).some((value) => value > 0)) return [];
    return [
      {
        subject: 'endpoint',
        severity: 'CRIT',
        params: { target: current.target, ...failureParams(current.error ?? '—', failure, reach), failures: params.failures },
        evidence: { statusCode: current.statusCode, error: current.error, failure },
      },
    ];
  },
};

export const endpointSlow: RuleDefinition<{ windowFrames: number }> = {
  key: 'endpoint.slow',
  appliesTo: 'endpoint',
  category: 'performance',
  defaults: { windowFrames: 6 },
  fixes: 3,
  confirm: CONFIRM_INTERMITTENT,
  confirmGroup: 'probe',
  evaluate({ derived, history, params, resource, reach }) {
    const current = endpoint(derived);
    if (!current || reach?.outage) return [];
    const config = resource.config as { slowMs?: number; timeoutMs?: number };
    const slowMs = config.slowMs ?? 1_000;
    const timedOut = probeFailure(current, config) === 'timeout';
    const slow = current.up && current.latencyMs !== null && current.latencyMs > slowMs;
    if (!slow && !timedOut) return [];
    if (timedOut && !lastValues(history, 'endpoint.up', params.windowFrames).some((value) => value > 0)) return [];
    return [
      {
        subject: 'endpoint',
        severity: 'WARN',
        params: {
          target: current.target,
          latency: timedOut ? config.timeoutMs ?? '—' : Math.round(current.latencyMs ?? 0),
          threshold: slowMs,
          state: `msg:rule.endpoint.slow.state.${timedOut ? 'timeout' : 'slow'}`,
        },
        evidence: { latencyMs: current.latencyMs, timedOut, rolling: current.rolling },
      },
    ];
  },
};

export const endpointUnreadable: RuleDefinition<{ _: boolean }> = {
  key: 'endpoint.unreadable',
  appliesTo: 'endpoint',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_GAP,
  confirmGroup: 'probe',
  evaluate({ derived, resource, reach }) {
    const current = endpoint(derived);
    const failure = current ? probeFailure(current, resource.config) : null;
    if (!current || failure === null || accessGap(failure)) return [];
    if (!reach?.outage && answersWrong(failure)) return [];
    return [
      {
        subject: 'endpoint',
        severity: reach?.outage ? 'INFO' : 'WARN',
        params: { target: current.target, ...failureParams(current.error ?? '—', failure, reach), why: `msg:reach.why.${reach?.outage ? 'outage' : 'direct'}` },
        evidence: { error: current.error, failure, outage: reach?.outage ?? null },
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

export const ENDPOINT_RULES = [endpointDown, endpointSlow, endpointUnreadable, endpointCertificate];
