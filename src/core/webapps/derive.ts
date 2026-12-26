import type { ApiDerived } from '../apis/derive';
import type { Percentiles } from '../metrics/percentiles';
import { readableAddress } from '../remote/model';
import type { WebFramework, WebappConfig } from '../resources/kinds';
import type { HeaderCheck } from '../web/headers';
import type { AssetType } from '../web/html';

export interface PageReading {
  path: string;
  url: string;
  ok: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  bytes: number | null;
  encoding: string;
  html: boolean;
  redirects: number;
  finalUrl: string;
  cache: string;
  error: string | null;
}

export interface AssetReading {
  url: string;
  type: AssetType;
  statusCode: number | null;
  bytes: number | null;
  compressed: boolean;
  longCache: boolean;
  sourceMap: boolean;
  error: string | null;
}

export interface WebFacts {
  title: string;
  lang: string;
  description: boolean;
  viewport: boolean;
  noindex: boolean;
  generator: string;
  framework: WebFramework | null;
  buildId: string | null;
  development: boolean;
  assets: number;
  thirdParty: number;
  links: number;
}

export interface WebSnapshot {
  at: number;
  pages: PageReading[];
  facts: WebFacts | null;
  headers: HeaderCheck[];
  assets: { at: number; items: AssetReading[]; skipped: number } | null;
}

export interface WebPage {
  path: string;
  up: boolean;
  slow: boolean;
  latencyMs: number | null;
  statusCode: number | null;
  kb: number | null;
  compressed: boolean;
  redirects: number;
  finalUrl: string;
  cache: string;
  error: string | null;
}

export interface WebAssets {
  at: number;
  checked: number;
  skipped: number;
  scriptKb: number;
  styleKb: number;
  imageKb: number;
  totalKb: number;
  broken: { url: string; statusCode: number | null; error: string | null }[];
  uncached: number;
  uncompressed: number;
  sourceMaps: string[];
}

export interface WebReading {
  url: string;
  at: number;
  framework: WebFramework | null;
  frameworkSource: 'settings' | 'detected' | null;
  buildId: string | null;
  facts: WebFacts | null;
  pages: WebPage[];
  headers: HeaderCheck[];
  assets: WebAssets | null;
  rolling: Percentiles;
  slowMs: number;
  budgetKb: number;
}

export interface WebappDerived extends Omit<ApiDerived, 'kind'> {
  kind: 'webapp';
  web: WebReading | null;
}

const LISTED_BROKEN = 20;

export function pageUrl(base: string, path: string): string {
  const url = new URL(base);
  if (!path || path === '/') return url.toString();
  return new URL(path, `${url.origin}/`).toString();
}

export function webPages(config: WebappConfig): { path: string; url: string }[] {
  if (!config.url) return [];
  const home = new URL(config.url);
  const first = { path: `${home.pathname}${home.search}` || '/', url: home.toString() };
  const others = [...new Set(config.pages)].filter((path) => path !== first.path).map((path) => ({ path, url: pageUrl(config.url, path) }));
  return [first, ...others];
}

export function assetsOf(reading: NonNullable<WebSnapshot['assets']>): WebAssets {
  const kb = (type: AssetType) => reading.items.filter((item) => item.type === type).reduce((total, item) => total + (item.bytes ?? 0), 0) / 1024;
  const code = reading.items.filter((item) => item.type === 'script' || item.type === 'style');
  const answered = code.filter((item) => item.statusCode !== null && item.statusCode < 400);
  return {
    at: reading.at,
    checked: reading.items.length,
    skipped: reading.skipped,
    scriptKb: kb('script'),
    styleKb: kb('style'),
    imageKb: kb('image'),
    totalKb: reading.items.reduce((total, item) => total + (item.bytes ?? 0), 0) / 1024,
    broken: reading.items
      .filter((item) => item.error !== null || (item.statusCode ?? 0) >= 400)
      .slice(0, LISTED_BROKEN)
      .map((item) => ({ url: readableAddress(item.url), statusCode: item.statusCode, error: item.error })),
    uncached: answered.filter((item) => !item.longCache).length,
    uncompressed: answered.filter((item) => !item.compressed && (item.bytes ?? 0) > 2_048).length,
    sourceMaps: reading.items.filter((item) => item.sourceMap).map((item) => readableAddress(item.url)).slice(0, LISTED_BROKEN),
  };
}

export function deriveWeb(config: WebappConfig, snapshot: WebSnapshot, rolling: Percentiles): WebReading {
  const chosen = config.framework === 'auto' ? null : config.framework;
  const framework = chosen ?? snapshot.facts?.framework ?? null;
  return {
    url: readableAddress(config.url),
    at: snapshot.at,
    framework,
    frameworkSource: chosen ? 'settings' : framework ? 'detected' : null,
    buildId: snapshot.facts?.buildId ?? null,
    facts: snapshot.facts,
    pages: snapshot.pages.map((page) => ({
      path: page.path,
      up: page.ok,
      slow: page.ok && page.latencyMs !== null && page.latencyMs > config.slowMs,
      latencyMs: page.latencyMs,
      statusCode: page.statusCode,
      kb: page.bytes === null ? null : page.bytes / 1024,
      compressed: Boolean(page.encoding),
      redirects: page.redirects,
      finalUrl: readableAddress(page.finalUrl),
      cache: page.cache,
      error: page.error,
    })),
    headers: snapshot.headers,
    assets: snapshot.assets ? assetsOf(snapshot.assets) : null,
    rolling,
    slowMs: config.slowMs,
    budgetKb: config.budgetKb,
  };
}
