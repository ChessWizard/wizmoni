import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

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
});
