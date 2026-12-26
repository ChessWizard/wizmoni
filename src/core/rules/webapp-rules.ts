import { CONFIRM_INTERMITTENT, CONFIRM_STATE } from '../insights/confirm';
import { classifyFailure, failureParams, targetSide } from '../insights/reach';
import type { WebReading, WebappDerived } from '../webapps/derive';
import { headerScore } from '../web/headers';
import type { RuleDefinition } from './types';
import { atLeast, lastValues, sustainedMin } from './types';

function webapp(derived: unknown): { current: WebappDerived; web: WebReading } | null {
  if (!derived || (derived as { kind?: string }).kind !== 'webapp') return null;
  const current = derived as WebappDerived;
  return current.web ? { current, web: current.web } : null;
}

export const webappPageDown: RuleDefinition<{ failures: number }> = {
  key: 'webapp.page.down',
  appliesTo: 'webapp',
  category: 'availability',
  defaults: { failures: 2 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, history, params, reach }) {
    const view = webapp(derived);
    if (!view || reach?.outage) return [];
    const homeIsHealth = view.current.health?.target === view.web.url;
    return view.web.pages.flatMap((page, index) => {
      if (page.up || (index === 0 && homeIsHealth)) return [];
      const failure = classifyFailure(page.error, page.statusCode) ?? 'other';
      if (!targetSide(failure) && failure !== 'http' && failure !== 'tls' && failure !== 'auth') return [];
      const recent = lastValues(history, `web.page.${page.path}.up`, params.failures);
      if (recent.length < params.failures || recent.some((value) => value !== 0)) return [];
      return [{ subject: `page:${page.path}`, severity: index === 0 ? ('CRIT' as const) : ('WARN' as const), params: { page: page.path, ...failureParams(page.error ?? '—', failure, reach), failures: params.failures }, evidence: { statusCode: page.statusCode, error: page.error, finalUrl: page.finalUrl } }];
    });
  },
};

export const webappPageSlow: RuleDefinition<{ windowFrames: number }> = {
  key: 'webapp.page.slow',
  appliesTo: 'webapp',
  category: 'performance',
  defaults: { windowFrames: 5 },
  fixes: 3,
  confirm: CONFIRM_INTERMITTENT,
  evaluate({ derived, history, params }) {
    const view = webapp(derived);
    if (!view) return [];
    return view.web.pages.flatMap((page) => {
      const lowest = sustainedMin(history, `web.page.${page.path}.latency_ms`, params.windowFrames);
      if (!page.slow || lowest === null || lowest <= view.web.slowMs) return [];
      return [{ subject: `page:${page.path}`, severity: 'WARN' as const, params: { page: page.path, latency: Math.round(page.latencyMs ?? lowest), threshold: view.web.slowMs }, evidence: { latencyMs: page.latencyMs, lowest, kb: page.kb } }];
    });
  },
};

export const webappAssetsBroken: RuleDefinition<{ minBroken: number }> = {
  key: 'webapp.assets.broken',
  appliesTo: 'webapp',
  category: 'availability',
  defaults: { minBroken: 1 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, params, reach }) {
    const assets = webapp(derived)?.web.assets;
    if (!assets || reach?.outage || assets.broken.length < params.minBroken) return [];
    const [first] = assets.broken;
    return [{ subject: 'assets', severity: 'WARN', params: { count: assets.broken.length, checked: assets.checked, example: first.url, status: first.statusCode ?? '—' }, evidence: { broken: assets.broken } }];
  },
};

export const webappAssetsHeavy: RuleDefinition<{ overPct: number }> = {
  key: 'webapp.assets.heavy',
  appliesTo: 'webapp',
  category: 'performance',
  defaults: { overPct: 0 },
  fixes: 3,
  evaluate({ derived, params }) {
    const view = webapp(derived);
    const assets = view?.web.assets;
    if (!view || !assets) return [];
    const kb = assets.scriptKb + assets.styleKb;
    const budget = view.web.budgetKb;
    if (kb <= budget * (1 + params.overPct / 100)) return [];
    return [{ subject: 'assets', severity: kb >= budget * 2 ? 'WARN' : 'INFO', params: { kb: Math.round(kb), budget, scripts: Math.round(assets.scriptKb), styles: Math.round(assets.styleKb) }, evidence: { assets: { scriptKb: assets.scriptKb, styleKb: assets.styleKb, imageKb: assets.imageKb, checked: assets.checked, skipped: assets.skipped } } }];
  },
};

export const webappUncompressed: RuleDefinition<{ minKb: number }> = {
  key: 'webapp.assets.uncompressed',
  appliesTo: 'webapp',
  category: 'performance',
  defaults: { minKb: 10 },
  fixes: 2,
  evaluate({ derived, params }) {
    const view = webapp(derived);
    if (!view) return [];
    const files = view.web.assets?.uncompressed ?? 0;
    const pages = view.web.pages.filter((page) => page.up && !page.compressed && (page.kb ?? 0) >= params.minKb).length;
    if (!files && !pages) return [];
    return [{ subject: 'assets', severity: 'INFO', params: { files, pages }, evidence: { files, pages: view.web.pages.filter((page) => page.up && !page.compressed).map((page) => page.path) } }];
  },
};

export const webappHeaders: RuleDefinition<{ maxMissing: number }> = {
  key: 'webapp.headers.missing',
  appliesTo: 'webapp',
  category: 'security',
  defaults: { maxMissing: 0 },
  fixes: 3,
  confirm: CONFIRM_STATE,
  evaluate({ derived, params }) {
    const view = webapp(derived);
    if (!view || !view.web.headers.length) return [];
    const score = headerScore(view.web.headers);
    const serious = score.problems.filter((check) => atLeast(check.severity, 'WARN'));
    if (serious.length <= params.maxMissing) return [];
    return [{ subject: 'headers', severity: 'INFO', params: { count: serious.length, total: score.total, headers: serious.map((check) => HEADER_NAMES[check.id] ?? check.id).join(', ') }, evidence: { problems: score.problems.map((check) => ({ id: check.id, state: check.state, detail: check.detail })) } }];
  },
};

export const HEADER_NAMES: Record<string, string> = {
  hsts: 'Strict-Transport-Security',
  csp: 'Content-Security-Policy',
  nosniff: 'X-Content-Type-Options',
  frame: 'X-Frame-Options',
  referrer: 'Referrer-Policy',
  permissions: 'Permissions-Policy',
  cookies: 'Set-Cookie',
  cors: 'Access-Control-Allow-Origin',
  server: 'Server',
  poweredBy: 'X-Powered-By',
};

export const webappSourceMaps: RuleDefinition<{ _: boolean }> = {
  key: 'webapp.source_maps.public',
  appliesTo: 'webapp',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  evaluate({ derived }) {
    const maps = webapp(derived)?.web.assets?.sourceMaps ?? [];
    return maps.length ? [{ subject: 'assets', severity: 'WARN', params: { count: maps.length, example: maps[0] }, evidence: { files: maps } }] : [];
  },
};

export const webappDevelopment: RuleDefinition<{ _: boolean }> = {
  key: 'webapp.development_build',
  appliesTo: 'webapp',
  category: 'security',
  defaults: { _: true },
  fixes: 2,
  confirm: CONFIRM_STATE,
  evaluate({ derived }) {
    const view = webapp(derived);
    return view?.web.facts?.development ? [{ subject: 'build', severity: 'WARN', params: { framework: `msg:web.framework.${view.web.framework ?? 'other'}` }, evidence: { buildId: view.web.buildId, framework: view.web.framework } }] : [];
  },
};

export const WEBAPP_RULES = [webappPageDown, webappPageSlow, webappAssetsBroken, webappAssetsHeavy, webappUncompressed, webappHeaders, webappSourceMaps, webappDevelopment];
