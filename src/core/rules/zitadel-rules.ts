import { CONFIRM_GAP, CONFIRM_STATE } from '../insights/confirm';
import { accessGap, classifyFailure, failureParams, targetSide } from '../insights/reach';
import type { ZitadelDerived } from '../zitadel/derive';
import { zitadelAdvice } from '../zitadel/derive';
import { downRule, unreadableRule } from './failure';
import { hostMemoryRule, notReadyRule, requestWindow, restartsRule } from './hosted-rules';
import type { HistoryFrame, RuleDefinition } from './types';
import { holding, lastValues, sustainedMin } from './types';

function zitadel(derived: unknown): ZitadelDerived | null {
  return derived && (derived as { kind?: string }).kind === 'zitadel' ? (derived as ZitadelDerived) : null;
}

function round(value: number, digits = 1): number {
  return Number(value.toFixed(digits));
}

function sumSince(history: readonly HistoryFrame[], key: string, since: number): number {
  return history.reduce((total, frame) => total + (frame.at >= since ? (frame.values[key] ?? 0) : 0), 0);
}

export const zitadelDown = downRule('zitadel', 3, ({ derived, reach }) => {
  const current = zitadel(derived);
  if (!current || current.up || reach?.outage) return [];
  const failure = classifyFailure(current.error, current.statusCode) ?? 'other';
  if (!targetSide(failure)) return [];
  return [{ subject: 'server', severity: 'CRIT', params: failureParams(current.error ?? '—', failure, reach), evidence: { statusCode: current.statusCode, error: current.error } }];
});

export const zitadelUnreadable = unreadableRule('zitadel', 2);

export const zitadelDiscovery: RuleDefinition<{ _: boolean }> = {
  key: 'zitadel.discovery.failing',
  appliesTo: 'zitadel',
  category: 'configuration',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, reach }) {
    const current = zitadel(derived);
    if (!current || current.up || reach?.outage) return [];
    const failure = classifyFailure(current.error, current.statusCode) ?? 'other';
    if (targetSide(failure) || accessGap(failure)) return [];
    return [{ subject: 'discovery', severity: 'WARN', params: { ...failureParams(current.error ?? '—', failure, reach), url: current.url }, evidence: { statusCode: current.statusCode, error: current.error } }];
  },
};

export const zitadelReady: RuleDefinition<{ _: boolean }> = {
  key: 'zitadel.ready.failing',
  appliesTo: 'zitadel',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = zitadel(derived);
    return current && current.up && current.ready === false ? [{ subject: 'ready', severity: 'WARN', params: { error: current.error ?? '—' }, evidence: { error: current.error, statusCode: current.statusCode } }] : [];
  },
};

export const zitadelApi: RuleDefinition<{ _: boolean }> = {
  key: 'zitadel.api.unreadable',
  appliesTo: 'zitadel',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_GAP,
  evaluate({ derived, reach }) {
    const current = zitadel(derived);
    if (!current || !current.access.token || reach?.outage) return [];
    const problem = current.access.error ?? current.access.parts[0]?.error ?? null;
    if (problem === null) return [];
    const parts = [...new Set(current.access.parts.map((item) => item.part))];
    return [{ subject: 'api', severity: 'WARN', params: { ...failureParams(problem, classifyFailure(problem) ?? 'other', reach), parts: parts.join(', ') || '—' }, evidence: { parts: current.access.parts } }];
  },
};

export const zitadelErrors: RuleDefinition<{ windowFrames: number; minRequests: number; warnPct: number; critPct: number; clearRatio: number }> = {
  key: 'zitadel.errors.high',
  appliesTo: 'zitadel',
  category: 'availability',
  defaults: { windowFrames: 10, minRequests: 50, warnPct: 2, critPct: 10, clearRatio: 0.8 },
  fixes: 3,
  evaluate(context) {
    const current = zitadel(context.derived);
    const { params } = context;
    const window = requestWindow(context.history, params.windowFrames, 'zt.request_rate', 'zt.error_pct');
    if (!current || !window || window.requests < params.minRequests) return [];
    const threshold = holding(context, 'zitadel.errors.high', 'traffic') ? params.warnPct * params.clearRatio : params.warnPct;
    if (window.pct < threshold) return [];
    return [{ subject: 'traffic', severity: window.pct >= params.critPct ? 'CRIT' : 'WARN', params: { pct: round(window.pct), threshold: params.warnPct, requests: Math.round(window.requests) }, evidence: { window, traffic: current.traffic } }];
  },
};

export const zitadelLatency: RuleDefinition<{ windowFrames: number; warnMs: number; critMs: number }> = {
  key: 'zitadel.latency.high',
  appliesTo: 'zitadel',
  category: 'performance',
  defaults: { windowFrames: 6, warnMs: 2000, critMs: 8000 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = zitadel(derived);
    if (!current) return [];
    const served = sustainedMin(history, 'zt.request_p95_ms', params.windowFrames);
    const seen = sustainedMin(history, 'zt.latency_ms', params.windowFrames);
    const lowest = served ?? seen;
    if (lowest === null || lowest < params.warnMs) return [];
    return [{ subject: 'latency', severity: lowest >= params.critMs ? 'CRIT' : 'WARN', params: { latency: Math.round(lowest), threshold: params.warnMs, source: `msg:rule.zitadel.latency.high.source.${served === null ? 'check' : 'requests'}` }, evidence: { traffic: current.traffic, rolling: current.rolling } }];
  },
};

export const zitadelPool: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'zitadel.pool.exhausted',
  appliesTo: 'zitadel',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = zitadel(derived);
    const lowest = sustainedMin(history, 'zt.pool_pct', params.windowFrames);
    if (!current || lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'pool', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), used: current.pool.used ?? '—', max: current.pool.max ?? '—' }, evidence: { pool: current.pool } }];
  },
};

export const zitadelBehind: RuleDefinition<{ warnSec: number; critSec: number; readings: number }> = {
  key: 'zitadel.projections.behind',
  appliesTo: 'zitadel',
  category: 'performance',
  defaults: { warnSec: 60, critSec: 600, readings: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = zitadel(derived);
    const recent = lastValues(history.slice(-60), 'zt.projection_lag_sec', params.readings);
    if (!current || recent.length < params.readings) return [];
    const lowest = Math.min(...recent);
    if (lowest < params.warnSec) return [];
    return [{ subject: 'projections', severity: lowest >= params.critSec ? 'CRIT' : 'WARN', params: { lag: Math.round(recent[recent.length - 1]), threshold: params.warnSec, projection: current.projections.slowest ?? '—' }, evidence: { recent, projections: current.projections.items.filter((item) => item.lagSec !== null).slice(0, 10) } }];
  },
};

export const zitadelFailedEvents: RuleDefinition<{ minEvents: number; skippedAt: number }> = {
  key: 'zitadel.projections.failed',
  appliesTo: 'zitadel',
  category: 'durability',
  defaults: { minEvents: 1, skippedAt: 5 },
  fixes: 3,
  evaluate({ derived, params }) {
    const current = zitadel(derived);
    if (!current || (current.projections.failed ?? 0) < params.minEvents) return [];
    const failures = current.projections.failures;
    const skipped = failures.filter((failure) => failure.count >= params.skippedAt).length;
    const [latest] = failures;
    return [{ subject: 'failed', severity: 'WARN', params: { count: current.projections.failed ?? failures.length, skipped, projection: latest?.name ?? '—', error: (latest?.message ?? '—').split('\n')[0].slice(0, 200) || '—' }, evidence: { failures: failures.slice(0, 10) } }];
  },
};

export const zitadelLoginFailures: RuleDefinition<{ windowMin: number; minFailed: number; warnPct: number; critFailed: number }> = {
  key: 'zitadel.logins.failing',
  appliesTo: 'zitadel',
  category: 'security',
  defaults: { windowMin: 15, minFailed: 20, warnPct: 50, critFailed: 200 },
  fixes: 4,
  evaluate({ derived, history, now, params }) {
    const current = zitadel(derived);
    if (!current?.events) return [];
    const since = now - params.windowMin * 60_000;
    const failed = sumSince(history, 'zt.logins_failed', since);
    const ok = sumSince(history, 'zt.logins', since);
    const pct = failed + ok > 0 ? (failed / (failed + ok)) * 100 : 0;
    if (failed < params.minFailed || pct < params.warnPct) return [];
    return [{ subject: 'logins', severity: failed >= params.critFailed ? 'CRIT' : 'WARN', params: { failed, ok, pct: Math.round(pct), minutes: params.windowMin }, evidence: { failed, ok, locked: sumSince(history, 'zt.locked', since) } }];
  },
};

export const zitadelPrivileges: RuleDefinition<{ windowMin: number }> = {
  key: 'zitadel.roles.changed',
  appliesTo: 'zitadel',
  category: 'security',
  defaults: { windowMin: 30 },
  fixes: 2,
  evaluate({ derived, history, now, params }) {
    const current = zitadel(derived);
    if (!current?.events) return [];
    const since = now - params.windowMin * 60_000;
    const roles = sumSince(history, 'zt.role_changes', since);
    const credentials = sumSince(history, 'zt.credentials', since);
    if (!roles) return [];
    return [{ subject: 'roles', severity: 'INFO', params: { roles, credentials, minutes: params.windowMin }, evidence: { roles, credentials } }];
  },
};

export const zitadelPolicies: RuleDefinition<{ _: boolean }> = {
  key: 'zitadel.policies.weak',
  appliesTo: 'zitadel',
  category: 'security',
  defaults: { _: true },
  fixes: 3,
  evaluate({ derived }) {
    const current = zitadel(derived);
    if (!current) return [];
    const advice = zitadelAdvice(current);
    if (!advice.length) return [];
    return [{ subject: 'policies', severity: 'INFO', params: { count: advice.length, first: `msg:zitadel.advice.${advice[0].id}.title` }, evidence: { advice } }];
  },
};

export const ZITADEL_RULES = [
  zitadelDown,
  zitadelUnreadable,
  zitadelDiscovery,
  zitadelReady,
  zitadelApi,
  zitadelErrors,
  zitadelLatency,
  zitadelPool,
  zitadelBehind,
  zitadelFailedEvents,
  zitadelLoginFailures,
  zitadelPrivileges,
  zitadelPolicies,
  notReadyRule('zitadel'),
  restartsRule('zitadel'),
  hostMemoryRule('zitadel'),
];
