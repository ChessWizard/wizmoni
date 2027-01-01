import type { WebFramework } from '../resources/kinds';

export type AssetType = 'script' | 'style' | 'image' | 'font' | 'other';

export interface PageAsset {
  url: string;
  type: AssetType;
}

export interface PageFacts {
  title: string;
  lang: string;
  description: boolean;
  viewport: boolean;
  noindex: boolean;
  generator: string;
  assets: PageAsset[];
  links: string[];
  framework: WebFramework | null;
  buildId: string | null;
  development: boolean;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", nbsp: ' ' };

function decode(text: string): string {
  return text.replace(/&(#?[a-z0-9]+);/gi, (all, name: string) => ENTITIES[name.toLowerCase()] ?? all);
}

export function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = match[1].toLowerCase();
    if (!(name in out)) out[name] = decode(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return out;
}

export function absolute(value: string, base: string): string | null {
  if (!value || /^(data|blob|javascript|mailto|tel|about):/i.test(value)) return null;
  try {
    const url = new URL(value, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

function frameworkOf(html: string, headers: Record<string, string>, generator: string, assets: readonly PageAsset[]): WebFramework | null {
  const urls = assets.map((asset) => asset.url).join('\n');
  if (/\/_next\/static\//.test(urls) || /id="__NEXT_DATA__"|self\.__next_f/.test(html) || /next\.js/i.test(headers['x-powered-by'] ?? '')) return 'nextjs';
  if (/\/_nuxt\//.test(urls) || /id="__nuxt"|window\.__NUXT__/.test(html)) return 'nuxt';
  if (/window\.__remixContext|window\.__reactRouterContext/.test(html)) return 'remix';
  if (/id="___gatsby"/.test(html) || /gatsby/i.test(generator)) return 'gatsby';
  if (/\/_app\/immutable\//.test(urls) || /data-sveltekit-/.test(html)) return 'svelte';
  if (/astro-island|\/_astro\//.test(html) || /astro/i.test(generator)) return 'astro';
  if (/ng-version="|<app-root/.test(html)) return 'angular';
  if (/data-v-app|id="app"[^>]*data-v-|__VUE__/.test(html)) return 'vue';
  if (/data-reactroot|id="root"|react(?:-dom)?(?:\.production)?(?:\.min)?\.js/.test(html)) return 'react';
  if (/<div id="app">/.test(html) && /type="module"/.test(html)) return 'vue';
  if (assets.some((asset) => asset.type === 'script')) return null;
  return 'static';
}

export function fingerprint(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b + code, 0x5bd1e995) >>> 0;
    b ^= b >>> 13;
  }
  return `${a.toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`;
}

function buildOf(html: string, assets: readonly PageAsset[]): string | null {
  const pages = /"buildId":"([\w.-]{4,80})"/.exec(html)?.[1];
  if (pages) return pages;
  const manifest = /\/_next\/static\/([\w-]{8,60})\/_(?:build|ssg)Manifest\.js/.exec(html)?.[1];
  if (manifest) return manifest;
  const flight = /\\?"b\\?":\\?"([\w-]{8,60})\\?"/.exec(html)?.[1];
  if (flight && /__next_f/.test(html)) return flight;
  const code = assets
    .filter((asset) => asset.type === 'script' || asset.type === 'style')
    .map((asset) => new URL(asset.url).pathname)
    .sort();
  return code.length ? fingerprint([...new Set(code)].join('\n')) : null;
}

export function developmentBuild(html: string, assets: readonly PageAsset[]): boolean {
  if (/"buildId":"development"|\/_next\/static\/(?:development|chunks\/(?:\[|%5B)turbopack(?:\]|%5D)|webpack\/webpack-hmr)|\/_next\/webpack-hmr/i.test(html)) return true;
  return assets.some((asset) => /\/@vite\/client(?:$|\?)|\/@react-refresh(?:$|\?)|\/webpack-dev-server\/|\/sockjs-node\/|\/_nuxt\/@vite\//.test(asset.url));
}

const MAX_ASSETS = 120;
const MAX_LINKS = 200;

export function readPage(html: string, base: string, headers: Record<string, string> = {}): PageFacts {
  const text = html.replace(/<!--[\s\S]*?-->/g, '');
  const assets = new Map<string, PageAsset>();
  const add = (value: string, type: AssetType) => {
    const url = absolute(value, base);
    if (url && !assets.has(url) && assets.size < MAX_ASSETS) assets.set(url, { url, type });
  };
  for (const match of text.matchAll(/<script\b([^>]*)>/gi)) {
    const attrs = attributes(match[1]);
    if (attrs.src) add(attrs.src, 'script');
  }
  const links = new Set<string>();
  for (const match of text.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = attributes(match[1]);
    const rel = (attrs.rel ?? '').toLowerCase();
    if (!attrs.href) continue;
    if (/\bstylesheet\b/.test(rel)) add(attrs.href, 'style');
    else if (/\bmodulepreload\b/.test(rel)) add(attrs.href, 'script');
    else if (/\bpreload\b/.test(rel)) add(attrs.href, attrs.as === 'script' ? 'script' : attrs.as === 'style' ? 'style' : attrs.as === 'font' ? 'font' : attrs.as === 'image' ? 'image' : 'other');
    else if (/\bicon\b/.test(rel)) add(attrs.href, 'image');
  }
  for (const match of text.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = attributes(match[1]);
    if (attrs.src) add(attrs.src, 'image');
  }
  const origin = new URL(base).origin;
  for (const match of text.matchAll(/<a\b([^>]*)>/gi)) {
    const url = absolute(attributes(match[1]).href ?? '', base);
    if (url && new URL(url).origin === origin && links.size < MAX_LINKS) links.add(url);
  }
  const metas = [...text.matchAll(/<meta\b([^>]*)>/gi)].map((match) => attributes(match[1]));
  const meta = (name: string) => metas.find((item) => (item.name ?? item.property ?? '').toLowerCase() === name)?.content ?? '';
  const generator = meta('generator').slice(0, 80);
  const list = [...assets.values()];
  return {
    title: decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    lang: attributes(/<html\b([^>]*)>/i.exec(text)?.[1] ?? '').lang ?? '',
    description: Boolean(meta('description')),
    viewport: Boolean(meta('viewport')),
    noindex: /noindex/i.test(meta('robots')) || /noindex/i.test(headers['x-robots-tag'] ?? ''),
    generator,
    assets: list,
    links: [...links],
    framework: frameworkOf(text, headers, generator, list),
    buildId: buildOf(text, list),
    development: developmentBuild(text, list),
  };
}
