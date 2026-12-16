import type { HttpTraffic } from '@/core/apis/derive';
import type { MemberReading, MemberStatus } from '@/core/clusters/derive';
import type { EndpointProbe } from '@/core/endpoints/derive';
import type { NatsDerived } from '@/core/nats/derive';
import { deriveNats } from '@/core/nats/derive';
import { snapshot } from './nats';

export const CASE_A_START = Date.UTC(2026, 11, 9, 14, 0, 0);
export const CASE_A_TIMEOUT_MS = 5_000;
export const CASE_A_TARGET = 'https://orders-api.example.com/health';

export function caseAProbes(minutes = 10): EndpointProbe[] {
  return Array.from({ length: minutes }, (_, index) => {
    const at = CASE_A_START + index * 60_000;
    return index % 2 === 0
      ? { at, ok: true, latencyMs: 4_860 + index * 12, statusCode: 200, error: null, certificate: null }
      : { at, ok: false, latencyMs: null, statusCode: null, error: `No answer from orders-api.example.com within ${CASE_A_TIMEOUT_MS} ms.`, certificate: null };
  });
}

export function caseATraffic(at: number): HttpTraffic {
  return {
    source: 'cloud_run',
    at,
    requestRate: 3.4,
    byClass: { '2xx': 3.25, '3xx': 0, '4xx': 0.15, '5xx': 0 },
    latency: { p50: 180, p95: 2_400, p99: 4_100, mean: 420 },
    concurrency: { p95: 6, peak: 9 },
  };
}

export const CASE_B_NOW = Date.UTC(2026, 11, 11, 3, 12, 0);
export const CASE_B_STALE_MS = 38_700;
export const CASE_B_NAMES = ['nats-1', 'nats-2', 'nats-3'] as const;
export const CASE_B_STALE = ['nats-1', 'nats-3'] as const;

export type CaseBVariant = 'late' | 'gone' | 'plain';

function member(name: string, variant: CaseBVariant, metaLeader: string): MemberReading<NatsDerived> {
  const stale = (CASE_B_STALE as readonly string[]).includes(name);
  const collectedAt = stale ? CASE_B_NOW - CASE_B_STALE_MS : CASE_B_NOW;
  const replicas = CASE_B_NAMES.map((peer) => ({ name: peer, current: true, offline: variant === 'gone' && (CASE_B_STALE as readonly string[]).includes(peer) }));
  const jetstream = variant !== 'plain';
  const derived = deriveNats(
    snapshot({
      at: collectedAt,
      serverName: name,
      clusterName: 'orders',
      routes: 2,
      ...(jetstream ? { metaLeader, metaSize: 3 } : {}),
      streams: jetstream
        ? [
            {
              name: 'ORDERS',
              subjects: ['orders.>'],
              messages: 1_000,
              bytes: 100_000,
              lastSeq: 1_000,
              numReplicas: 3,
              leader: 'nats-2',
              replicas,
              consumers: [{ name: 'fulfiller', pending: 3, ackPending: 1, delivered: 997, acked: 996, leader: 'nats-2', replicas }],
            },
          ]
        : [],
      connections: [],
    }),
    null,
  ).derived;
  const status: MemberStatus = stale && variant === 'gone' ? 'DOWN' : 'UP';
  const error = stale && variant === 'gone' ? 'connect ECONNREFUSED 10.20.0.11:8222' : null;
  return { id: name, name, status, enabled: true, collectedAt, intervalSec: 10, error, derived, subscribers: {} };
}

export function caseBMembers(variant: CaseBVariant): MemberReading<NatsDerived>[] {
  const metaLeader = variant === 'gone' ? 'nats-2' : 'nats-1';
  return CASE_B_NAMES.map((name) => member(name, variant, metaLeader));
}
