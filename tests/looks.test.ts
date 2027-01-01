import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Look } from '@/core/appearance/looks';
import { DEFAULT_LOOK, LOOKS, LOOK_LAYOUT, LOOK_LAYOUTS, appearanceInputSchema, isConsolePage, parseAppearance, previewLook } from '@/core/appearance/looks';

type Rgba = [number, number, number, number];
type Mode = 'dark' | 'light';

const BASE = readFileSync('src/shared/design-system/wizmoni.css', 'utf8');
const LOOKS_CSS = readFileSync('src/shared/design-system/looks.css', 'utf8');

function blocks(css: string, wanted: (selector: string) => boolean): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((match) => match[1].split(',').some((selector) => wanted(selector.trim()))).map((match) => match[2]);
}

function tokensOf(look: Look, mode: Mode): Map<string, string> {
  const tokens = new Map<string, string>();
  const sources = [
    ...blocks(BASE, (selector) => selector === ':root' || selector === `[data-theme="${mode}"]`),
    ...blocks(LOOKS_CSS, (selector) => selector === `[data-look="${look}"]` || selector === `[data-look="${look}"][data-theme="${mode}"]`),
  ];
  for (const body of sources) for (const match of body.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) tokens.set(match[1], match[2].trim());
  return tokens;
}

function resolve(value: string, tokens: Map<string, string>, depth = 0): string {
  if (depth > 12) throw new Error(`loop in ${value}`);
  const match = /var\(--([\w-]+)\)/.exec(value);
  if (!match) return value;
  const found = tokens.get(match[1]);
  if (!found || found === 'initial') throw new Error(`no value for --${match[1]}`);
  return resolve(value.replace(match[0], found), tokens, depth + 1);
}

function parse(color: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex) return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16), 1];
  const parts = /^rgba?\(([^)]+)\)$/.exec(color)?.[1].split(',').map((part) => Number(part.trim()));
  if (parts && parts.length >= 3 && parts.every(Number.isFinite)) return [parts[0], parts[1], parts[2], parts[3] ?? 1];
  throw new Error(`not a color: ${color}`);
}

function over(top: Rgba, under: Rgba): Rgba {
  return [0, 1, 2].map((index) => top[index] * top[3] + under[index] * (1 - top[3])).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const channel = (value: number) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(text: Rgba, ground: Rgba): number {
  const [a, b] = [luminance(over(text, ground)), luminance(ground)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function colorsIn(value: string): Rgba[] {
  return [...value.matchAll(/#[0-9a-f]{6}\b|rgba?\([^)]+\)/gi)].map((match) => parse(match[0]));
}

function grounds(tokens: Map<string, string>): Map<string, Rgba> {
  const color = (name: string) => resolve(`var(--${name})`, tokens);
  const page = parse(color('bg-0'));
  const sky = tokens.get('body-bg') === 'initial' || !tokens.get('body-bg') ? [page] : [page, ...colorsIn(resolve(tokens.get('body-bg') ?? '', tokens)).map((stop) => over(stop, page))];
  const found = new Map<string, Rgba>([
    ['bg-0', page],
    ['bg-1', parse(color('bg-1'))],
    ['bg-2', parse(color('bg-2'))],
    ['bg-3', parse(color('bg-3'))],
  ]);
  const panel = tokens.get('panel-bg') === 'transparent' ? null : colorsIn(resolve('var(--panel-bg)', tokens));
  sky.forEach((ground, index) => {
    found.set(`sky ${index}`, ground);
    panel?.forEach((layer, at) => found.set(`panel ${at} on sky ${index}`, over(layer, ground)));
  });
  return found;
}

const CASES = LOOKS.flatMap((look) => (['dark', 'light'] as const).map((mode) => [look, mode] as const));

describe('console themes', () => {
  it.each(CASES)('%s in %s is readable everywhere', (look, mode) => {
    const tokens = tokensOf(look, mode);
    const color = (name: string) => parse(resolve(`var(--${name})`, tokens));
    const least = look === 'contrast' ? 7 : 4.5;
    const weak: string[] = [];
    const check = (label: string, text: Rgba, ground: Rgba, minimum = least) => {
      const ratio = contrast(text, ground);
      if (ratio < minimum) weak.push(`${label}: ${ratio.toFixed(2)} < ${minimum}`);
    };
    for (const [name, ground] of grounds(tokens)) {
      for (const text of ['text-1', 'text-2', 'text-3', 'accent', 'ok', 'warn', 'crit', 'info']) check(`${text} on ${name}`, color(text), ground);
      for (const tone of ['ok', 'warn', 'crit', 'info']) check(`${tone} chip on ${name}`, color(tone), over(color(`${tone}-bg`), ground));
      check(`accent chip on ${name}`, color('accent'), over(color('accent-soft'), ground));
    }
    const primary = tokens.get('primary-bg') === 'initial' ? [color('accent'), color('accent-2')] : colorsIn(resolve('var(--primary-bg)', tokens));
    const label = tokens.get('primary-text') === 'initial' ? parse('#ffffff') : color('primary-text');
    for (const stop of primary) check('primary button', label, stop);
    expect(weak).toEqual([]);
  });

  it('gives every look its own colors in both modes and one of the four layouts', () => {
    for (const mode of ['dark', 'light'] as const) {
      const signatures = LOOKS.map((look) => {
        const tokens = tokensOf(look, mode);
        return ['bg-0', 'accent', 'panel-bg'].map((name) => tokens.get(name)).join('|');
      });
      expect(new Set(signatures).size).toBe(LOOKS.length);
    }
    expect(new Set(Object.values(LOOK_LAYOUT))).toEqual(new Set(LOOK_LAYOUTS));
    for (const look of LOOKS) if (look !== DEFAULT_LOOK) for (const mode of ['dark', 'light']) expect(LOOKS_CSS).toContain(`[data-look="${look}"][data-theme="${mode}"]`);
  });

  it('starts at the original look and survives a stored value it does not know', () => {
    expect(parseAppearance(null)).toEqual({ look: 'observatory', mode: 'dark', changedAt: null, changedBy: null });
    expect(parseAppearance({ look: 'neon', mode: 'system', changedAt: 5, changedBy: 'Wizard' })).toEqual({ look: 'observatory', mode: 'system', changedAt: 5, changedBy: 'Wizard' });
    expect(appearanceInputSchema.safeParse({ look: 'neon', mode: 'dark' }).success).toBe(false);
  });

  it('lets only the owner try a look, and never styles public pages', () => {
    expect(previewLook('glass', 'observatory', 'OWNER')).toBe('glass');
    expect(previewLook('glass', 'observatory', 'ADMIN')).toBeNull();
    expect(previewLook('glass', 'glass', 'OWNER')).toBeNull();
    expect(previewLook('nope', 'observatory', 'OWNER')).toBeNull();
    expect(['/', '/projects', '/p/shop/help', '/login', '/oncall', '/deliveries', '/statusboard'].map(isConsolePage)).toEqual([true, true, true, true, true, true, true]);
    expect(['/status/shop', '/help/shop/en', '/d/token', '/help'].map(isConsolePage)).toEqual([false, false, false, false]);
  });
});
