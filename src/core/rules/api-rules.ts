import type { ApiView } from '../apis/derive';
import { apiView } from '../apis/derive';
import { mean } from '../metrics/flatten';
import { CONFIRM_GAP, CONFIRM_INTERMITTENT, CONFIRM_STATE } from '../insights/confirm';
import type { FailureClass } from '../insights/reach';
import { accessGap, classifyFailure, failureParams, targetSide } from '../insights/reach';
import { platformGap } from './failure';
import type { HistoryFrame, RuleContext, RuleDefinition, RuleHit } from './types';
import { holding, lastValues, sustainedMin } from './types';
import { readinessReason } from '../workers/instances';

const api = apiView;

function round(value: number, digits = 1): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Requests a window of frames covers: each frame's rate times the time since the frame before it. */
function requestsIn(window: HistoryFrame[]): number {
  return countIn(window, 'api.request_rate');
}

function robustSharePct(window: HistoryFrame[], key: string, drop: number): number | null {
  const ranked = window
    .map((frame, index) => ({ index, part: frame.values[key] ?? 0 }))
    .filter((entry) => entry.part > 0)
    .sort((a, b) => b.part - a.part)
    .slice(0, Math.max(0, drop))
    .map((entry) => entry.index);
  const kept = window.filter((_, index) => !ranked.includes(index));
  const full = sharePct(window, key);
  const robust = sharePct(kept, key);
  if (full === null || robust === null) return null;
  return Math.min(full, robust);
}

/** One status class's share of all requests across a window, in percent. */
function countIn(window: HistoryFrame[], key: string): number {
  let total = 0;
  for (let index = 1; index < window.length; index += 1) {
    const rate = window[index].values[key];
    if (typeof rate !== 'number') continue;
    total += rate * Math.min(120, Math.max(0, (window[index].at - window[index - 1].at) / 1000));
  }
  return total;
}

function windowEvidence(window: HistoryFrame[], requests: number, key: string, current: ApiView) {
  const minutes = window.length > 1 ? Math.round((window[window.length - 1].at - window[0].at) / 60_000) : 0;
  return { window: { minutes, requests: Math.round(requests), matching: Math.round(countIn(window, key)) }, now: { byClass: current.traffic?.byClass ?? null, requestRate: current.traffic?.requestRate ?? null } };
}

function sharePct(window: HistoryFrame[], key: string): number | null {
  let part = 0;
  let all = 0;
  for (const frame of window) {
    const rate = frame.values['api.request_rate'];
    if (typeof rate !== 'number') continue;
    all += rate;
    part += frame.values[key] ?? 0;
  }
  return all > 0 ? (part / all) * 100 : null;
}

export function servingRate(current: ApiView): number | null {
  if (!current.traffic) return null;
  return current.traffic.byClass['2xx'] + current.traffic.byClass['3xx'];
}

function healthFailure(current: ApiView): FailureClass | null {
  if (!current.health || current.health.up) return null;
  return classifyFailure(current.health.error, current.health.statusCode) ?? 'other';
}

function healthParams(current: ApiView, reach: RuleContext['reach'], failure: FailureClass | null): Record<string, string | number> {
  const serving = servingRate(current);
  return {
    target: current.health?.target ?? '—',
    ...failureParams(current.health?.error ?? '—', failure, reach),
    serving: serving === null ? '—' : round(serving * 60),
  };
}

/** The API's own health check failed several times in a row: whoever calls it from outside sees the same. */
export const apiDown: RuleDefinition<{ failures: number }> = {
  key: 'api.down',
  appliesTo: 'api',
  category: 'availability',
  defaults: { failures: 2 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  confirmGroup: 'health',
  evaluate({ derived, history, params, reach }) {
    const current = api(derived);
    const failure = current ? healthFailure(current) : null;
    if (!current?.health || failure === null || reach?.outage || !targetSide(failure)) return [];
    const serving = servingRate(current);
    if (serving !== null && serving > 0) return [];
    const recent = lastValues(history, 'health.up', params.failures);
    if (recent.length < params.failures || recent.some((value) => value !== 0)) return [];
    return [
      {
        subject: 'health',
        severity: 'CRIT',
        params: { ...healthParams(current, reach, failure), failures: params.failures, crossCheck: `msg:rule.api.down.crossCheck.${serving === null ? 'none' : 'idle'}` },
        evidence: { statusCode: current.health.statusCode, error: current.health.error, failure, serving },
      },
    ];
  },
};

export const apiHealthSlow: RuleDefinition<{ slowPct: number; windowFrames: number }> = {
  key: 'api.health.slow',
  appliesTo: 'api',
  category: 'performance',
  defaults: { slowPct: 80, windowFrames: 20 },
  fixes: 3,
  confirm: CONFIRM_INTERMITTENT,
  confirmGroup: 'health',
  evaluate({ derived, history, params, resource, reach }) {
    const current = api(derived);
    if (!current?.health || reach?.outage) return [];
    const timeoutMs = (resource.config as { health?: { timeoutMs?: number } }).health?.timeoutMs ?? 5_000;
    const limit = (timeoutMs * params.slowPct) / 100;
    const failure = healthFailure(current);
    const timedOut = failure === 'timeout';
    const slow = current.health.up && current.health.latencyMs !== null && current.health.latencyMs >= limit;
    if (!timedOut && !slow) return [];
    const serving = servingRate(current);
    const answered = lastValues(history, 'health.up', params.windowFrames).some((value) => value > 0);
    if (timedOut && !(serving !== null && serving > 0) && !answered) return [];
    return [
      {
        subject: 'health',
        severity: 'WARN',
        params: {
          ...healthParams(current, reach, failure),
          timeoutMs,
          latency: timedOut || current.health.latencyMs === null ? timeoutMs : Math.round(current.health.latencyMs),
          limit: Math.round(limit),
          state: `msg:rule.api.health.slow.state.${timedOut ? 'timeout' : 'slow'}`,
        },
        evidence: { latencyMs: current.health.latencyMs, timedOut, serving, rolling: current.health.rolling },
      },
    ];
  },
};

export const apiHealthFailing: RuleDefinition<{ _: boolean }> = {
  key: 'api.health.failing',
  appliesTo: 'api',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  confirmGroup: 'health',
  evaluate({ derived, reach }) {
    const current = api(derived);
    const failure = current ? healthFailure(current) : null;
    if (!current?.health || failure === null || failure === 'timeout' || accessGap(failure)) return [];
    const serving = servingRate(current);
    const isServing = serving !== null && serving > 0;
    if (!reach?.outage && targetSide(failure) && !isServing) return [];
    const why = reach?.outage ? 'outage' : isServing ? 'serving' : failure === 'http' ? 'answered' : 'direct';
    return [
      {
        subject: 'health',
        severity: reach?.outage ? 'INFO' : 'WARN',
        params: { ...healthParams(current, reach, failure), why: `msg:reach.why.${why}` },
        evidence: { statusCode: current.health.statusCode, error: current.health.error, failure, serving },
      },
    ];
  },
};

/** More 5xx answers than the API's error target allows, over enough requests to mean something. */
export const apiErrorsHigh: RuleDefinition<{ windowFrames: number; minRequests: number; minFailed: number; critFactor: number; critMinRequests: number; ignoreFrames: number; clearRatio: number }> = {
  key: 'api.errors.high',
  appliesTo: 'api',
  category: 'availability',
  defaults: { windowFrames: 10, minRequests: 20, minFailed: 5, critFactor: 5, critMinRequests: 100, ignoreFrames: 2, clearRatio: 0.8 },
  fixes: 3,
  evaluate(context) {
    const { derived, history, params } = context;
    const current = api(derived);
    if (!current?.traffic) return [];
    const window = history.slice(-params.windowFrames);
    if (window.length < params.windowFrames) return [];
    const requests = requestsIn(window);
    const pct = robustSharePct(window, 'api.rate.5xx', params.ignoreFrames);
    const held = holding(context, 'api.errors.high', 'traffic');
    const threshold = held ? current.slo.errorPct * params.clearRatio : current.slo.errorPct;
    if (requests < params.minRequests || pct === null || pct < threshold || (requests * pct) / 100 < (held ? 1 : params.minFailed)) return [];
    return [
      {
        subject: 'traffic',
        severity: pct >= current.slo.errorPct * params.critFactor && requests >= params.critMinRequests ? 'CRIT' : 'WARN',
        params: { pct: round(pct), threshold: current.slo.errorPct, requests: Math.round(requests) },
        evidence: windowEvidence(window, requests, 'api.rate.5xx', current),
      },
    ];
  },
};

/** A large share of 4xx answers: callers with a wrong key, a changed contract, or rejected signatures. */
export const apiClientErrorsHigh: RuleDefinition<{ windowFrames: number; minRequests: number; warnPct: number; clearPct: number; ignoreFrames: number }> = {
  key: 'api.client_errors.high',
  appliesTo: 'api',
  category: 'availability',
  defaults: { windowFrames: 10, minRequests: 100, warnPct: 25, clearPct: 20, ignoreFrames: 2 },
  fixes: 3,
  evaluate(context) {
    const { derived, history, params } = context;
    const current = api(derived);
    if (!current?.traffic) return [];
    const window = history.slice(-params.windowFrames);
    if (window.length < params.windowFrames) return [];
    const requests = requestsIn(window);
    const pct = robustSharePct(window, 'api.rate.4xx', params.ignoreFrames);
    const threshold = holding(context, 'api.client_errors.high', 'traffic') ? Math.min(params.clearPct, params.warnPct) : params.warnPct;
    if (requests < params.minRequests || pct === null || pct < threshold) return [];
    return [
      {
        subject: 'traffic',
        severity: 'WARN',
        params: { pct: round(pct), threshold: params.warnPct, requests: Math.round(requests) },
        evidence: windowEvidence(window, requests, 'api.rate.4xx', current),
      },
    ];
  },
};

/** The 95th percentile stayed above the API's latency target for the whole window. */
export const apiLatencyHigh: RuleDefinition<{ windowFrames: number; critFactor: number; minRequests: number; critMinRequests: number; clearRatio: number }> = {
  key: 'api.latency.high',
  appliesTo: 'api',
  category: 'performance',
  defaults: { windowFrames: 10, critFactor: 2, minRequests: 100, critMinRequests: 200, clearRatio: 0.8 },
  fixes: 3,
  evaluate(context) {
    const { derived, history, params } = context;
    const current = api(derived);
    if (!current?.traffic) return [];
    const requests = requestsIn(history.slice(-params.windowFrames));
    if (requests < params.minRequests) return [];
    const lowest = sustainedMin(history, 'api.latency_p95', params.windowFrames);
    const threshold = holding(context, 'api.latency.high', 'latency') ? current.slo.latencyMs * params.clearRatio : current.slo.latencyMs;
    if (lowest === null || lowest <= threshold) return [];
    return [
      {
        subject: 'latency',
        severity: lowest >= current.slo.latencyMs * params.critFactor && requests >= params.critMinRequests ? 'CRIT' : 'WARN',
        params: { p95: Math.round(current.traffic.latency.p95 ?? lowest), threshold: current.slo.latencyMs, p50: Math.round(current.traffic.latency.p50 ?? 0) },
        evidence: { latency: current.traffic.latency },
      },
    ];
  },
};

/** The average latency above the target, for platforms that keep no percentiles: then most requests are slow, not only the tail. */
export const apiMeanLatencyHigh: RuleDefinition<{ windowFrames: number; critFactor: number; minRequests: number; critMinRequests: number }> = {
  key: 'api.mean_latency.high',
  appliesTo: 'api',
  category: 'performance',
  defaults: { windowFrames: 10, critFactor: 2, minRequests: 100, critMinRequests: 200 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current?.traffic || current.traffic.latency.p95 !== null) return [];
    const requests = requestsIn(history.slice(-params.windowFrames));
    const lowest = sustainedMin(history, 'api.latency_mean', params.windowFrames);
    if (requests < params.minRequests || lowest === null || lowest <= current.slo.latencyMs) return [];
    return [
      {
        subject: 'latency',
        severity: lowest >= current.slo.latencyMs * params.critFactor && requests >= params.critMinRequests ? 'CRIT' : 'WARN',
        params: { mean: Math.round(current.traffic.latency.mean ?? lowest), threshold: current.slo.latencyMs },
        evidence: { latency: current.traffic.latency },
      },
    ];
  },
};

/** Requests stopped after a period with traffic: a broken route, DNS or ingress, or callers that gave up. */
export const apiTrafficStopped: RuleDefinition<{ quietFrames: number; baselineFrames: number; minRate: number }> = {
  key: 'api.traffic.stopped',
  appliesTo: 'api',
  category: 'availability',
  defaults: { quietFrames: 20, baselineFrames: 40, minRate: 0.05 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current?.traffic || current.traffic.requestRate > 0) return [];
    const rates = lastValues(history, 'api.request_rate', params.quietFrames + params.baselineFrames);
    if (rates.length < params.quietFrames + params.baselineFrames) return [];
    const quiet = rates.slice(-params.quietFrames);
    const before = mean(rates.slice(0, params.baselineFrames)) ?? 0;
    if (quiet.some((value) => value > 0) || before < params.minRate) return [];
    const span = history.length >= params.quietFrames ? (history[history.length - 1].at - history[history.length - params.quietFrames].at) / 60_000 : 0;
    return [
      {
        subject: 'traffic',
        severity: 'WARN',
        params: { minutes: Math.max(1, Math.round(span)), before: round(before * 60) },
        evidence: { baselinePerSec: before },
      },
    ];
  },
};

/** Instances serve close to as many requests at once as they may: the next burst queues or is refused. */
export const apiConcurrencyHigh: RuleDefinition<{ warnPct: number; windowFrames: number }> = {
  key: 'api.concurrency.high',
  appliesTo: 'api',
  category: 'capacity',
  defaults: { warnPct: 80, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current || current.capacity.limit === null) return [];
    const lowest = sustainedMin(history, 'api.concurrency_pct', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    const max = current.platformInfo.maxInstances;
    const atMax = current.instances !== null && max !== null && max > 0 && current.instances >= max;
    return [
      {
        subject: 'capacity',
        severity: atMax ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), used: round(current.capacity.used ?? 0), limit: current.capacity.limit, instances: current.instances ?? '—', max: max ?? '—' },
        evidence: { capacity: current.capacity },
      },
    ];
  },
};

/** CPU only while a request is served, though the API also does NATS work after its answers. */
export const apiCpuThrottled: RuleDefinition<{ _: boolean }> = {
  key: 'api.cpu_throttled',
  appliesTo: 'api',
  category: 'performance',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = api(derived);
    if (!current || current.platformInfo.cpuThrottled !== true) return [];
    if (current.consumes.length === 0 && current.produces.length === 0) return [];
    return [{ subject: 'platform', severity: 'WARN', params: { streams: current.produces.length + current.consumes.length }, evidence: { platform: current.platform } }];
  },
};

export const apiPlatformUnreachable: RuleDefinition<{ _: boolean }> = {
  key: 'api.platform.unreachable',
  appliesTo: 'api',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_GAP,
  whenFailed: true,
  evaluate({ derived, error, reach }) {
    return platformGap(api(derived), error, reach);
  },
};

export const apiNotReady: RuleDefinition<{ forFrames: number }> = {
  key: 'api.not_ready',
  appliesTo: 'api',
  category: 'availability',
  defaults: { forFrames: 2 },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current || current.platformInfo.ready !== false) return [];
    const recent = lastValues(history, 'platform.ready', params.forFrames);
    if (recent.length < params.forFrames || recent.some((value) => value > 0)) return [];
    return [{ subject: 'platform', severity: 'CRIT', params: readinessReason(current.platformInfo), evidence: { revision: current.platformInfo.revision, note: current.platformInfo.note ?? null } }];
  },
};

export const apiMemoryHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'api.memory.high',
  appliesTo: 'api',
  category: 'performance',
  defaults: { warnPct: 85, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'platform.memory', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'platform',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), limit: current.platformInfo.memoryLimit ?? '—' },
        evidence: { memoryLimit: current.platformInfo.memoryLimit, instances: current.instances },
      },
    ];
  },
};

export const apiCpuHigh: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'api.cpu.high',
  appliesTo: 'api',
  category: 'performance',
  defaults: { warnPct: 85, critPct: 95, windowFrames: 6 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current) return [];
    const lowest = sustainedMin(history, 'platform.cpu', params.windowFrames);
    if (lowest === null || lowest < params.warnPct) return [];
    return [
      {
        subject: 'platform',
        severity: lowest >= params.critPct ? 'CRIT' : 'WARN',
        params: { pct: Math.round(lowest), limit: current.platformInfo.cpuLimit ?? '—', instances: current.instances ?? '—' },
        evidence: { cpuLimit: current.platformInfo.cpuLimit, p95: current.traffic?.latency.p95 ?? null },
      },
    ];
  },
};

export const apiRestarting: RuleDefinition<{ windowFrames: number; minRestarts: number; critRestarts: number }> = {
  key: 'api.restarts',
  appliesTo: 'api',
  category: 'availability',
  defaults: { windowFrames: 30, minRestarts: 2, critRestarts: 5 },
  fixes: 2,
  evaluate({ derived, history, params }) {
    const current = api(derived);
    if (!current) return [];
    const recent = lastValues(history, 'platform.restarts', params.windowFrames);
    if (recent.length < 2) return [];
    const count = recent[recent.length - 1] - recent[0];
    if (count < params.minRestarts) return [];
    return [
      {
        subject: 'platform',
        severity: count >= params.critRestarts ? 'CRIT' : 'WARN',
        params: { count, total: current.platformInfo.restarts ?? count },
        evidence: { restarts: recent },
      },
    ];
  },
};

export const apiRelationMissing: RuleDefinition<{ _: boolean }> = {
  key: 'api.relation.missing',
  appliesTo: 'api',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const current = api(derived);
    if (!current) return [];
    const hits: RuleHit[] = [];
    for (const item of current.consumes.filter((entry) => !entry.found && entry.mode === 'durable')) {
      hits.push({ subject: `relation:${item.relationId}`, severity: 'WARN', params: { target: `${item.stream}/${item.consumer}` }, evidence: { stream: item.stream, consumer: item.consumer } });
    }
    for (const item of current.produces.filter((entry) => !entry.found)) {
      hits.push({ subject: `relation:${item.relationId}`, severity: 'WARN', params: { target: item.stream }, evidence: { stream: item.stream } });
    }
    return hits;
  },
};

export const apiCertificate: RuleDefinition<{ warnDays: number; critDays: number }> = {
  key: 'api.cert_expiring',
  appliesTo: 'api',
  category: 'security',
  defaults: { warnDays: 21, critDays: 5 },
  fixes: 2,
  evaluate({ derived, params }) {
    const current = api(derived);
    const certificate = current?.health?.certificate;
    if (!current?.health || !certificate || certificate.daysLeft > params.warnDays) return [];
    return [
      {
        subject: 'certificate',
        severity: certificate.daysLeft <= params.critDays ? 'CRIT' : 'WARN',
        params: { target: current.health.target, days: certificate.daysLeft, expires: new Date(certificate.validTo).toISOString().slice(0, 10) },
        evidence: { subject: certificate.subject, issuer: certificate.issuer },
      },
    ];
  },
};

export const API_RULES = [
  apiDown,
  apiHealthSlow,
  apiHealthFailing,
  apiErrorsHigh,
  apiClientErrorsHigh,
  apiLatencyHigh,
  apiMeanLatencyHigh,
  apiTrafficStopped,
  apiConcurrencyHigh,
  apiCpuThrottled,
  apiPlatformUnreachable,
  apiNotReady,
  apiMemoryHigh,
  apiCpuHigh,
  apiRestarting,
  apiRelationMissing,
  apiCertificate,
];
