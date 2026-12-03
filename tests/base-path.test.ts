import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyBasePath, MARKER, normalizeBasePath, PLACEHOLDER, rewriteText } from '../docker/base-path.mjs';

/**
 * Serving under a path: the value WIZMONI_BASE_PATH may take, and the rewrite that writes it
 * over the placeholder the image is built with, in plain text, in escaped route patterns and
 * at the root, once per container.
 */
describe('normalizeBasePath', () => {
  it('reads nothing and a lone slash as the root', () => {
    expect(normalizeBasePath(undefined)).toBe('');
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath(' / ')).toBe('');
  });

  it('keeps one leading slash and drops trailing ones', () => {
    expect(normalizeBasePath('wizmoni')).toBe('/wizmoni');
    expect(normalizeBasePath('/wizmoni/')).toBe('/wizmoni');
    expect(normalizeBasePath('//tools//wizmoni')).toBe('/tools/wizmoni');
  });

  it('refuses what a URL path would have to encode, and dot segments', () => {
    expect(() => normalizeBasePath('/wiz moni')).toThrow(/WIZMONI_BASE_PATH/);
    expect(() => normalizeBasePath('/a?b')).toThrow();
    expect(() => normalizeBasePath('/../x')).toThrow();
  });

  it('accepts the placeholder the image is built with', () => {
    expect(normalizeBasePath(PLACEHOLDER)).toBe(PLACEHOLDER);
  });
});

describe('rewriteText', () => {
  const text = [
    `"basePath":"${PLACEHOLDER}"`,
    `<script src="${PLACEHOLDER}/_next/static/chunks/a.js">`,
    `"regex":"^\\/${PLACEHOLDER.slice(1)}(?:\\/(.*))?$"`,
    `"namedRegex":"^\\\\/${PLACEHOLDER.slice(1)}\\\\/api"`,
  ].join('\n');

  it('writes the base path in, escaping each slash as the placeholder was', () => {
    expect(rewriteText(text, '/tools/wizmoni').split('\n')).toEqual([
      '"basePath":"/tools/wizmoni"',
      '<script src="/tools/wizmoni/_next/static/chunks/a.js">',
      '"regex":"^\\/tools\\/wizmoni(?:\\/(.*))?$"',
      '"namedRegex":"^\\\\/tools\\\\/wizmoni\\\\/api"',
    ]);
  });

  it('removes the placeholder and its escaping at the root', () => {
    expect(rewriteText(text, '').split('\n')).toEqual([
      '"basePath":""',
      '<script src="/_next/static/chunks/a.js">',
      '"regex":"^(?:\\/(.*))?$"',
      '"namedRegex":"^\\\\/api"',
    ]);
  });
});

describe('applyBasePath', () => {
  let root = '';
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function build() {
    root = mkdtempSync(join(tmpdir(), 'wizmoni-base-'));
    mkdirSync(join(root, '.next', 'server', 'app'), { recursive: true });
    mkdirSync(join(root, '.next', 'cache'), { recursive: true });
    writeFileSync(join(root, 'server.js'), `const nextConfig = {"basePath":"${PLACEHOLDER}"}`);
    writeFileSync(join(root, '.next', 'server', 'app', 'login.html'), `<link href="${PLACEHOLDER}/favicon.svg">`);
    writeFileSync(join(root, '.next', 'cache', 'kept.txt'), PLACEHOLDER);
    writeFileSync(join(root, '.next', 'BUILD_ID'), 'abc');
  }

  it('rewrites the build once and records the base path', () => {
    build();
    expect(applyBasePath(root, '/wizmoni')).toEqual({ result: 'applied', files: 2, left: [] });
    expect(readFileSync(join(root, 'server.js'), 'utf8')).toBe('const nextConfig = {"basePath":"/wizmoni"}');
    expect(readFileSync(join(root, '.next', 'server', 'app', 'login.html'), 'utf8')).toBe('<link href="/wizmoni/favicon.svg">');
    expect(readFileSync(join(root, '.next', MARKER), 'utf8')).toBe('/wizmoni');
    expect(readFileSync(join(root, '.next', 'cache', 'kept.txt'), 'utf8')).toBe(PLACEHOLDER);
  });

  it('starts again with the same base path and refuses another', () => {
    build();
    applyBasePath(root, '');
    expect(readFileSync(join(root, '.next', MARKER), 'utf8')).toBe('');
    expect(applyBasePath(root, '').result).toBe('unchanged');
    expect(() => applyBasePath(root, '/wizmoni')).toThrow(/recreate/);
  });

  it('leaves a build without the placeholder alone', () => {
    root = mkdtempSync(join(tmpdir(), 'wizmoni-base-'));
    mkdirSync(join(root, '.next'));
    writeFileSync(join(root, 'server.js'), 'const nextConfig = {"basePath":""}');
    expect(applyBasePath(root, '').result).toBe('unbuilt');
  });
});
