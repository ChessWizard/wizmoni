#!/usr/bin/env node
/**
 * Builds and runs the API server the SDKs talk to. It is a Node.js program of its own, made from
 * the same source as the console but without Next.js, so it can run and scale apart from it.
 *
 *   node scripts/api.mjs build     one file in dist/api
 *   node scripts/api.mjs start     run what was built
 *   node scripts/api.mjs dev       build, run, and do both again on every change
 *   node scripts/api.mjs openapi   write docs/openapi.json from the route table
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ENTRY = 'src/api/main.ts';
export const BUILT = 'dist/api/server.mjs';
export const OPENAPI = 'docs/openapi.json';

const LEFT_OUT = [/^node:/, /^@prisma\/client/, 'pg-native', /^onnxruntime-web/, /^@huggingface\/tokenizers/];

const INTRO = `const __wizmoniSegments = (process.env.WIZMONI_BASE_PATH ?? '').trim().split('/').filter(Boolean);
const __wizmoniBasePath = __wizmoniSegments.length ? '/' + __wizmoniSegments.join('/') : '';`;

export function inputOptions(entry = ENTRY, root = ROOT) {
  return {
    input: join(root, entry),
    cwd: root,
    platform: 'node',
    external: LEFT_OUT,
    resolve: { alias: { '@': join(root, 'src') } },
    plugins: [{ name: 'no-session', resolveId: (id) => (id === '@/services/auth/session' ? join(root, 'src/api/no-session.ts') : null) }],
    transform: { define: { 'process.env.NEXT_PUBLIC_WIZMONI_BASE_PATH': '__wizmoniBasePath' } },
    logLevel: 'warn',
  };
}

function outputOptions(file) {
  return { file, format: 'esm', codeSplitting: false, sourcemap: true, intro: INTRO };
}

const UNWANTED = /[\\/]node_modules[\\/](?:next|react|react-dom)[\\/]/;

export async function bundle(entry, file) {
  const { rolldown } = await import('rolldown');
  const built = await rolldown(inputOptions(entry));
  const { output } = await built.write(outputOptions(file));
  await built.close();
  const chunk = output.find((item) => item.type === 'chunk');
  const strays = chunk.moduleIds.filter((id) => UNWANTED.test(id));
  if (strays.length) throw new Error(`The API server must run without Next.js and React, but its code reaches:\n  ${strays.slice(0, 10).join('\n  ')}`);
  return chunk;
}

function readEnv() {
  for (const name of ['.env.local', '.env']) {
    const file = join(ROOT, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

function run(file) {
  return spawn(process.execPath, ['--enable-source-maps', file], { cwd: ROOT, stdio: 'inherit' });
}

async function build() {
  const chunk = await bundle(ENTRY, join(ROOT, BUILT));
  console.log(`wizmoni API: built ${BUILT} (${Math.round(Buffer.byteLength(chunk.code) / 1024)} kB)`);
}

function start() {
  readEnv();
  const file = join(ROOT, BUILT);
  if (!existsSync(file)) {
    console.error('wizmoni API: nothing built yet. Run: npm run api:build');
    process.exit(1);
  }
  const child = run(file);
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code) => process.exit(code ?? 0));
}

async function dev() {
  readEnv();
  const { watch } = await import('rolldown');
  const file = join(ROOT, 'dist/api-dev/server.mjs');
  let child = null;
  const watcher = watch({ ...inputOptions(), output: outputOptions(file) });
  const restart = () => {
    const next = () => {
      child = run(file);
    };
    if (!child || child.exitCode !== null) return next();
    child.once('exit', next);
    child.kill('SIGTERM');
  };
  watcher.on('event', (event) => {
    if (event.code === 'ERROR') console.error(event.error);
    if (event.code === 'BUNDLE_END') void event.result.close().then(restart);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
      child?.kill(signal);
      void watcher.close().finally(() => process.exit(0));
    });
  }
}

/** The OpenAPI file as the code describes it right now. */
export async function openApiText() {
  const folder = mkdtempSync(join(tmpdir(), 'wizmoni-openapi-'));
  try {
    const file = join(folder, 'openapi.mjs');
    await bundle('src/core/api/openapi.ts', file);
    const { openApi } = await import(pathToFileURL(file).href);
    return `${JSON.stringify(openApi('v1'), null, 2)}\n`;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function openapi() {
  const file = join(ROOT, OPENAPI);
  writeFileSync(file, await openApiText());
  console.log(`wizmoni API: wrote ${relative(ROOT, file)}`);
}

const COMMANDS = { build, start, dev, openapi };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = COMMANDS[process.argv[2]];
  if (!command) {
    console.error(`usage: node scripts/api.mjs ${Object.keys(COMMANDS).join('|')}`);
    process.exit(1);
  }
  await command();
}
