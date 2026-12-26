import type { ExplorerResult } from '@/core/explorer/catalog';
import { MASKED } from '@/core/hosts/mask';
import type { ApiSecret, WebappConfig } from '@/core/resources/kinds';
import { checkHeaders } from '@/core/web/headers';
import { readPage } from '@/core/web/html';
import type { Reachable } from '@/services/hosts/access';
import type { PageFetch } from '@/services/webapps/read';
import { fetchPage, inBatches, PAGE_STATUS, plainHeaders, readAssets, webFacts, webHttp } from '@/services/webapps/read';

export function pageUrl(config: Pick<WebappConfig, 'url'>, path: string): string {
  const base = new URL(config.url);
  const url = new URL(path.trim() || '/', base);
  if (url.origin !== base.origin) throw new Error('web.error.origin');
  url.hash = '';
  return url.toString();
}

function shownHeaders(page: PageFetch): Record<string, string> {
  const headers = plainHeaders(page.answer?.headers ?? {});
  const cookies = page.answer?.headers['set-cookie'];
  return cookies ? { ...headers, 'set-cookie': cookies.map((cookie) => `${cookie.split('=')[0]}=${MASKED}${cookie.includes(';') ? `;${cookie.split(';').slice(1).join(';')}` : ''}`).join(', ') } : headers;
}

export async function webQuery(id: string, target: Reachable, params: Record<string, string>): Promise<ExplorerResult> {
  const config = target.config as WebappConfig;
  const optionsFor = webHttp(config, target.secret as ApiSecret);
  const url = pageUrl(config, params.path ?? '/');
  const page = await fetchPage({ path: new URL(url).pathname, url }, optionsFor);
  if (!page.answer) throw new Error(page.reading.error ?? 'web.error.noAnswer');
  const headers = plainHeaders(page.answer.headers);
  const facts = page.reading.html ? readPage(page.body, page.reading.finalUrl, headers) : null;
  switch (id) {
    case 'web.page':
      return { type: 'json', value: { ...page.reading, page: facts ? webFacts(facts, page.reading.finalUrl) : null, headers: shownHeaders(page), certificate: page.answer.certificate } };
    case 'web.headers':
      return {
        type: 'table',
        columns: [{ key: 'check', unit: 'code' }, { key: 'state' }, { key: 'severity' }, { key: 'detail' }, { key: 'value', unit: 'code' }],
        rows: checkHeaders(page.answer.headers, page.reading.finalUrl.startsWith('https:')).map((item) => ({ check: item.id, state: item.state, severity: item.state === 'ok' ? '' : item.severity, detail: item.detail, value: item.value })),
      };
    case 'web.assets': {
      if (!facts) throw new Error('web.error.notHtml');
      const { items, skipped } = await readAssets(facts, page.reading.finalUrl, optionsFor);
      const origin = new URL(page.reading.finalUrl).origin;
      const others = facts.assets.filter((asset) => new URL(asset.url).origin !== origin);
      return {
        type: 'table',
        columns: [{ key: 'file', unit: 'code' }, { key: 'type' }, { key: 'status', unit: 'code' }, { key: 'size', unit: 'bytes' }, { key: 'compressed', unit: 'bool' }, { key: 'long_cache', unit: 'bool' }, { key: 'source_map', unit: 'bool' }, { key: 'third_party', unit: 'bool' }, { key: 'error' }],
        rows: [
          ...items.map((item) => ({ file: item.url, type: item.type, status: item.statusCode, size: item.bytes, compressed: item.compressed, long_cache: item.longCache, source_map: item.sourceMap, third_party: false, error: item.error })),
          ...others.map((asset) => ({ file: asset.url, type: asset.type, status: null, size: null, compressed: null, long_cache: null, source_map: null, third_party: true, error: null })),
        ],
        truncated: skipped > 0,
        note: others.length ? 'explorer.note.thirdParty' : undefined,
      };
    }
    case 'web.links': {
      if (!facts) throw new Error('web.error.notHtml');
      const limit = Number(params.limit ?? 30);
      const links = [...new Set(facts.links)];
      const checked = await inBatches(links.slice(0, limit), 4, (link) => fetchPage({ path: `${new URL(link).pathname}${new URL(link).search}`, url: link }, optionsFor, PAGE_STATUS));
      return {
        type: 'table',
        columns: [{ key: 'path', unit: 'code' }, { key: 'ok', unit: 'bool' }, { key: 'status', unit: 'code' }, { key: 'duration', unit: 'ms' }, { key: 'size', unit: 'bytes' }, { key: 'redirects', unit: 'number' }, { key: 'ends_at', unit: 'code' }, { key: 'error' }],
        rows: checked.map(({ reading }) => ({ path: reading.path, ok: reading.ok, status: reading.statusCode, duration: reading.latencyMs, size: reading.bytes, redirects: reading.redirects, ends_at: reading.finalUrl === reading.url ? '' : reading.finalUrl, error: reading.error })),
        truncated: links.length > limit,
      };
    }
    default:
      throw new Error(`Unknown page query ${id}`);
  }
}
