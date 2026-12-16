import type { LoadStage } from '@/core/agent/sandbox';
import { statusMatches } from '@/core/endpoints/derive';
import type { LoadSummary } from '@/core/planning/loadtest';
import type { LoadPoint, LoadSettings, LoadType, TestEndReason, TestVerdict } from './model';

export const BREACH_WINDOW_SEC = 10;
export const BREACH_MIN_REQUESTS = 20;

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function loadStages(type: LoadType, load: LoadSettings): LoadStage[] {
  const rps = load.rps;
  switch (type) {
    case 'load':
    case 'soak': {
      const stages: LoadStage[] = [];
      let at = 0;
      if (load.rampSec > 0) {
        stages.push({ fromSec: 0, toSec: load.rampSec, fromRps: 0, toRps: rps });
        at = load.rampSec;
      }
      stages.push({ fromSec: at, toSec: at + load.durationSec, fromRps: rps, toRps: rps });
      return stages;
    }
    case 'spike': {
      const total = Math.max(load.durationSec, load.spikeSec + 10);
      const before = Math.max(5, Math.floor((total - load.spikeSec) / 2));
      const after = Math.max(5, total - load.spikeSec - before);
      return [
        { fromSec: 0, toSec: before, fromRps: rps, toRps: rps },
        { fromSec: before, toSec: before + load.spikeSec, fromRps: load.spikeRps, toRps: load.spikeRps },
        { fromSec: before + load.spikeSec, toSec: before + load.spikeSec + after, fromRps: rps, toRps: rps },
      ];
    }
    case 'stress': {
      const count = Math.max(1, Math.min(40, Math.ceil(rps / load.stepRps)));
      return Array.from({ length: count }, (_, index) => {
        const level = round(Math.min(rps, load.stepRps * (index + 1)));
        return { fromSec: index * load.stepSec, toSec: (index + 1) * load.stepSec, fromRps: level, toRps: level };
      });
    }
  }
}

export function capStages(stages: LoadStage[], caps: { maxRps: number; maxDurationSec: number }): LoadStage[] {
  const out: LoadStage[] = [];
  for (const stage of stages) {
    if (stage.fromSec >= caps.maxDurationSec) break;
    const toSec = Math.min(stage.toSec, caps.maxDurationSec);
    const span = stage.toSec - stage.fromSec;
    const endRps = span > 0 ? stage.fromRps + ((stage.toRps - stage.fromRps) * (toSec - stage.fromSec)) / span : stage.toRps;
    out.push({ fromSec: stage.fromSec, toSec, fromRps: round(Math.min(stage.fromRps, caps.maxRps)), toRps: round(Math.min(endRps, caps.maxRps)) });
  }
  return out;
}

export function stagesDuration(stages: LoadStage[]): number {
  return stages.length ? stages[stages.length - 1].toSec : 0;
}

export function rateAt(stages: LoadStage[], second: number): number {
  for (const stage of stages) {
    if (second < stage.fromSec || second >= stage.toSec) continue;
    const span = stage.toSec - stage.fromSec;
    return span > 0 ? stage.fromRps + ((stage.toRps - stage.fromRps) * (second - stage.fromSec)) / span : stage.toRps;
  }
  return 0;
}

export function plannedRequests(stages: LoadStage[]): number {
  return Math.round(stages.reduce((total, stage) => total + ((stage.fromRps + stage.toRps) / 2) * (stage.toSec - stage.fromSec), 0));
}

export function peakRate(stages: LoadStage[]): number {
  return stages.reduce((top, stage) => Math.max(top, stage.fromRps, stage.toRps), 0);
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[rank];
}

export function pointOf(at: number, latencies: number[], ok: number, failed: number): LoadPoint {
  const sorted = [...latencies].sort((a, b) => a - b);
  const pick = (p: number) => {
    const value = percentile(sorted, p);
    return value === null ? null : Math.round(value * 10) / 10;
  };
  return { at, sent: ok + failed, ok, failed, p50: pick(50), p95: pick(95), p99: pick(99) };
}

export function breach(points: LoadPoint[], rails: { abortErrorPct: number; abortP95Ms: number }, windowSec = BREACH_WINDOW_SEC, minRequests = BREACH_MIN_REQUESTS): 'error-rate' | 'latency' | null {
  const window = points.slice(-windowSec);
  const sent = window.reduce((total, point) => total + point.sent, 0);
  if (sent < minRequests) return null;
  const failed = window.reduce((total, point) => total + point.failed, 0);
  if ((failed / sent) * 100 > rails.abortErrorPct) return 'error-rate';
  const timed = window.filter((point) => point.p95 !== null && point.sent > 0);
  const weight = timed.reduce((total, point) => total + point.sent, 0);
  if (weight >= minRequests) {
    const p95 = timed.reduce((total, point) => total + (point.p95 ?? 0) * point.sent, 0) / weight;
    if (p95 > rails.abortP95Ms) return 'latency';
  }
  return null;
}

export interface LoadTotals {
  requests: number;
  ok: number;
  failed: number;
  errorPct: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  durationSec: number;
  meanRps: number | null;
  peakRps: number | null;
}

function weighted(points: LoadPoint[], pick: (point: LoadPoint) => number | null): number | null {
  const usable = points.filter((point) => pick(point) !== null && point.sent > 0);
  const weight = usable.reduce((total, point) => total + point.sent, 0);
  if (!weight) return null;
  return Math.round((usable.reduce((total, point) => total + (pick(point) ?? 0) * point.sent, 0) / weight) * 10) / 10;
}

export function loadTotals(points: LoadPoint[]): LoadTotals {
  const requests = points.reduce((total, point) => total + point.sent, 0);
  const failed = points.reduce((total, point) => total + point.failed, 0);
  const durationSec = points.length;
  let peak: number | null = null;
  for (let index = 0; index + 3 <= points.length; index += 1) {
    const value = points.slice(index, index + 3).reduce((total, point) => total + point.sent, 0) / 3;
    if (peak === null || value > peak) peak = value;
  }
  if (peak === null && points.length) peak = Math.max(...points.map((point) => point.sent));
  const maxima = points.map((point) => point.p99).filter((value): value is number => value !== null);
  return {
    requests,
    ok: requests - failed,
    failed,
    errorPct: requests ? Math.round((failed / requests) * 10_000) / 100 : null,
    p50: weighted(points, (point) => point.p50),
    p95: weighted(points, (point) => point.p95),
    p99: weighted(points, (point) => point.p99),
    max: maxima.length ? Math.max(...maxima) : null,
    durationSec,
    meanRps: durationSec ? Math.round((requests / durationSec) * 100) / 100 : null,
    peakRps: peak === null ? null : Math.round(peak * 100) / 100,
  };
}

export function breakingRate(points: LoadPoint[], thresholds: LoadSettings['thresholds'], windowSec = 5): number | null {
  for (let index = 0; index + windowSec <= points.length; index += 1) {
    const window = points.slice(index, index + windowSec);
    const sent = window.reduce((total, point) => total + point.sent, 0);
    if (sent < BREACH_MIN_REQUESTS) continue;
    const failed = window.reduce((total, point) => total + point.failed, 0);
    const p95 = weighted(window, (point) => point.p95);
    const errors = thresholds.errorPct !== null && (failed / sent) * 100 > thresholds.errorPct;
    const slow = thresholds.p95Ms !== null && p95 !== null && p95 > thresholds.p95Ms;
    if (errors || slow) return Math.max(...window.map((point) => point.sent));
  }
  return null;
}

export function loadVerdict(points: LoadPoint[], thresholds: LoadSettings['thresholds'], reason: TestEndReason): { verdict: TestVerdict; broken: ('p95' | 'errors')[] } {
  if (reason === 'stopped' || reason === 'error-rate' || reason === 'latency') return { verdict: 'aborted', broken: [] };
  const totals = loadTotals(points);
  if (!totals.requests || reason === 'error' || reason === 'interrupted' || reason === 'agent' || reason === 'not-ready') return { verdict: 'inconclusive', broken: [] };
  const broken: ('p95' | 'errors')[] = [];
  if (thresholds.p95Ms !== null && totals.p95 !== null && totals.p95 > thresholds.p95Ms) broken.push('p95');
  if (thresholds.errorPct !== null && totals.errorPct !== null && totals.errorPct > thresholds.errorPct) broken.push('errors');
  return { verdict: broken.length ? 'failed' : 'passed', broken };
}

export function loadSummaryOf(points: LoadPoint[], thresholds: LoadSettings['thresholds'], concurrency: number, endedAt: number): LoadSummary {
  const totals = loadTotals(points);
  const marks = [];
  if (thresholds.p95Ms !== null) marks.push({ metric: 'http_req_duration', expression: `p(95)<${thresholds.p95Ms}`, ok: totals.p95 === null || totals.p95 <= thresholds.p95Ms });
  if (thresholds.errorPct !== null) marks.push({ metric: 'http_req_failed', expression: `rate<${thresholds.errorPct / 100}`, ok: totals.errorPct === null || totals.errorPct <= thresholds.errorPct });
  return {
    format: 'wizmoni',
    k6Version: null,
    script: null,
    durationSec: totals.durationSec,
    endedAt,
    requests: totals.requests,
    requestRate: totals.meanRps,
    iterations: null,
    iterationRate: null,
    failedShare: totals.requests ? totals.failed / totals.requests : null,
    latencyMs: { avg: null, med: totals.p50, p90: null, p95: totals.p95, p99: totals.p99, max: totals.max },
    vusMax: concurrency,
    checks: null,
    thresholds: marks,
    received: null,
    sent: null,
  };
}

export interface LoadDeps {
  now(): number;
  sleep(ms: number): Promise<void>;
  send(): Promise<{ status: number; ms: number }>;
  signal: AbortSignal;
}

export interface LoadOptions {
  stages: LoadStage[];
  concurrency: number;
  expected: string;
  rails: { abortErrorPct: number; abortP95Ms: number };
  drainMs: number;
}

export interface LoadOutcome {
  reason: 'finished' | 'stopped' | 'error-rate' | 'latency';
  points: LoadPoint[];
  dropped: number;
}

export async function runLoad(options: LoadOptions, deps: LoadDeps, onPoint: (point: LoadPoint) => void): Promise<LoadOutcome> {
  const duration = stagesDuration(options.stages);
  const started = deps.now();
  const points: LoadPoint[] = [];
  const pending = new Set<Promise<void>>();
  let bucket = { latencies: [] as number[], ok: 0, failed: 0 };
  let inFlight = 0;
  let dropped = 0;
  let emitted = 0;
  let second = 0;
  let carry = 0;
  let due: number[] = [];
  let reason: LoadOutcome['reason'] | null = null;
  const schedule = (at: number): number[] => {
    const rate = rateAt(options.stages, at) + carry;
    const count = Math.floor(rate);
    carry = rate - count;
    return Array.from({ length: count }, (_, index) => at * 1000 + (index * 1000) / Math.max(1, count));
  };
  const fire = () => {
    if (inFlight >= options.concurrency) {
      dropped += 1;
      return;
    }
    inFlight += 1;
    const task: Promise<void> = deps
      .send()
      .then((answer) => {
        bucket.latencies.push(answer.ms);
        if (statusMatches(options.expected, answer.status)) bucket.ok += 1;
        else bucket.failed += 1;
      })
      .catch(() => {
        bucket.failed += 1;
      })
      .finally(() => {
        inFlight -= 1;
        pending.delete(task);
      });
    pending.add(task);
  };
  const flushPoint = (): 'error-rate' | 'latency' | null => {
    const point = pointOf(emitted, bucket.latencies, bucket.ok, bucket.failed);
    bucket = { latencies: [], ok: 0, failed: 0 };
    points.push(point);
    onPoint(point);
    emitted += 1;
    return breach(points, options.rails);
  };
  while (!reason) {
    if (deps.signal.aborted) {
      reason = 'stopped';
      break;
    }
    const elapsed = deps.now() - started;
    if (elapsed >= duration * 1000) break;
    while (second <= Math.floor(elapsed / 1000) && second < duration) {
      due = due.concat(schedule(second));
      second += 1;
    }
    while (due.length && due[0] <= elapsed) {
      due.shift();
      fire();
    }
    while (!reason && emitted + 1 <= Math.floor(elapsed / 1000)) reason = flushPoint();
    if (reason) break;
    const nextDue = due.length ? due[0] : second * 1000;
    await deps.sleep(Math.max(1, Math.min(nextDue, (emitted + 1) * 1000, duration * 1000) - (deps.now() - started)));
  }
  await Promise.race([Promise.allSettled([...pending]), deps.sleep(options.drainMs)]);
  if ((!reason || reason === 'stopped') && (bucket.ok + bucket.failed > 0 || (!reason && emitted < duration))) flushPoint();
  return { reason: reason ?? 'finished', points, dropped };
}
