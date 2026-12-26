import { describe, expect, it } from 'vitest';
import { emptyReading } from '@/core/proxies/status';
import type { ProxyReading } from '@/core/proxies/status';
import { deriveProxy } from '@/core/proxies/derive';
import type { ProxyDerived, ProxySnapshot } from '@/core/proxies/derive';
import { PROXY_ENGINES, proxyConfigSchema, webappConfigSchema, WEB_FRAMEWORKS } from '@/core/resources/kinds';
import { activeKey } from '@/core/rules/types';
import type { HistoryFrame, RuleContext } from '@/core/rules/types';
import { evaluateRules } from '@/core/rules/catalog';
import type { EvaluatedHit } from '@/core/rules/catalog';
import { PROXY_RULES } from '@/core/rules/proxy-rules';
import { WEBAPP_RULES } from '@/core/rules/webapp-rules';
import { deriveWeb } from '@/core/webapps/derive';
import type { PageReading, WebappDerived, WebSnapshot } from '@/core/webapps/derive';
import { checkHeaders } from '@/core/web/headers';
import en from '@/shared/i18n/messages/en.json';
import tr from '@/shared/i18n/messages/tr.json';

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const DAY = 86_400_000;
const messages = { en: en as Record<string, string>, tr: tr as Record<string, string> };

type Extra = Partial<Pick<RuleContext, 'error' | 'reach' | 'active'>>;

function run(kind: 'proxy' | 'webapp', derived: unknown, history: HistoryFrame[] = [], extra: Extra = {}): EvaluatedHit[] {
  const context = { now: NOW, resource: { id: 'r', name: 'shop', kind, config: {} }, derived, error: null, history, ...extra } as unknown as Omit<RuleContext, 'params'>;
  const hits = evaluateRules(context, {}).filter((hit) => hit.ruleKey.startsWith(`${kind}.`));
  for (const hit of hits) {
    for (const [language, texts] of Object.entries(messages)) {
      const wanted = [...(texts[`rule.${hit.ruleKey}.message`] ?? '').matchAll(/\{(\w+)\}/g)].map((match) => match[1]).filter((name) => name !== 'resource');
      expect(Object.keys(hit.params), `${language} ${hit.ruleKey}`).toEqual(expect.arrayContaining(wanted));
      for (const value of Object.values(hit.params)) if (typeof value === 'string' && value.startsWith('msg:')) expect(texts[value.slice(4)], `${language} ${value}`).toBeTruthy();
    }
  }
  return hits;
}

const series = (values: Record<string, number>, frames = 10): HistoryFrame[] => Array.from({ length: frames }, (_item, index) => ({ at: NOW - (frames - 1 - index) * 30_000, values }));
const found = (hits: EvaluatedHit[]) => hits.map((hit) => [hit.ruleKey, hit.subject, hit.severity]);

describe('rule texts', () => {
  it('has a title, message, explanation and every fix in both languages', () => {
    expect(PROXY_RULES.length).toBeGreaterThan(10);
    expect(WEBAPP_RULES.length).toBeGreaterThan(5);
    for (const rule of [...PROXY_RULES, ...WEBAPP_RULES]) {
      const keys = ['title', 'message', 'about', ...Array.from({ length: rule.fixes }, (_item, index) => `fix.${index + 1}`)].map((part) => `rule.${rule.key}.${part}`);
      for (const [language, texts] of Object.entries(messages)) expect(keys.filter((key) => !texts[key]), language).toEqual([]);
    }
  });

  it('names every engine and framework a finding can mention', () => {
    for (const texts of Object.values(messages)) {
      expect(PROXY_ENGINES.filter((engine) => !texts[`proxy.engine.${engine}`])).toEqual([]);
      expect([...WEB_FRAMEWORKS, 'other'].filter((name) => !texts[`web.framework.${name}`])).toEqual([]);
    }
  });
});

const platform = (patch: Record<string, unknown> = {}) => ({ reachable: true, instances: 1, ready: true, restarts: 0, revision: 'r1', memoryLimit: 1024, ...patch });

function proxy(patch: Partial<ProxySnapshot> = {}, reading: Partial<ProxyReading> = {}, settings: Record<string, unknown> = {}): ProxyDerived {
  const snapshot: ProxySnapshot = { at: NOW, reading: { ...emptyReading('nginx'), ...reading }, statusError: null, statusLatencyMs: 3, sites: [], log: null, logError: null, platform: null, ...patch };
  return deriveProxy(proxyConfigSchema.parse({ statusUrl: 'http://10.0.0.1/s', ...settings }), snapshot, null).derived;
}

const probe = (patch: Record<string, unknown> = {}) => ({ url: 'https://shop.example.com/', at: NOW, ok: true, latencyMs: 40, statusCode: 200, error: null, certificate: null, ...patch });

describe('proxy rules', () => {
  it('stay quiet on a healthy proxy', () => {
    const derived = proxy({ sites: [probe()], platform: platform() as unknown as ProxySnapshot['platform'] }, { configOk: true, certificates: [{ name: 'other.example.com', validTo: NOW + 90 * DAY }] });
    const history = series({ 'px.request_rate': 50, 'px.error_pct': 0, 'px.client_error_pct': 2, 'px.latency_p95': 100, 'px.connections_pct': 20, 'px.dropped_rate': 0, 'px.site.https://shop.example.com/.up': 1, 'px.site.https://shop.example.com/.latency_ms': 40, 'platform.restarts': 0, 'platform.memory': 30, 'platform.ready': 1 });
    expect(run('proxy', derived, history)).toEqual([]);
  });

  it('calls a proxy with no instance down, and a refused collection down', () => {
    const stopped = proxy({ reading: null, platform: platform({ instances: 0 }) as unknown as ProxySnapshot['platform'] }, {}, { statusUrl: '' });
    expect(found(run('proxy', stopped))).toContainEqual(['proxy.down', 'server', 'CRIT']);
    expect(found(run('proxy', null, [], { error: 'connect ECONNREFUSED 10.0.0.1:80' }))).toEqual([['proxy.down', 'server', 'CRIT']]);
    expect(found(run('proxy', null, [], { error: 'getaddrinfo ENOTFOUND lb' }))).toEqual([['proxy.unreadable', 'server', 'WARN']]);
  });

  it('reports a status page it cannot read, but not one that is not configured', () => {
    const failed = { reading: null, statusError: '/s answered 404' };
    expect(found(run('proxy', proxy(failed)))).toEqual([['proxy.status.unreadable', 'status', 'WARN']]);
    expect(run('proxy', proxy(failed, {}, { statusUrl: '' }))).toEqual([]);
    expect(run('proxy', proxy(failed), [], { reach: { outage: { failing: 3, total: 4 } } })).toEqual([]);
  });

  it('grades server errors by size and volume', () => {
    const at = (pct: number, rate = 50) => found(run('proxy', proxy(), series({ 'px.request_rate': rate, 'px.error_pct': pct })));
    expect(at(2)).toEqual([['proxy.errors.high', 'traffic', 'WARN']]);
    expect(at(6)).toEqual([['proxy.errors.high', 'traffic', 'CRIT']]);
    expect(at(0.5)).toEqual([]);
    expect(at(50, 0.01)).toEqual([]);
    expect(found(run('proxy', proxy(), series({ 'px.request_rate': 50, 'px.error_pct': 0.9 }), { active: new Set([activeKey('proxy.errors.high', 'traffic')]) }))).toEqual([['proxy.errors.high', 'traffic', 'WARN']]);
    expect(run('proxy', proxy(), series({ 'px.request_rate': 50, 'px.error_pct': 9 }, 9))).toEqual([]);
  });

  it('reports a high share of refused requests and slow answers that last', () => {
    expect(found(run('proxy', proxy(), series({ 'px.request_rate': 50, 'px.client_error_pct': 55 })))).toEqual([['proxy.client_errors.high', 'traffic', 'WARN']]);
    expect(found(run('proxy', proxy(), series({ 'px.request_rate': 50, 'px.latency_p95': 2500 })))).toEqual([['proxy.latency.high', 'latency', 'WARN']]);
    expect(found(run('proxy', proxy(), series({ 'px.request_rate': 50, 'px.latency_p95': 9000 })))).toEqual([['proxy.latency.high', 'latency', 'CRIT']]);
    const spike = series({ 'px.request_rate': 50, 'px.latency_p95': 9000 });
    spike[4] = { ...spike[4], values: { 'px.request_rate': 50, 'px.latency_p95': 100 } };
    expect(run('proxy', proxy(), spike)).toEqual([]);
  });

  it('grades a pool by how much of it is down', () => {
    const backend = (pool: string, address: string, up: boolean | null) => ({ key: `${pool}/${address}`, pool, address, up, state: '', active: null, requests: null, failures: null, meanMs: null, weight: null, downSec: null });
    const derived = proxy({}, { backends: [backend('a', '1', true), backend('a', '2', false), backend('b', '3', false), backend('c', '4', null)] });
    expect(found(run('proxy', derived))).toEqual([['proxy.backends.down', 'pool:a', 'WARN'], ['proxy.backends.down', 'pool:b', 'CRIT']]);
  });

  it('reports connections near the limit, dropped ones and a failed reload', () => {
    const connections = { active: 96, reading: null, writing: null, waiting: null, limit: 100 };
    expect(found(run('proxy', proxy({}, { connections }), series({ 'px.connections_pct': 96 })))).toEqual([['proxy.connections.high', 'connections', 'CRIT']]);
    expect(found(run('proxy', proxy(), series({ 'px.dropped_rate': 0.4 }, 3)))).toEqual([['proxy.connections.dropped', 'connections', 'WARN']]);
    expect(run('proxy', proxy(), series({ 'px.dropped_rate': 0.4 }, 2))).toEqual([]);
    expect(found(run('proxy', proxy({}, { configOk: false })))).toEqual([['proxy.config.failed', 'config', 'WARN']]);
  });

  it('reports a site that stays down or slow', () => {
    const down = proxy({ sites: [probe({ ok: false, statusCode: 502, error: 'Answered 502, expected 200-399.' })] });
    const key = 'px.site.https://shop.example.com/';
    expect(found(run('proxy', down, series({ [`${key}.up`]: 0 }, 2)))).toEqual([['proxy.site.down', 'site:https://shop.example.com/', 'CRIT']]);
    expect(run('proxy', down, series({ [`${key}.up`]: 0 }, 1))).toEqual([]);
    const slow = proxy({ sites: [probe({ latencyMs: 4000 })] });
    expect(found(run('proxy', slow, series({ [`${key}.latency_ms`]: 4000, [`${key}.up`]: 1 }, 5)))).toEqual([['proxy.site.slow', 'site:https://shop.example.com/', 'WARN']]);
  });

  it('reports certificates of the proxy that no site check covers', () => {
    const derived = proxy({ sites: [probe()] }, { certificates: [{ name: 'shop.example.com', validTo: NOW + DAY }, { name: 'api.example.com', validTo: NOW + 3 * DAY }, { name: 'img.example.com', validTo: NOW + 15 * DAY }] });
    expect(found(run('proxy', derived))).toEqual([['proxy.cert_expiring', 'certificate:api.example.com', 'CRIT'], ['proxy.cert_expiring', 'certificate:img.example.com', 'WARN']]);
  });

  it('reports restarts, memory and readiness of the hosting container', () => {
    const derived = proxy({ platform: platform({ ready: false, restarts: 7 }) as unknown as ProxySnapshot['platform'] });
    const history = series({ 'platform.memory': 97, 'platform.ready': 0 });
    history[0] = { ...history[0], values: { ...history[0].values, 'platform.restarts': 1 } };
    history[9] = { ...history[9], values: { ...history[9].values, 'platform.restarts': 7 } };
    expect(found(run('proxy', derived, history)).sort()).toEqual([['proxy.memory.high', 'platform', 'CRIT'], ['proxy.not_ready', 'platform', 'CRIT'], ['proxy.restarts', 'platform', 'CRIT']]);
  });
});

const SAFE = { 'strict-transport-security': 'max-age=31536000', 'content-security-policy': "default-src 'self'; frame-ancestors 'none'", 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()' };
const page = (patch: Partial<PageReading> = {}): PageReading => ({ path: '/', url: 'https://shop.example.com/', ok: true, latencyMs: 100, statusCode: 200, bytes: 50_000, encoding: 'br', html: true, redirects: 0, finalUrl: 'https://shop.example.com/', cache: '', error: null, ...patch });
const asset = { url: 'https://shop.example.com/a.js', type: 'script' as const, statusCode: 200, bytes: 100_000, compressed: true, longCache: true, sourceMap: false, error: null };

function webapp(patch: Partial<WebSnapshot> = {}, health: string | null = null): WebappDerived {
  const snapshot: WebSnapshot = { at: NOW, pages: [page()], facts: null, headers: checkHeaders(SAFE, true), assets: { at: NOW, items: [asset], skipped: 0 }, ...patch };
  return { kind: 'webapp', health: health ? { target: health } : null, web: deriveWeb(webappConfigSchema.parse({ url: 'https://shop.example.com/' }), snapshot, { p50: null, p95: null, p99: null, samples: 0 }) } as unknown as WebappDerived;
}

const withAssets = (...items: Partial<WebSnapshot['assets'] extends infer T ? (T extends { items: (infer I)[] } ? I : never) : never>[]) => webapp({ assets: { at: NOW, skipped: 0, items: items.map((item) => ({ ...asset, ...item })) } });

describe('web app rules', () => {
  it('stay quiet on a healthy site', () => {
    expect(run('webapp', webapp(), series({ 'web.page./.up': 1, 'web.page./.latency_ms': 100 }))).toEqual([]);
    expect(run('webapp', { kind: 'webapp', web: null })).toEqual([]);
  });

  it('reports pages that stay down, the home page as critical', () => {
    const bad = { ok: false, statusCode: 500, error: 'Answered 500, expected 200-399.' };
    const derived = webapp({ pages: [page(bad), page({ path: '/cart', ...bad })] });
    const history = series({ 'web.page./.up': 0, 'web.page./cart.up': 0 }, 2);
    expect(found(run('webapp', derived, history))).toEqual([['webapp.page.down', 'page:/', 'CRIT'], ['webapp.page.down', 'page:/cart', 'WARN']]);
    expect(run('webapp', derived, history.slice(1))).toEqual([]);
    const covered = webapp({ pages: [page(bad), page({ path: '/cart', ...bad })] }, 'https://shop.example.com/');
    expect(found(run('webapp', covered, history))).toEqual([['webapp.page.down', 'page:/cart', 'WARN']]);
  });

  it('reports a page that stays slow', () => {
    const derived = webapp({ pages: [page({ latencyMs: 5000 })] });
    expect(found(run('webapp', derived, series({ 'web.page./.latency_ms': 5000 }, 5)))).toEqual([['webapp.page.slow', 'page:/', 'WARN']]);
    expect(run('webapp', derived, series({ 'web.page./.latency_ms': 5000 }, 4))).toEqual([]);
  });

  it('reports broken and public source map assets', () => {
    expect(found(run('webapp', withAssets({ statusCode: 404, bytes: 0 })))).toEqual([['webapp.assets.broken', 'assets', 'WARN']]);
    expect(found(run('webapp', withAssets({ sourceMap: true })))).toEqual([['webapp.source_maps.public', 'assets', 'WARN']]);
  });

  it('grades the code weight against the budget', () => {
    const weigh = (kb: number) => found(run('webapp', withAssets({ bytes: kb * 1024 })));
    expect(weigh(1500)).toEqual([]);
    expect(weigh(1600)).toEqual([['webapp.assets.heavy', 'assets', 'INFO']]);
    expect(weigh(3000)).toEqual([['webapp.assets.heavy', 'assets', 'WARN']]);
  });

  it('reports uncompressed files and large uncompressed pages', () => {
    expect(found(run('webapp', withAssets({ compressed: false })))).toEqual([['webapp.assets.uncompressed', 'assets', 'INFO']]);
    expect(run('webapp', webapp({ pages: [page({ encoding: '' })] }))[0]?.params).toEqual({ files: 0, pages: 1 });
    expect(run('webapp', webapp({ pages: [page({ encoding: '', bytes: 2000 })] }))).toEqual([]);
  });

  it('reports serious missing headers only, and a development build', () => {
    expect(run('webapp', webapp({ headers: checkHeaders({ ...SAFE, 'permissions-policy': undefined }, true) }))).toEqual([]);
    const hits = run('webapp', webapp({ headers: checkHeaders({}, true) }));
    expect(found(hits)).toEqual([['webapp.headers.missing', 'headers', 'INFO']]);
    expect(hits[0].params).toMatchObject({ count: 3, headers: 'Strict-Transport-Security, Content-Security-Policy, X-Frame-Options' });
    const facts = { title: '', lang: '', description: false, viewport: false, noindex: false, generator: '', framework: null, buildId: 'development', development: true, assets: 0, thirdParty: 0, links: 0 };
    expect(found(run('webapp', webapp({ facts })))).toEqual([['webapp.development_build', 'build', 'WARN']]);
  });
});
