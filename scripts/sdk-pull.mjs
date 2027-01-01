#!/usr/bin/env node
/**
 * Brings the SDK that ships with wizmoni up to date: three files the browser loads when someone opens the SDK section.
 *
 *   npm run sdk:pull -- ../wizmoni-sdk     from a checkout, after `npm run build` there
 *   npm run sdk:pull -- 0.1.0              a published version
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SHIPPED = 'public/wizmoni-sdk';
export const LIST = 'src/core/sdk/bundled.ts';
const FILES = { 'dist/cdn/chat.js': 'chat.js', 'dist/cdn/lab.js': 'lab.js', 'dist/manifest.json': 'manifest.json' };

async function read(from, path) {
  if (!/^\d+\.\d+\.\d+/.test(from)) return readFileSync(resolve(from, path));
  const response = await fetch(`https://cdn.jsdelivr.net/npm/@wizmoni/sdk@${from}/${path}`);
  if (!response.ok) throw new Error(`${path} of ${from} answered ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

const quoted = (text) => `'${String(text).replace(/[\\']/g, '\\$&')}'`;

export function listOf(version, files, sections) {
  const rows = files.map(({ path, name, size, hash }) => `    '${path}': { address: '/wizmoni-sdk/${name}', size: ${size}, hash: '${hash}' },`);
  return ["import type { ShippedSdk } from './versions';", '', '/** The SDK that ships with wizmoni. Written by `npm run sdk:pull`. */', 'export const SHIPPED_SDK: ShippedSdk = {', `  version: '${version}',`, `  sections: [${sections.map(({ id, icon, name }) => `{ id: ${quoted(id)}, icon: ${quoted(icon)}, name: { en: ${quoted(name.en)}, tr: ${quoted(name.tr)} } }`).join(', ')}],`, '  files: {', ...rows, '  },', '};', ''].join('\n');
}

export const hashOf = (content) => createHash('sha256').update(content).digest('base64');

async function pull(from) {
  const files = [];
  for (const [path, name] of Object.entries(FILES)) {
    const content = await read(from, path);
    files.push({ path, name, content, size: content.length, hash: hashOf(content) });
  }
  const { version, format, products } = JSON.parse(files.at(-1).content.toString('utf8'));
  if (format !== 1) throw new Error(`This wizmoni reads format 1 of the manifest, and ${version} has ${format}.`);
  mkdirSync(join(ROOT, SHIPPED), { recursive: true });
  for (const { name, content } of files) writeFileSync(join(ROOT, SHIPPED, name), content);
  writeFileSync(join(ROOT, LIST), listOf(version, files, products.map(({ id, icon, name }) => ({ id, icon, name }))));
  return { version, bytes: files.reduce((all, file) => all + file.size, 0) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const from = process.argv[2];
  if (!from) {
    console.error('Name a checkout of wizmoni-sdk or a published version: npm run sdk:pull -- ../wizmoni-sdk');
    process.exit(1);
  }
  const { version, bytes } = await pull(from);
  console.log(`wizmoni now ships @wizmoni/sdk ${version} (${Math.round(bytes / 1000)} kB).`);
}
