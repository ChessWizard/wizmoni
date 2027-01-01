import type { StatusClass } from '../apis/derive';
import { STATUS_CLASSES } from '../apis/derive';
import type { EndpointProbe } from '../endpoints/derive';
import { bucketQuantile } from '../metrics/prometheus';
import { readableAddress } from '../remote/model';
import type { ProxyConfig, ProxyEngine } from '../resources/kinds';
import type { TrafficSummary } from '../web/traffic';
import type { PlatformInfo } from '../workers/derive';
import type { ClassCounts, ProxyReading } from './status';

export interface ProxySiteProbe extends EndpointProbe {
  url: string;
}

export interface ProxyLogReading {
  windowSec: number;
  /** How far behind now the window ends, where lines arrive late. */
  delaySec?: number;
  summary: TrafficSummary;
  unread: number;
  truncated: boolean;
}

export interface ProxySnapshot {
  at: number;
  reading: ProxyReading | null;
  statusError: string | null;
  statusLatencyMs: number | null;
  sites: ProxySiteProbe[];
  log: ProxyLogReading | null;
  logError: string | null;
  platform: PlatformInfo | null;
}

export interface ProxyCounters {
  proxyAt: number;
  uptimeSec: number | null;
  accepted: number | null;
  handled: number | null;
  requests: number | null;
  byClass: ClassCounts | null;
  bytesIn: number | null;
  bytesOut: number | null;
  buckets: Record<string, number> | null;
  durationMs: { sum: number; count: number } | null;
  routes: Record<string, { requests: number | null; byClass: ClassCounts; bytesOut: number | null }>;
  backends: Record<string, { requests: number | null; failures: number | null }>;
}

export interface ProxySite {
  url: string;
  up: boolean;
  slow: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  error: string | null;
  certificate: { subject: string; issuer: string; validTo: number; daysLeft: number } | null;
}

export interface ProxyRoute {
  key: string;
  name: string;
  level: 'entry' | 'route' | 'service';
  requestRate: number | null;
  errorShare: number | null;
  clientErrorShare: number | null;
  bytesOutRate: number | null;
  meanMs: number | null;
  sessions: number | null;
  limit: number | null;
}

export interface ProxyBackend {
  key: string;
  pool: string;
  address: string;
  up: boolean | null;
  state: string;
  active: number | null;
  requestRate: number | null;
  failureRate: number | null;
  meanMs: number | null;
  weight: number | null;
  downSec: number | null;
}

export interface ProxyDerived {
  kind: 'proxy';
  at: number;
  engine: ProxyEngine;
  version: string | null;
  uptimeSec: number | null;
  status: { configured: boolean; reachable: boolean; error: string | null; latencyMs: number | null };
  traffic: {
    source: 'status' | 'log' | null;
    requestRate: number | null;
    byClass: Record<StatusClass, number> | null;
    classSource: 'status' | 'log' | null;
    errorShare: number | null;
    clientErrorShare: number | null;
    bytesInRate: number | null;
    bytesOutRate: number | null;
    latency: { p50: number | null; p95: number | null; mean: number | null };
    latencySource: 'status' | 'log' | null;
    clients: number | null;
    requests: number | null;
  };
  connections: { active: number | null; reading: number | null; writing: number | null; waiting: number | null; limit: number | null; share: number | null; acceptRate: number | null; droppedRate: number | null };
  workers: { busy: number; idle: number } | null;
  routes: ProxyRoute[];
  backends: ProxyBackend[];
  certificates: { name: string; validTo: number; daysLeft: number }[];
  configOk: boolean | null;
  sites: ProxySite[];
  log: { windowSec: number; delaySec?: number; requests: number; unread: number; truncated: boolean; error: string | null } | null;
  platformInfo: PlatformInfo | null;
  slo: { latencyMs: number; errorPct: number };
}

function sumClasses(counts: ClassCounts): number {
  return STATUS_CLASSES.reduce((total, code) => total + (counts[code] ?? 0), 0);
}

function shareOf(counts: ClassCounts | null, code: StatusClass): number | null {
  if (!counts) return null;
  const total = sumClasses(counts);
  return total > 0 ? (counts[code] ?? 0) / total : null;
}

function diff(now: number | null, before: number | null | undefined): number | null {
  if (now === null || before === null || before === undefined) return null;
  return now >= before ? now - before : null;
}

function classDiff(now: ClassCounts | null, before: ClassCounts | null | undefined): ClassCounts | null {
  if (!now || !before) return null;
  const out: ClassCounts = {};
  for (const code of STATUS_CLASSES) {
    if (now[code] === undefined) continue;
    const change = diff(now[code] ?? 0, before[code] ?? 0);
    if (change === null) return null;
    out[code] = change;
  }
  return out;
}

export function deriveProxy(config: ProxyConfig, snapshot: ProxySnapshot, previous: ProxyCounters | null): { derived: ProxyDerived; counters: ProxyCounters | null } {
  const { reading, log } = snapshot;
  const restarted = previous !== null && reading !== null && previous.uptimeSec !== null && reading.uptimeSec !== null && reading.uptimeSec < previous.uptimeSec;
  const before = previous && !restarted && snapshot.at > previous.proxyAt ? previous : null;
  const seconds = before ? (snapshot.at - before.proxyAt) / 1000 : 0;
  const rate = (change: number | null) => (change === null || seconds <= 0 ? null : change / seconds);
  const requestDiff = diff(reading?.requests ?? null, before?.requests);
  const classes = reading && before ? classDiff(reading.byClass, before.byClass) : null;
  const windowSec = log?.windowSec ?? 0;
  const logClasses = log && windowSec > 0 ? (log.summary.byClass as ClassCounts) : null;
  const statusRate = rate(requestDiff);
  const logRate = log && windowSec > 0 && !log.truncated ? log.summary.requests / windowSec : null;
  const usedClasses = classes ?? (log && log.summary.requests > 0 ? logClasses : null);
  const classSource = classes ? ('status' as const) : usedClasses ? ('log' as const) : null;
  const classSeconds = classSource === 'status' ? seconds : windowSec;
  const byClass = usedClasses && classSeconds > 0 ? (Object.fromEntries(STATUS_CLASSES.map((code) => [code, (usedClasses[code] ?? 0) / classSeconds])) as Record<StatusClass, number>) : null;
  const durations = reading?.durationMs && before?.durationMs ? { sum: diff(reading.durationMs.sum, before.durationMs.sum), count: diff(reading.durationMs.count, before.durationMs.count) } : null;
  const statusMean = durations && durations.sum !== null && durations.count ? durations.sum / durations.count : null;
  const quantile = (fraction: number) => {
    if (!reading?.buckets || !before?.buckets) return null;
    const value = bucketQuantile(reading.buckets, before.buckets, fraction);
    return value === null ? null : value * 1000;
  };
  const statusLatency = { p50: quantile(0.5), p95: quantile(0.95), mean: statusMean };
  const fromStatus = statusLatency.p95 !== null || statusLatency.mean !== null;
  const latency = fromStatus ? statusLatency : { p50: log?.summary.latency.p50 ?? null, p95: log?.summary.latency.p95 ?? null, mean: log?.summary.meanMs ?? null };
  const acceptedDiff = diff(reading?.accepted ?? null, before?.accepted);
  const handledDiff = diff(reading?.handled ?? null, before?.handled);
  const active = reading?.connections.active ?? null;
  const limit = reading?.connections.limit ?? null;
  const sites = snapshot.sites.map((probe): ProxySite => ({
    url: readableAddress(probe.url),
    up: probe.ok,
    slow: probe.ok && probe.latencyMs !== null && probe.latencyMs > config.latencyMs,
    latencyMs: probe.latencyMs,
    statusCode: probe.statusCode,
    error: probe.error,
    certificate: probe.certificate ? { ...probe.certificate, daysLeft: Math.floor((probe.certificate.validTo - probe.at) / 86_400_000) } : null,
  }));

  const derived: ProxyDerived = {
    kind: 'proxy',
    at: snapshot.at,
    engine: config.engine,
    version: reading?.version ?? null,
    uptimeSec: reading?.uptimeSec ?? null,
    status: { configured: Boolean(config.statusUrl), reachable: reading !== null, error: snapshot.statusError, latencyMs: snapshot.statusLatencyMs },
    traffic: {
      source: statusRate !== null ? 'status' : logRate !== null ? 'log' : null,
      requestRate: statusRate ?? logRate,
      byClass,
      classSource,
      errorShare: shareOf(usedClasses, '5xx'),
      clientErrorShare: shareOf(usedClasses, '4xx'),
      bytesInRate: rate(diff(reading?.bytesIn ?? null, before?.bytesIn)),
      bytesOutRate: rate(diff(reading?.bytesOut ?? null, before?.bytesOut)) ?? (log && windowSec > 0 && !log.truncated && log.summary.bytes > 0 ? log.summary.bytes / windowSec : null),
      latency,
      latencySource: fromStatus ? 'status' : latency.p95 !== null || latency.mean !== null ? 'log' : null,
      clients: log ? log.summary.clients : null,
      requests: classSource === 'status' ? (classes ? sumClasses(classes) : null) : log ? log.summary.requests : requestDiff,
    },
    connections: {
      active,
      reading: reading?.connections.reading ?? null,
      writing: reading?.connections.writing ?? null,
      waiting: reading?.connections.waiting ?? null,
      limit,
      share: active !== null && limit !== null && limit > 0 ? active / limit : null,
      acceptRate: rate(acceptedDiff),
      droppedRate: acceptedDiff !== null && handledDiff !== null ? rate(Math.max(0, acceptedDiff - handledDiff)) : null,
    },
    workers: reading?.workers ?? null,
    routes: (reading?.routes ?? []).map((route) => {
      const prior = before?.routes[route.key];
      const change = prior ? classDiff(route.byClass, prior.byClass) : null;
      return {
        key: route.key,
        name: route.name,
        level: route.level,
        requestRate: rate(diff(route.requests, prior?.requests)),
        errorShare: shareOf(change, '5xx'),
        clientErrorShare: shareOf(change, '4xx'),
        bytesOutRate: rate(diff(route.bytesOut, prior?.bytesOut)),
        meanMs: route.meanMs,
        sessions: route.sessions,
        limit: route.limit,
      };
    }),
    backends: (reading?.backends ?? []).map(({ requests, failures, ...backend }) => ({ ...backend, requestRate: rate(diff(requests, before?.backends[backend.key]?.requests)), failureRate: rate(diff(failures, before?.backends[backend.key]?.failures)) })),
    certificates: (reading?.certificates ?? []).map((item) => ({ ...item, daysLeft: Math.floor((item.validTo - snapshot.at) / 86_400_000) })),
    configOk: reading?.configOk ?? null,
    sites,
    log: log || snapshot.logError ? { windowSec, delaySec: log?.delaySec ?? 0, requests: log?.summary.requests ?? 0, unread: log?.unread ?? 0, truncated: log?.truncated ?? false, error: snapshot.logError } : null,
    platformInfo: snapshot.platform,
    slo: { latencyMs: config.latencyMs, errorPct: config.errorPct },
  };

  const counters: ProxyCounters | null = reading
    ? {
        proxyAt: snapshot.at,
        uptimeSec: reading.uptimeSec,
        accepted: reading.accepted,
        handled: reading.handled,
        requests: reading.requests,
        byClass: reading.byClass,
        bytesIn: reading.bytesIn,
        bytesOut: reading.bytesOut,
        buckets: reading.buckets,
        durationMs: reading.durationMs,
        routes: Object.fromEntries(reading.routes.map((route) => [route.key, { requests: route.requests, byClass: route.byClass, bytesOut: route.bytesOut }])),
        backends: Object.fromEntries(reading.backends.map((backend) => [backend.key, { requests: backend.requests, failures: backend.failures }])),
      }
    : previous;
  return { derived, counters };
}

export function downPools(derived: ProxyDerived): { pool: string; total: number; down: string[] }[] {
  const pools = new Map<string, ProxyBackend[]>();
  for (const backend of derived.backends) pools.set(backend.pool, [...(pools.get(backend.pool) ?? []), backend]);
  return [...pools].flatMap(([pool, list]) => {
    const down = list.filter((backend) => backend.up === false).map((backend) => backend.address);
    return down.length ? [{ pool, total: list.length, down }] : [];
  });
}

export function proxyReachable(derived: ProxyDerived): boolean {
  return derived.status.reachable || derived.sites.some((site) => site.up || site.statusCode !== null) || Boolean(derived.platformInfo?.reachable) || (derived.log !== null && derived.log.error === null);
}
