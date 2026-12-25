import type { Percentiles } from '../metrics/percentiles';
import { readableAddress } from '../remote/model';
import type { EndpointConfig } from '../resources/kinds';

/** What one check of an endpoint saw. */
export interface EndpointProbe {
  at: number;
  ok: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  error: string | null;
  certificate: { subject: string; issuer: string; validTo: number } | null;
}

export interface EndpointDerived {
  kind: 'endpoint';
  at: number;
  target: string;
  scheme: 'http' | 'https' | 'tcp';
  up: boolean;
  slow: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  expected: string;
  error: string | null;
  certificate: { subject: string; issuer: string; validTo: number; daysLeft: number } | null;
  /** Response-time percentiles over the recent successful checks. */
  rolling: Percentiles;
}

export function schemeOf(target: string): EndpointDerived['scheme'] {
  const lower = target.toLowerCase();
  if (lower.startsWith('https://')) return 'https';
  if (lower.startsWith('tcp://')) return 'tcp';
  return 'http';
}

/** `200-299, 301, 404` → whether a status code is one of them. An empty or unreadable list accepts 200–399. */
export function statusMatches(expected: string, status: number): boolean {
  const parts = expected
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return status >= 200 && status < 400;
  return parts.some((part) => {
    const range = /^(\d{3})\s*-\s*(\d{3})$/.exec(part);
    if (range) return status >= Number(range[1]) && status <= Number(range[2]);
    const wildcard = /^([1-5])xx$/i.exec(part);
    if (wildcard) return Math.floor(status / 100) === Number(wildcard[1]);
    return /^\d{3}$/.test(part) && Number(part) === status;
  });
}

export function deriveEndpoint(config: EndpointConfig, probe: EndpointProbe, rolling: Percentiles = { p50: null, p95: null, p99: null, samples: 0 }): EndpointDerived {
  const certificate = probe.certificate
    ? { ...probe.certificate, daysLeft: Math.floor((probe.certificate.validTo - probe.at) / 86_400_000) }
    : null;
  return {
    kind: 'endpoint',
    at: probe.at,
    target: readableAddress(config.target),
    scheme: schemeOf(config.target),
    up: probe.ok,
    slow: probe.ok && probe.latencyMs !== null && probe.latencyMs > config.slowMs,
    latencyMs: probe.latencyMs,
    statusCode: probe.statusCode,
    expected: config.expectStatus,
    error: probe.error,
    certificate,
    rolling,
  };
}
