import { CONFIRM_GAP, CONFIRM_INTERMITTENT, CONFIRM_STATE } from '../insights/confirm';
import { accessGap, classifyFailure, failureParams, targetSide } from '../insights/reach';
import type { ProxyDerived } from '../proxies/derive';
import { downPools } from '../proxies/derive';
import { downRule, unreadableRule } from './failure';
import { hostMemoryRule, notReadyRule, requestWindow, restartsRule } from './hosted-rules';
import type { RuleDefinition } from './types';
import { holding, lastValues, sustainedMin } from './types';

function proxy(derived: unknown): ProxyDerived | null {
  return derived && (derived as { kind?: string }).kind === 'proxy' ? (derived as ProxyDerived) : null;
}

function round(value: number, digits = 1): number {
  return Number(value.toFixed(digits));
}

export const proxyDown = downRule('proxy', 3, ({ derived }) => {
  const current = proxy(derived);
  if (!current?.platformInfo?.reachable || current.platformInfo.instances !== 0) return [];
  return [{ subject: 'server', severity: 'CRIT', params: { cause: 'msg:rule.proxy.down.stopped', error: '0' }, evidence: { platform: current.platformInfo } }];
});

export const proxyUnreadable = unreadableRule('proxy', 2);

export const proxyStatus: RuleDefinition<{ _: boolean }> = {
  key: 'proxy.status.unreadable',
  appliesTo: 'proxy',
  category: 'monitoring',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_GAP,
  evaluate({ derived, reach }) {
    const current = proxy(derived);
    if (!current || !current.status.configured || current.status.reachable || reach?.outage) return [];
    const failure = classifyFailure(current.status.error) ?? 'other';
    if (accessGap(failure)) return [];
    return [{ subject: 'status', severity: 'WARN', params: failureParams(current.status.error ?? '—', failure, reach), evidence: { error: current.status.error, failure, engine: current.engine } }];
  },
};

export const proxyErrors: RuleDefinition<{ windowFrames: number; minRequests: number; minFailed: number; critFactor: number; critMinRequests: number; clearRatio: number }> = {
  key: 'proxy.errors.high',
  appliesTo: 'proxy',
  category: 'availability',
  defaults: { windowFrames: 10, minRequests: 20, minFailed: 5, critFactor: 5, critMinRequests: 100, clearRatio: 0.8 },
  fixes: 3,
  evaluate(context) {
    const current = proxy(context.derived);
    const { params } = context;
    const window = requestWindow(context.history, params.windowFrames, 'px.request_rate', 'px.error_pct');
    if (!current || !window) return [];
    const held = holding(context, 'proxy.errors.high', 'traffic');
    const threshold = held ? current.slo.errorPct * params.clearRatio : current.slo.errorPct;
    if (window.requests < params.minRequests || window.pct < threshold || window.failed < (held ? 1 : params.minFailed)) return [];
    return [
      {
        subject: 'traffic',
        severity: window.pct >= current.slo.errorPct * params.critFactor && window.requests >= params.critMinRequests ? 'CRIT' : 'WARN',
        params: { pct: round(window.pct), threshold: current.slo.errorPct, requests: Math.round(window.requests), minutes: window.minutes },
        evidence: { window, byClass: current.traffic.byClass, source: current.traffic.classSource, routes: current.routes.filter((route) => (route.errorShare ?? 0) > 0).slice(0, 5).map((route) => ({ name: route.name, errorPct: round((route.errorShare ?? 0) * 100) })) },
      },
    ];
  },
};

export const proxyClientErrors: RuleDefinition<{ windowFrames: number; minRequests: number; warnPct: number; clearPct: number }> = {
  key: 'proxy.client_errors.high',
  appliesTo: 'proxy',
  category: 'availability',
  defaults: { windowFrames: 10, minRequests: 200, warnPct: 40, clearPct: 30 },
  fixes: 3,
  evaluate(context) {
    const current = proxy(context.derived);
    const { params } = context;
    const window = requestWindow(context.history, params.windowFrames, 'px.request_rate', 'px.client_error_pct');
    if (!current || !window || window.requests < params.minRequests) return [];
    const threshold = holding(context, 'proxy.client_errors.high', 'traffic') ? Math.min(params.clearPct, params.warnPct) : params.warnPct;
    if (window.pct < threshold) return [];
    return [{ subject: 'traffic', severity: 'WARN', params: { pct: round(window.pct), threshold: params.warnPct, requests: Math.round(window.requests), minutes: window.minutes }, evidence: { window, byClass: current.traffic.byClass, clients: current.traffic.clients } }];
  },
};

export const proxyLatency: RuleDefinition<{ windowFrames: number; critFactor: number; minRequests: number; clearRatio: number }> = {
  key: 'proxy.latency.high',
  appliesTo: 'proxy',
  category: 'performance',
  defaults: { windowFrames: 10, critFactor: 3, minRequests: 100, clearRatio: 0.8 },
  fixes: 3,
  evaluate(context) {
    const current = proxy(context.derived);
    const { params, history } = context;
    const lowest = sustainedMin(history, 'px.latency_p95', params.windowFrames);
    const window = requestWindow(history, params.windowFrames, 'px.request_rate', 'px.latency_p95');
    if (!current || lowest === null || !window || window.requests < params.minRequests) return [];
    const threshold = holding(context, 'proxy.latency.high', 'latency') ? current.slo.latencyMs * params.clearRatio : current.slo.latencyMs;
    if (lowest <= threshold) return [];
    return [{ subject: 'latency', severity: lowest >= current.slo.latencyMs * params.critFactor ? 'CRIT' : 'WARN', params: { p95: Math.round(current.traffic.latency.p95 ?? lowest), threshold: current.slo.latencyMs }, evidence: { latency: current.traffic.latency, source: current.traffic.latencySource } }];
  },
};

export const proxyBackends: RuleDefinition<{ _: boolean }> = {
  key: 'proxy.backends.down',
  appliesTo: 'proxy',
  category: 'availability',
  defaults: { _: true },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = proxy(derived);
    if (!current) return [];
    return downPools(current).map((pool) => ({
      subject: `pool:${pool.pool}`,
      severity: pool.down.length >= pool.total ? ('CRIT' as const) : ('WARN' as const),
      params: { pool: pool.pool, down: pool.down.length, total: pool.total, servers: pool.down.slice(0, 5).join(', ') },
      evidence: { pool: pool.pool, down: pool.down, total: pool.total },
    }));
  },
};

export const proxyConnections: RuleDefinition<{ warnPct: number; critPct: number; windowFrames: number }> = {
  key: 'proxy.connections.high',
  appliesTo: 'proxy',
  category: 'capacity',
  defaults: { warnPct: 80, critPct: 95, windowFrames: 5 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = proxy(derived);
    const lowest = sustainedMin(history, 'px.connections_pct', params.windowFrames);
    if (!current || lowest === null || lowest < params.warnPct) return [];
    return [{ subject: 'connections', severity: lowest >= params.critPct ? 'CRIT' : 'WARN', params: { pct: Math.round(lowest), active: current.connections.active ?? '—', limit: current.connections.limit ?? '—' }, evidence: { connections: current.connections } }];
  },
};

export const proxyDropped: RuleDefinition<{ windowFrames: number; minFrames: number }> = {
  key: 'proxy.connections.dropped',
  appliesTo: 'proxy',
  category: 'capacity',
  defaults: { windowFrames: 10, minFrames: 3 },
  fixes: 3,
  evaluate({ derived, history, params }) {
    const current = proxy(derived);
    const recent = lastValues(history, 'px.dropped_rate', params.windowFrames).filter((value) => value > 0);
    if (!current || recent.length < params.minFrames) return [];
    return [{ subject: 'connections', severity: 'WARN', params: { rate: round(Math.max(...recent), 2), frames: recent.length }, evidence: { dropped: recent, connections: current.connections } }];
  },
};

export const proxyConfig: RuleDefinition<{ _: boolean }> = {
  key: 'proxy.config.failed',
  appliesTo: 'proxy',
  category: 'configuration',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const current = proxy(derived);
    return current?.configOk === false ? [{ subject: 'config', severity: 'WARN', params: { engine: `msg:proxy.engine.${current.engine}` }, evidence: { engine: current.engine, version: current.version } }] : [];
  },
};

export const proxySiteDown: RuleDefinition<{ failures: number }> = {
  key: 'proxy.site.down',
  appliesTo: 'proxy',
  category: 'availability',
  defaults: { failures: 2 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, history, params, reach }) {
    const current = proxy(derived);
    if (!current || reach?.outage) return [];
    return current.sites.flatMap((site) => {
      if (site.up) return [];
      const failure = classifyFailure(site.error, site.statusCode) ?? 'other';
      if (!targetSide(failure) && failure !== 'http' && failure !== 'tls' && failure !== 'auth') return [];
      const recent = lastValues(history, `px.site.${site.url}.up`, params.failures);
      if (recent.length < params.failures || recent.some((value) => value !== 0)) return [];
      return [{ subject: `site:${site.url}`, severity: 'CRIT' as const, params: { site: site.url, ...failureParams(site.error ?? '—', failure, reach), failures: params.failures }, evidence: { statusCode: site.statusCode, error: site.error, failure } }];
    });
  },
};

export const proxySiteSlow: RuleDefinition<{ windowFrames: number }> = {
  key: 'proxy.site.slow',
  appliesTo: 'proxy',
  category: 'performance',
  defaults: { windowFrames: 5 },
  fixes: 2,
  confirm: CONFIRM_INTERMITTENT,
  evaluate({ derived, history, params }) {
    const current = proxy(derived);
    if (!current) return [];
    return current.sites.flatMap((site) => {
      const lowest = sustainedMin(history, `px.site.${site.url}.latency_ms`, params.windowFrames);
      if (!site.slow || lowest === null || lowest <= current.slo.latencyMs) return [];
      return [{ subject: `site:${site.url}`, severity: 'WARN' as const, params: { site: site.url, latency: Math.round(site.latencyMs ?? lowest), threshold: current.slo.latencyMs }, evidence: { latencyMs: site.latencyMs, lowest } }];
    });
  },
};

export const proxyCertificate: RuleDefinition<{ warnDays: number; critDays: number }> = {
  key: 'proxy.cert_expiring',
  appliesTo: 'proxy',
  category: 'security',
  defaults: { warnDays: 21, critDays: 5 },
  fixes: 2,
  evaluate({ derived, params }) {
    const current = proxy(derived);
    if (!current) return [];
    const checked = new Set(current.sites.map((site) => new URL(site.url).hostname));
    return current.certificates
      .filter((item) => item.daysLeft <= params.warnDays && !checked.has(item.name))
      .slice(0, 20)
      .map((item) => ({ subject: `certificate:${item.name}`, severity: item.daysLeft <= params.critDays ? ('CRIT' as const) : ('WARN' as const), params: { name: item.name, days: item.daysLeft, expires: new Date(item.validTo).toISOString().slice(0, 10) }, evidence: { ...item } }));
  },
};

export const PROXY_RULES = [
  proxyDown,
  proxyUnreadable,
  proxyStatus,
  proxySiteDown,
  proxySiteSlow,
  proxyBackends,
  proxyErrors,
  proxyClientErrors,
  proxyLatency,
  proxyConnections,
  proxyDropped,
  proxyConfig,
  proxyCertificate,
  notReadyRule('proxy'),
  restartsRule('proxy'),
  hostMemoryRule('proxy'),
];
