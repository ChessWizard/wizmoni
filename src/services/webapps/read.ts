import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import type { IncomingHttpHeaders } from 'node:http';
import { describeError } from '@/core/format/errors';
import { statusMatches } from '@/core/endpoints/derive';
import type { ApiSecret, WebappConfig } from '@/core/resources/kinds';
import type { AssetReading, PageReading, WebFacts, WebSnapshot } from '@/core/webapps/derive';
import { webPages } from '@/core/webapps/derive';
import { checkHeaders } from '@/core/web/headers';
import type { PageAsset, PageFacts } from '@/core/web/html';
import { readPage } from '@/core/web/html';
import { authOf } from '@/services/endpoints/probe';
import type { HttpOptions, HttpResult } from '@/services/net/http';
import { httpCall } from '@/services/net/http';

export const PAGE_STATUS = '200-399';
const MAX_REDIRECTS = 5;
const PAGE_BYTES = 4 * 1024 * 1024;
const ASSET_BYTES = 8 * 1024 * 1024;
const ASSETS_CHECKED = 40;
const ASSETS_EVERY_MS = 10 * 60_000;
const AT_ONCE = 6;
const LONG_CACHE_SEC = 30 * 86_400;

export async function inBatches<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      for (let index = next++; index < items.length; index = next++) out[index] = await work(items[index]);
    }),
  );
  return out;
}

export function unpack(raw: Buffer, encoding: string): Buffer {
  try {
    switch (encoding) {
      case 'gzip':
        return gunzipSync(raw, { maxOutputLength: 32 * 1024 * 1024 });
      case 'br':
        return brotliDecompressSync(raw, { maxOutputLength: 32 * 1024 * 1024 });
      case 'deflate':
        return inflateSync(raw, { maxOutputLength: 32 * 1024 * 1024 });
      default:
        return raw;
    }
  } catch {
    return Buffer.alloc(0);
  }
}

function headerText(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

export function plainHeaders(headers: IncomingHttpHeaders): Record<string, string> {
  return Object.fromEntries(Object.keys(headers).map((name) => [name, headerText(headers, name)]));
}

function sameOrigin(a: string, b: string): boolean {
  return new URL(a).origin === new URL(b).origin;
}

export function webHttp(config: WebappConfig, secret: ApiSecret): (url: string) => HttpOptions {
  const { health } = config;
  const trusted = [config.url, health.target].filter(Boolean);
  const auth = authOf({ auth: health.auth } as Parameters<typeof authOf>[0], { password: secret.healthPassword, token: secret.healthToken, header: secret.healthHeader });
  return (url) => {
    const mine = trusted.some((item) => sameOrigin(item, url));
    return {
      timeoutMs: health.timeoutMs,
      maxBytes: PAGE_BYTES,
      headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'accept-encoding': 'gzip, br', 'user-agent': 'wizmoni', ...(mine ? Object.fromEntries(health.headers.map((header) => [header.name.toLowerCase(), header.value])) : {}) },
      ...(mine ? { auth } : {}),
      tls: { ca: health.tls.ca, cert: health.tls.cert, key: mine ? secret.healthKey : undefined, serverName: mine ? health.tls.serverName : undefined, insecure: health.tls.insecure },
    };
  };
}

export interface PageFetch {
  reading: PageReading;
  answer: HttpResult | null;
  body: string;
}

export async function fetchPage(page: { path: string; url: string }, optionsFor: (url: string) => HttpOptions, expectStatus = PAGE_STATUS): Promise<PageFetch> {
  let url = page.url;
  let redirects = 0;
  let latencyMs = 0;
  const base: PageReading = { path: page.path, url: page.url, ok: false, latencyMs: null, statusCode: null, bytes: null, encoding: '', html: false, redirects: 0, finalUrl: page.url, cache: '', error: null };
  try {
    for (;;) {
      const answer = await httpCall(url, optionsFor(url));
      latencyMs += answer.latencyMs;
      const location = headerText(answer.headers, 'location');
      if (answer.status >= 300 && answer.status < 400 && location && redirects < MAX_REDIRECTS) {
        const next = new URL(location, url);
        if (next.protocol === 'http:' || next.protocol === 'https:') {
          if (sameOrigin(next.toString(), url) || sameOrigin(next.toString(), page.url) || new URL(page.url).hostname.replace(/^www\./, '') === next.hostname.replace(/^www\./, '')) {
            url = next.toString();
            redirects += 1;
            continue;
          }
        }
      }
      const encoding = headerText(answer.headers, 'content-encoding').toLowerCase();
      const body = unpack(answer.raw, encoding).toString('utf8');
      const ok = statusMatches(expectStatus, answer.status);
      return {
        reading: {
          ...base,
          ok,
          latencyMs,
          statusCode: answer.status,
          bytes: answer.raw.length,
          encoding,
          html: /html/i.test(headerText(answer.headers, 'content-type')) || /^\s*<!doctype html|^\s*<html/i.test(body),
          redirects,
          finalUrl: url,
          cache: headerText(answer.headers, 'cache-control').slice(0, 200),
          error: ok ? null : `Answered ${answer.status}, expected ${expectStatus}.`,
        },
        answer,
        body,
      };
    }
  } catch (error) {
    return { reading: { ...base, redirects, finalUrl: url, error: describeError(error) }, answer: null, body: '' };
  }
}

function longCached(headers: IncomingHttpHeaders): boolean {
  const cache = headerText(headers, 'cache-control');
  if (/immutable/i.test(cache)) return true;
  return Number(/(?:s-maxage|max-age)=(\d+)/i.exec(cache)?.[1] ?? 0) >= LONG_CACHE_SEC;
}

export async function readAsset(asset: PageAsset, optionsFor: (url: string) => HttpOptions): Promise<AssetReading> {
  const base: AssetReading = { url: asset.url, type: asset.type, statusCode: null, bytes: null, compressed: false, longCache: false, sourceMap: false, error: null };
  const heavy = asset.type === 'script' || asset.type === 'style';
  try {
    const options = { ...optionsFor(asset.url), maxBytes: ASSET_BYTES };
    let answer = await httpCall(asset.url, { ...options, method: heavy ? 'GET' : 'HEAD' });
    if (!heavy && (answer.status === 405 || answer.status === 501)) answer = await httpCall(asset.url, options);
    const encoding = headerText(answer.headers, 'content-encoding').toLowerCase();
    const listed = Number(headerText(answer.headers, 'content-length'));
    const reading: AssetReading = { ...base, statusCode: answer.status, bytes: heavy ? answer.raw.length : Number.isFinite(listed) && listed > 0 ? listed : null, compressed: Boolean(encoding), longCache: longCached(answer.headers) };
    if (asset.type !== 'script' || answer.status >= 400) return reading;
    const tail = unpack(answer.raw, encoding).toString('utf8').slice(-600);
    const map = /[#@]\s*sourceMappingURL=([^\s'"]+)/.exec(tail)?.[1];
    if (!map || map.startsWith('data:')) return reading;
    const mapUrl = new URL(map, asset.url);
    if (mapUrl.origin !== new URL(asset.url).origin) return reading;
    const found = await httpCall(mapUrl.toString(), { ...options, method: 'HEAD' }).catch(() => null);
    return { ...reading, sourceMap: found !== null && found.status === 200 && !/html/i.test(headerText(found.headers, 'content-type')) };
  } catch (error) {
    return { ...base, error: describeError(error) };
  }
}

export async function readAssets(facts: PageFacts, base: string, optionsFor: (url: string) => HttpOptions, limit = ASSETS_CHECKED): Promise<{ items: AssetReading[]; skipped: number }> {
  const own = facts.assets.filter((asset) => sameOrigin(asset.url, base));
  const rank = { script: 0, style: 1, font: 2, image: 3, other: 4 } as const;
  const picked = [...own].sort((a, b) => rank[a.type] - rank[b.type]).slice(0, limit);
  return { items: await inBatches(picked, AT_ONCE, (asset) => readAsset(asset, optionsFor)), skipped: own.length - picked.length };
}

export function webFacts(facts: PageFacts, base: string): WebFacts {
  return {
    title: facts.title,
    lang: facts.lang,
    description: facts.description,
    viewport: facts.viewport,
    noindex: facts.noindex,
    generator: facts.generator,
    framework: facts.framework,
    buildId: facts.buildId,
    development: facts.development,
    assets: facts.assets.length,
    thirdParty: facts.assets.filter((asset) => !sameOrigin(asset.url, base)).length,
    links: facts.links.length,
  };
}

const store = globalThis as typeof globalThis & { __wizmoniWebAssets?: Map<string, { url: string; buildId: string | null; reading: NonNullable<WebSnapshot['assets']> }> };
const kept = store.__wizmoniWebAssets ?? new Map<string, { url: string; buildId: string | null; reading: NonNullable<WebSnapshot['assets']> }>();
store.__wizmoniWebAssets = kept;

export interface WebRead {
  snapshot: WebSnapshot;
  home: { reading: PageReading; certificate: HttpResult['certificate'] } | null;
}

export async function readWeb(resourceId: string, config: WebappConfig, secret: ApiSecret): Promise<WebRead> {
  const at = Date.now();
  const optionsFor = webHttp(config, secret);
  const fetched = await inBatches(webPages(config), AT_ONCE, (page) => fetchPage(page, optionsFor));
  const home = fetched[0] ?? null;
  const answer = home?.answer ?? null;
  let facts: WebFacts | null = null;
  let assets: WebSnapshot['assets'] = null;
  if (home && answer && home.reading.ok && home.reading.html) {
    const page = readPage(home.body, home.reading.finalUrl, plainHeaders(answer.headers));
    facts = webFacts(page, home.reading.finalUrl);
    if (config.assets) {
      const stored = kept.get(resourceId);
      if (stored && stored.url === config.url && stored.buildId === facts.buildId && at - stored.reading.at < ASSETS_EVERY_MS) assets = stored.reading;
      else {
        assets = { at, ...(await readAssets(page, home.reading.finalUrl, optionsFor)) };
        kept.set(resourceId, { url: config.url, buildId: facts.buildId, reading: assets });
      }
    }
  }
  return {
    snapshot: {
      at,
      pages: fetched.map((item) => item.reading),
      facts,
      headers: answer && home?.reading.ok ? checkHeaders(answer.headers, home.reading.finalUrl.startsWith('https:')) : [],
      assets,
    },
    home: home ? { reading: home.reading, certificate: answer?.certificate ?? null } : null,
  };
}
