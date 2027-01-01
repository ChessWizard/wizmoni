import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The layers: core ← services ← features ← app, with shared beside them for UI and i18n.
 * api is the other way in: a server of its own on the same services and features, without Next.js.
 * core is pure logic with no I/O; shared never reaches into services or features; a
 * client component never imports server code.
 */
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === 'generated' ? [] : files(path);
    return /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

/** Imports that end up in the compiled module; `import type` is erased and pulls in no code. */
function imports(path: string, withTypes = true): string[] {
  const text = readFileSync(path, 'utf8');
  const statements = [...text.matchAll(/^\s*import\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/gm)]
    .filter((match) => withTypes || !match[1])
    .map((match) => match[2]);
  const dynamic = [...text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1]);
  return [...statements, ...dynamic];
}

const SRC = 'src';
const all = files(SRC);
const under = (layer: string) => all.filter((path) => relative(SRC, path).startsWith(`${layer}/`));

function violations(layer: string, forbidden: RegExp): string[] {
  return under(layer).flatMap((path) => imports(path).filter((target) => forbidden.test(target)).map((target) => `${relative(SRC, path)} → ${target}`));
}

describe('layering', () => {
  it('keeps core pure', () => {
    expect(violations('core', /^(@\/(services|features|shared|app|api)|node:|next|react|@prisma|@nats-io|@anthropic-ai)/)).toEqual([]);
  });

  it('keeps shared free of server code and features', () => {
    expect(violations('shared', /^@\/(services|features|app|api)/)).toEqual([]);
  });

  it('keeps services below features and screens', () => {
    expect(violations('services', /^@\/(features|app|api)/)).toEqual([]);
  });

  it('keeps features below the routes', () => {
    expect(violations('features', /^@\/(app|api)/)).toEqual([]);
  });

  it('keeps the API server and the console apart', () => {
    expect(violations('app', /^@\/api/)).toEqual([]);
    expect(violations('api', /^(@\/app|next|react)/)).toEqual([]);
  });

  it('runs the API server without Next.js, React or a screen', () => {
    const reached = new Set<string>();
    const outside = new Set<string>();
    const queue = [join(SRC, 'api/main.ts')];
    while (queue.length) {
      const path = queue.pop() as string;
      if (reached.has(path)) continue;
      reached.add(path);
      for (const target of imports(path, false)) {
        if (target === '@/services/auth/session') continue;
        const base = target.startsWith('@/') ? join(SRC, target.slice(2)) : target.startsWith('.') ? join(path, '..', target) : null;
        if (!base) outside.add(target);
        else queue.push(...[`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].filter((file) => all.includes(file)));
      }
    }
    expect([...outside].filter((target) => /^(next|react)(\/|$)/.test(target))).toEqual([]);
    expect([...reached].filter((path) => path.endsWith('.tsx') || path.startsWith(join(SRC, 'app/')))).toEqual([]);
    expect(reached.size).toBeGreaterThan(200);
  });

  it('never imports server code into a client component', () => {
    const offenders = all
      .filter((path) => /^\s*['"]use client['"]/.test(readFileSync(path, 'utf8')))
      .flatMap((path) => imports(path, false).filter((target) => /^@\/services\//.test(target) || target === '@prisma/client').map((target) => `${relative(SRC, path)} → ${target}`));
    expect(offenders).toEqual([]);
  });

  it('writes no stray console output from libraries and screens', () => {
    const noisy = all.filter((path) => !relative(SRC, path).startsWith('services/scheduler/') && /console\.(log|debug)\(/.test(readFileSync(path, 'utf8')));
    expect(noisy.map((path) => relative(SRC, path))).toEqual([]);
  });
});
