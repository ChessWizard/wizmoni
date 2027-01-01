import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const MENUS = ['rail-backdrop'];

function screens(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? screens(path) : entry.endsWith('.tsx') ? [path] : [];
  });
}

const backdrops = screens('src').flatMap((path) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => /className="[\w-]*backdrop"/.test(line) && !MENUS.some((name) => line.includes(name)))
    .map((line) => ({ path, line: line.trim() })),
);

describe('dialogs', () => {
  it('finds the dialogs of the console', () => {
    expect(backdrops.length).toBeGreaterThanOrEqual(3);
  });

  it('stay open when someone clicks beside them', () => {
    expect(backdrops.filter(({ line }) => /on(?:Click|MouseDown|PointerDown|MouseUp|PointerUp)=\{[^}]*(?:close|Close|dismiss|setOpen)/.test(line))).toEqual([]);
  });

  it('keep the caret where it was', () => {
    expect(backdrops.filter(({ line }) => !line.includes('onMouseDown={holdFocus}'))).toEqual([]);
  });
});
