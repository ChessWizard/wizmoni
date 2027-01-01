import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'generated' ? [] : files(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

const RAW_PATHS: [string, RegExp][] = [
  ['anchor', /<a\b[^>]*?\bhref=\{?\s*["'`]\/(?!\/)/gs],
  ['fetch', /\bfetch\(\s*["'`]\/(?!\/)/g],
  ['stream', /new\s+(?:EventSource|WebSocket)\(\s*["'`]\/(?!\/)/g],
  ['location', /location\.(?:href\s*=|assign\(|replace\()\s*["'`]\/(?!\/)/g],
  ['asset', /<(?:img|source|link|script)\b[^>]*?\b(?:src|href|srcSet)=\{?\s*["'`]\/(?!\/)/gs],
  ['form', /<form\b[^>]*?\baction=\{?\s*["'`]\/(?!\/)/gs],
  ['window', /window\.open\(\s*["'`]\/(?!\/)/g],
];

function rawPaths(text: string): string[] {
  const found: string[] = [];
  for (const [kind, pattern] of RAW_PATHS) {
    for (const match of text.matchAll(pattern)) found.push(`${kind}:${text.slice(0, match.index).split('\n').length}`);
  }
  return found;
}

describe('base path', () => {
  it('finds raw internal links, requests and assets', () => {
    const sample = ['<a className="x" href={`/p/${slug}`}>x</a>', '<a href="/api/x">y</a>', 'fetch(`/api/run`);', '<a href={withBasePath(`/p`)}>z</a>', '<img src="/logo.svg" />', '<a href="https://example.test/">e</a>', 'new EventSource("/api/stream")'].join('\n');
    expect(rawPaths(sample)).toEqual(['anchor:1', 'anchor:2', 'fetch:3', 'stream:7', 'asset:5']);
  });

  it('sends every internal link, request and asset through Link, the router or withBasePath', () => {
    const offenders = files('src').flatMap((path) => rawPaths(readFileSync(path, 'utf8')).map((hit) => `${path}:${hit}`));
    expect(offenders).toEqual([]);
  });

  it('writes the address bar in one place only', () => {
    const writers = files('src').filter((path) => /\bhistory\s*\.\s*(?:push|replace)State\b/.test(readFileSync(path, 'utf8')));
    expect(writers).toEqual(['src/shared/lib/address-bar.ts']);
  });
});

describe('the address bar', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  async function written(basePath: string, at: string, address: string | URL): Promise<string[]> {
    vi.stubEnv('NEXT_PUBLIC_WIZMONI_BASE_PATH', basePath);
    vi.resetModules();
    const shown: string[] = [];
    vi.stubGlobal('window', { location: { href: at }, history: { replaceState: (_state: unknown, _title: string, next: URL) => shown.push(next.href) } });
    const { showAddress } = await import('@/shared/lib/address-bar');
    showAddress(address);
    return shown;
  }

  it('keeps the path wizmoni is served under', async () => {
    expect(await written('/wizmoni', 'https://acme.test/wizmoni/p/shop/environments', '/p/shop/environments?env=staging')).toEqual(['https://acme.test/wizmoni/p/shop/environments?env=staging']);
    expect(await written('', 'https://acme.test/p/shop/environments', '/p/shop/environments?env=staging')).toEqual(['https://acme.test/p/shop/environments?env=staging']);
  });

  it('takes a changed copy of the current address as it is, and writes nothing when nothing changed', async () => {
    const at = 'https://acme.test/wizmoni/p/shop/dashboards/1?range=1h';
    const changed = new URL(at);
    changed.searchParams.set('range', '6h');
    expect(await written('/wizmoni', at, changed)).toEqual(['https://acme.test/wizmoni/p/shop/dashboards/1?range=6h']);
    expect(await written('/wizmoni', at, new URL(at))).toEqual([]);
    expect(await written('/wizmoni', at, '/p/shop/dashboards/1?range=1h')).toEqual([]);
  });
});
