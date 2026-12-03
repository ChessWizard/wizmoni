/**
 * The path wizmoni is served under, such as /wizmoni behind a proxy that shares one host
 * between several applications, or nothing at the root.
 *
 * Next.js writes its base path into the build. The image is built once with a placeholder
 * in its place, and at start the entrypoint runs this file to write the base path asked for
 * by WIZMONI_BASE_PATH (or nothing) over the placeholder, so one image serves at the root
 * and under any path. The value applied is kept next to the build; a container asked for a
 * different one afterwards stops and says to recreate it, since the placeholder is gone.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PLACEHOLDER = '/__wizmoni_base__';
export const MARKER = '.wizmoni-base-path';

const SEGMENT = /^[A-Za-z0-9._~-]+$/;

/** '' for the root, else '/a' or '/a/b': one leading slash, no trailing slash. Throws on anything else. */
export function normalizeBasePath(value) {
  const raw = (value ?? '').trim();
  const segments = raw.split('/').filter(Boolean);
  if (segments.length === 0) return '';
  for (const segment of segments) {
    if (!SEGMENT.test(segment) || segment === '.' || segment === '..') {
      throw new Error(`WIZMONI_BASE_PATH "${raw}" may hold only letters, digits and . _ ~ - between slashes, for example /wizmoni`);
    }
  }
  return `/${segments.join('/')}`;
}

/**
 * Writes the base path over every placeholder in a text. The placeholder also appears with
 * its slash escaped, inside route patterns and JSON written into JavaScript, so each slash
 * of the base path takes the same escaping; at the root the placeholder and its escaping go.
 */
export function rewriteText(text, basePath) {
  const segments = basePath.split('/').filter(Boolean);
  const token = PLACEHOLDER.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(\\\\*)/${token}`, 'g'), (_match, escape) => segments.map((segment) => `${escape}/${segment}`).join(''));
}

function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'cache') yield* files(path);
    } else if (entry.isFile()) yield path;
  }
}

/**
 * Applies the base path to a standalone build in root (server.js and .next). Returns what it
 * did: 'applied', 'unchanged' when that base path is already in place, or 'unbuilt' when the
 * build has no placeholder and was made with its base path fixed.
 */
export function applyBasePath(root, basePath) {
  const next = join(root, '.next');
  const marker = join(next, MARKER);
  if (existsSync(marker)) {
    const applied = readFileSync(marker, 'utf8');
    if (applied === basePath) return { result: 'unchanged', files: 0, left: [] };
    throw new Error(
      `this container already serves at "${applied || '/'}" and cannot move to "${basePath || '/'}"; recreate it (docker compose up -d --force-recreate)`,
    );
  }
  const needle = Buffer.from(PLACEHOLDER.slice(1));
  const candidates = [join(root, 'server.js'), ...files(next)].filter((path) => existsSync(path));
  let changed = 0;
  const left = [];
  for (const path of candidates) {
    if (statSync(path).size > 64 * 1024 * 1024) continue;
    const bytes = readFileSync(path);
    if (bytes.indexOf(needle) === -1) continue;
    const text = bytes.toString('utf8');
    const rewritten = rewriteText(text, basePath);
    if (rewritten.includes(needle.toString())) left.push(path);
    writeFileSync(path, rewritten);
    changed += 1;
  }
  if (changed === 0) return { result: 'unbuilt', files: 0, left };
  writeFileSync(marker, basePath);
  return { result: 'applied', files: changed, left };
}

function main() {
  const root = process.argv[2] ?? process.cwd();
  let basePath;
  try {
    basePath = normalizeBasePath(process.env.WIZMONI_BASE_PATH);
    const outcome = applyBasePath(root, basePath);
    if (outcome.result === 'applied') console.log(`wizmoni: serving at ${basePath || '/'}`);
    if (outcome.result === 'unbuilt' && basePath) {
      console.error('wizmoni: this build has no base path placeholder, so WIZMONI_BASE_PATH cannot be applied');
      process.exit(1);
    }
    for (const path of outcome.left) console.error(`wizmoni: a base path placeholder is left in ${path}`);
  } catch (error) {
    console.error(`wizmoni: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
