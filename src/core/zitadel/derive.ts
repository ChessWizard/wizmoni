import type { PromSample } from '../metrics/prometheus';
import { bucketQuantile, promBuckets, promGroup, promMax, promSum } from '../metrics/prometheus';
import type { Percentiles } from '../metrics/percentiles';
import { readableAddress } from '../remote/model';
import type { ZitadelConfig, ZitadelHosting } from '../resources/kinds';
import type { PlatformInfo } from '../workers/derive';
import type { EventCounts, ZitadelEvent } from './events';
import { countEvents } from './events';

export interface ZitadelCheck {
  ok: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  error: string | null;
  certificate: { subject: string; issuer: string; validTo: number } | null;
}

export interface ZitadelView {
  database: string;
  name: string;
  sequence: number;
  eventAt: number | null;
  runAt: number | null;
}

export interface ZitadelFailure {
  database: string;
  name: string;
  sequence: number;
  count: number;
  message: string;
  lastAt: number | null;
}

export interface ZitadelApiReading {
  version: string | null;
  instanceId: string | null;
  name: string | null;
  state: string | null;
  domains: string[];
  events: { from: number; to: number; items: ZitadelEvent[]; truncated: boolean } | null;
  views: ZitadelView[] | null;
  failures: ZitadelFailure[] | null;
  counts: { organizations: number | null; users: number | null; sessions: number | null; admins: number | null };
  policies: ZitadelPolicies | null;
  errors: { part: string; error: string }[];
}

export interface ZitadelPolicies {
  at: number;
  forceMfa: boolean | null;
  allowRegister: boolean | null;
  hidePasswordReset: boolean | null;
  ignoreUnknownUsernames: boolean | null;
  maxPasswordAttempts: number | null;
  minPasswordLength: number | null;
  passwordAgeDays: number | null;
  impersonation: boolean | null;
  smtp: boolean | null;
}

export interface ZitadelSnapshot {
  at: number;
  issuer: string | null;
  discovery: ZitadelCheck;
  ready: ZitadelCheck | null;
  metrics: PromSample[] | null;
  metricsError: string | null;
  api: ZitadelApiReading | null;
  apiError: string | null;
  platform: PlatformInfo | null;
}

export interface ZitadelCounters {
  zitadelAt: number;
  startedAt: number | null;
  requests: number | null;
  codes: Record<string, number>;
  grpc: Record<string, number>;
  buckets: Record<string, number>;
  duration: { sum: number; count: number } | null;
  cpuSec: number | null;
  poolWaits: number | null;
  poolAcquires: number | null;
  poolWaitMs: number | null;
  projections: Record<string, { ok: number; failed: number; lagSum: number; lagCount: number; handleSum: number; handleCount: number }>;
}

export interface ZitadelProjection {
  name: string;
  processedRate: number | null;
  failedRate: number | null;
  lagSec: number | null;
  handleMs: number | null;
  lastEventAt: number | null;
  updatedAt: number | null;
}

export interface ZitadelDerived {
  kind: 'zitadel';
  at: number;
  hosting: ZitadelHosting;
  url: string;
  version: string | null;
  instance: { id: string | null; name: string | null; state: string | null; domains: string[] };
  up: boolean;
  ready: boolean | null;
  error: string | null;
  statusCode: number | null;
  latencyMs: number | null;
  rolling: Percentiles;
  certificate: { subject: string; issuer: string; validTo: number; daysLeft: number } | null;
  metrics: { read: boolean; error: string | null };
  access: { token: boolean; error: string | null; parts: { part: string; error: string }[] };
  process: { memoryBytes: number | null; heapBytes: number | null; cpuPct: number | null; goroutines: number | null; uptimeSec: number | null };
  traffic: { requestRate: number | null; errorShare: number | null; clientErrorShare: number | null; p50: number | null; p95: number | null; meanMs: number | null; grpcErrorShare: number | null };
  pool: { used: number | null; idle: number | null; total: number | null; max: number | null; share: number | null; waitsRate: number | null; waitMs: number | null };
  projections: { items: ZitadelProjection[]; maxLagSec: number | null; slowest: string | null; failed: number | null; failedTotal: number | null; failures: ZitadelFailure[] };
  events: { rate: number | null; windowSec: number | null; counts: EventCounts; truncated: boolean; loginFailShare: number | null; latestAt: number | null } | null;
  counts: ZitadelApiReading['counts'];
  policies: ZitadelPolicies | null;
  platformInfo: PlatformInfo | null;
}

export function isZitadelMetric(name: string): boolean {
  return /^(http_server_|grpc_server_|projection_|zitadel_|process_|go_goroutines|go_memstats_heap_inuse_bytes|go_memory_|go_goroutine_count)/.test(name);
}

const REQUESTS = ['http_server_total_request_count_total', 'http_server_total_request_count', 'http_server_request_count_total', 'http_server_request_count'];
const CODES = ['http_server_return_code_counter_total', 'http_server_return_code_counter'];
const GRPC_CODES = ['grpc_server_grpc_status_code_total', 'grpc_server_grpc_status_code'];
const HTTP_DURATION = ['http_server_request_duration_seconds', 'http_server_duration_milliseconds', 'http_server_duration'];
const GRPC_FAILURES = new Set(['2', '4', '8', '13', '14', '15', 'Unknown', 'DeadlineExceeded', 'ResourceExhausted', 'Internal', 'Unavailable', 'DataLoss']);

function firstName(samples: readonly PromSample[], names: readonly string[]): string | null {
  return names.find((name) => samples.some((sample) => sample.name === name)) ?? null;
}

function poolMetric(samples: readonly PromSample[], name: string): number | null {
  return promSum(samples, [`zitadel_database_pool_${name}`]) ?? promSum(samples, [`zitadel_database_pool_${name}_total`]);
}

function durationBase(samples: readonly PromSample[]): { name: string; factor: number } | null {
  const name = HTTP_DURATION.find((item) => samples.some((sample) => sample.name === `${item}_count`));
  return name ? { name, factor: name.endsWith('_seconds') ? 1000 : 1 } : null;
}

function diff(now: number | null, before: number | null | undefined): number | null {
  if (now === null || before === null || before === undefined || now < before) return null;
  return now - before;
}

function codeShares(now: Record<string, number>, before: Record<string, number> | undefined): { total: number; server: number; client: number } | null {
  if (!before) return null;
  let total = 0;
  let server = 0;
  let client = 0;
  for (const [code, count] of Object.entries(now)) {
    const change = Math.max(0, count - (before[code] ?? 0));
    total += change;
    if (/^5/.test(code)) server += change;
    else if (/^4/.test(code)) client += change;
  }
  return { total, server, client };
}

function countersOf(at: number, samples: readonly PromSample[]): ZitadelCounters {
  const requests = firstName(samples, REQUESTS);
  const codes = firstName(samples, CODES);
  const grpc = firstName(samples, GRPC_CODES);
  const duration = durationBase(samples);
  const started = promMax(samples, 'process_start_time_seconds');
  const processed = firstName(samples, ['projection_events_processed_total', 'projection_events_processed']);
  const projections: ZitadelCounters['projections'] = {};
  const projection = (name: string | undefined) => (projections[name ?? ''] ??= { ok: 0, failed: 0, lagSum: 0, lagCount: 0, handleSum: 0, handleCount: 0 });
  for (const sample of samples) {
    if (!sample.name.startsWith('projection_')) continue;
    if (sample.name === processed) projection(sample.labels.projection)[sample.labels.success === 'false' ? 'failed' : 'ok'] += sample.value;
    else if (sample.name === 'projection_state_latency_seconds_sum') projection(sample.labels.projection).lagSum += sample.value;
    else if (sample.name === 'projection_state_latency_seconds_count') projection(sample.labels.projection).lagCount += sample.value;
    else if (sample.name === 'projection_handle_timer_seconds_sum') projection(sample.labels.projection).handleSum += sample.value;
    else if (sample.name === 'projection_handle_timer_seconds_count') projection(sample.labels.projection).handleCount += sample.value;
  }
  const sum = duration ? promSum(samples, `${duration.name}_sum`) : null;
  const count = duration ? promSum(samples, `${duration.name}_count`) : null;
  return {
    zitadelAt: at,
    startedAt: started === null ? null : started * 1000,
    requests: requests ? promSum(samples, requests) : null,
    codes: codes ? Object.fromEntries(promGroup(samples, codes, 'return_code')) : {},
    grpc: grpc ? Object.fromEntries(promGroup(samples, grpc, 'return_code')) : {},
    buckets: duration ? promBuckets(samples, duration.name) : {},
    duration: duration && sum !== null && count !== null ? { sum: sum * duration.factor, count } : null,
    cpuSec: promSum(samples, 'process_cpu_seconds_total'),
    poolWaits: poolMetric(samples, 'empty_acquire_count'),
    poolAcquires: poolMetric(samples, 'acquire_count'),
    poolWaitMs: poolMetric(samples, 'acquire_duration_milliseconds'),
    projections,
  };
}

function certificateOf(check: ZitadelCheck, at: number): ZitadelDerived['certificate'] {
  return check.certificate ? { ...check.certificate, daysLeft: Math.floor((check.certificate.validTo - at) / 86_400_000) } : null;
}

export const FAILURE_RECENT_MS = 24 * 3_600_000;

export function deriveZitadel(config: ZitadelConfig, hasToken: boolean, snapshot: ZitadelSnapshot, previous: ZitadelCounters | null, rolling: Percentiles): { derived: ZitadelDerived; counters: ZitadelCounters | null } {
  const { discovery, ready, metrics, api } = snapshot;
  const counters = metrics ? countersOf(snapshot.at, metrics) : previous;
  const restarted = previous !== null && counters !== null && previous.startedAt !== null && counters.startedAt !== null && counters.startedAt !== previous.startedAt;
  const before = metrics && previous && !restarted && snapshot.at > previous.zitadelAt ? previous : null;
  const seconds = before ? (snapshot.at - before.zitadelAt) / 1000 : 0;
  const rate = (change: number | null) => (change === null || seconds <= 0 ? null : change / seconds);
  const now = metrics ? counters : null;
  const shares = now && before ? codeShares(now.codes, before.codes) : null;
  const grpc = now && before ? Object.entries(now.grpc).reduce((sum, [code, count]) => {
        const change = Math.max(0, count - (before.grpc[code] ?? 0));
        return { total: sum.total + change, failed: sum.failed + (GRPC_FAILURES.has(code) ? change : 0) };
      }, { total: 0, failed: 0 }) : null;
  const factor = metrics ? (durationBase(metrics)?.factor ?? 1) : 1;
  const quantile = (fraction: number) => {
    if (!now || !before || !Object.keys(now.buckets).length) return null;
    const value = bucketQuantile(now.buckets, before.buckets, fraction);
    return value === null ? null : value * factor;
  };
  const durations = now?.duration && before?.duration ? { sum: diff(now.duration.sum, before.duration.sum), count: diff(now.duration.count, before.duration.count) } : null;
  const max = metrics ? poolMetric(metrics, 'max_conns') : null;
  const used = metrics ? poolMetric(metrics, 'acquired_conns') : null;
  const acquires = now && before ? diff(now.poolAcquires, before.poolAcquires) : null;
  const waited = now && before ? diff(now.poolWaitMs, before.poolWaitMs) : null;

  const latestEventAt = api?.events?.items.reduce<number | null>((latest, event) => Math.max(latest ?? 0, event.at), null) ?? null;
  const byView = new Map((api?.views ?? []).map((view) => [view.name, view]));
  const names = [...new Set([...Object.keys(now?.projections ?? {}), ...byView.keys()])].filter(Boolean);
  const average = (sum: number | null, count: number | null) => (sum === null || !count ? null : sum / count);
  const items = names
    .map((name): ZitadelProjection => {
      const mine = now?.projections[name];
      const prior = before?.projections[name];
      const view = byView.get(name);
      const handled = mine && prior ? average(diff(mine.handleSum, prior.handleSum), diff(mine.handleCount, prior.handleCount)) : null;
      return {
        name,
        processedRate: mine && prior ? rate(diff(mine.ok, prior.ok)) : null,
        failedRate: mine && prior ? rate(diff(mine.failed, prior.failed)) : null,
        lagSec: mine && prior ? average(diff(mine.lagSum, prior.lagSum), diff(mine.lagCount, prior.lagCount)) : null,
        handleMs: handled === null ? null : handled * 1000,
        lastEventAt: view?.eventAt ?? null,
        updatedAt: view?.runAt ?? null,
      };
    })
    .sort((a, b) => (b.lagSec ?? -1) - (a.lagSec ?? -1) || a.name.localeCompare(b.name));
  const lagging = items.find((item) => item.lagSec !== null) ?? null;
  const recentFailures = (api?.failures ?? []).filter((failure) => failure.lastAt !== null && snapshot.at - failure.lastAt <= FAILURE_RECENT_MS).sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));

  const windowSec = api?.events ? Math.max(1, (api.events.to - api.events.from) / 1000) : null;
  const counts = api?.events ? countEvents(api.events.items) : {};
  const tries = (counts.loginOk ?? 0) + (counts.loginFailed ?? 0);
  const failing = !discovery.ok ? discovery : ready && !ready.ok ? ready : null;

  const derived: ZitadelDerived = {
    kind: 'zitadel',
    at: snapshot.at,
    hosting: config.hosting,
    url: readableAddress(config.url),
    version: api?.version ?? null,
    instance: { id: api?.instanceId ?? null, name: api?.name ?? null, state: api?.state ?? null, domains: api?.domains ?? [] },
    up: discovery.ok,
    ready: ready ? ready.ok : null,
    error: failing?.error ?? null,
    statusCode: failing?.statusCode ?? discovery.statusCode,
    latencyMs: discovery.latencyMs,
    rolling,
    certificate: certificateOf(discovery, snapshot.at),
    metrics: { read: metrics !== null, error: snapshot.metricsError },
    access: { token: hasToken, error: snapshot.apiError, parts: api?.errors ?? [] },
    process: {
      memoryBytes: metrics ? promMax(metrics, 'process_resident_memory_bytes') : null,
      heapBytes: metrics ? (promMax(metrics, 'go_memstats_heap_inuse_bytes') ?? promSum(metrics, 'go_memory_used_bytes')) : null,
      cpuPct: now && before ? ((rate(diff(now.cpuSec, before.cpuSec)) ?? null) === null ? null : (rate(diff(now.cpuSec, before.cpuSec)) as number) * 100) : null,
      goroutines: metrics ? (promMax(metrics, 'go_goroutines') ?? promMax(metrics, 'go_goroutine_count')) : null,
      uptimeSec: now?.startedAt ? Math.max(0, (snapshot.at - now.startedAt) / 1000) : null,
    },
    traffic: {
      requestRate: now && before ? rate(diff(now.requests, before.requests)) : null,
      errorShare: shares && shares.total > 0 ? shares.server / shares.total : null,
      clientErrorShare: shares && shares.total > 0 ? shares.client / shares.total : null,
      p50: quantile(0.5),
      p95: quantile(0.95),
      meanMs: durations && durations.sum !== null && durations.count ? durations.sum / durations.count : null,
      grpcErrorShare: grpc && grpc.total > 0 ? grpc.failed / grpc.total : null,
    },
    pool: {
      used,
      idle: metrics ? poolMetric(metrics, 'idle_conns') : null,
      total: metrics ? poolMetric(metrics, 'total_conns') : null,
      max,
      share: used !== null && max !== null && max > 0 ? used / max : null,
      waitsRate: now && before ? rate(diff(now.poolWaits, before.poolWaits)) : null,
      waitMs: waited !== null && acquires ? waited / acquires : null,
    },
    projections: { items: items.slice(0, 100), maxLagSec: lagging?.lagSec ?? null, slowest: lagging?.name ?? null, failed: api?.failures ? recentFailures.length : null, failedTotal: api?.failures ? api.failures.length : null, failures: recentFailures.slice(0, 50) },
    events: api?.events && windowSec !== null ? { rate: api.events.items.length / windowSec, windowSec, counts, truncated: api.events.truncated, loginFailShare: tries > 0 ? (counts.loginFailed ?? 0) / tries : null, latestAt: latestEventAt } : null,
    counts: api?.counts ?? { organizations: null, users: null, sessions: null, admins: null },
    policies: api?.policies ?? null,
    platformInfo: snapshot.platform,
  };
  return { derived, counters };
}

export const ZITADEL_ADVICE = ['mfa', 'lockout', 'passwordLength', 'register', 'usernames', 'smtp', 'impersonation', 'admins'] as const;
export type ZitadelAdvice = (typeof ZITADEL_ADVICE)[number];

export function zitadelAdvice(derived: Pick<ZitadelDerived, 'policies' | 'counts'>): { id: ZitadelAdvice; value: string | number }[] {
  const policies = derived.policies;
  if (!policies) return [];
  const out: { id: ZitadelAdvice; value: string | number }[] = [];
  if (policies.forceMfa === false) out.push({ id: 'mfa', value: '' });
  if (policies.maxPasswordAttempts === 0) out.push({ id: 'lockout', value: 0 });
  if (policies.minPasswordLength !== null && policies.minPasswordLength < 8) out.push({ id: 'passwordLength', value: policies.minPasswordLength });
  if (policies.allowRegister === true) out.push({ id: 'register', value: '' });
  if (policies.ignoreUnknownUsernames === false) out.push({ id: 'usernames', value: '' });
  if (policies.smtp === false) out.push({ id: 'smtp', value: '' });
  if (policies.impersonation === true) out.push({ id: 'impersonation', value: '' });
  if ((derived.counts.admins ?? 0) > 5) out.push({ id: 'admins', value: derived.counts.admins ?? 0 });
  return out;
}
