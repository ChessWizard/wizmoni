import type { SdkToken, WidgetPart } from './manifest';
import type { Settings } from './settings';

const BOTH = /^light-dark\((.*)\)$/is;

/** A color that is another one in the dark, taken apart; null when it is the same in both. */
export function splitModes(value: string): [light: string, dark: string] | null {
  const inside = BOTH.exec(value.trim())?.[1];
  if (inside === undefined) return null;
  let depth = 0;
  for (let at = 0; at < inside.length; at += 1) {
    if (inside[at] === '(') depth += 1;
    else if (inside[at] === ')') depth -= 1;
    else if (inside[at] === ',' && depth === 0) return [inside.slice(0, at).trim(), inside.slice(at + 1).trim()];
    if (depth < 0) return null;
  }
  return null;
}

export const joinModes = (light: string, dark: string): string => (light === dark ? light : `light-dark(${light}, ${dark})`);

export type Paints = Record<`--${string}`, string>;

const isText = (value: unknown): value is string => typeof value === 'string';

/** What every color and measure of the theme is while nobody changes it: what the look brings, or what the SDK makes of the others. */
export function usualTokens(part: WidgetPart, settings: Settings, isDark: boolean): Record<string, string> {
  const name = settings.preset ?? part.options.find((option) => option.name === 'preset')?.fallback;
  const preset = part.theme.presets.find((item) => item.value === name) ?? part.theme.presets[0];
  const brought = preset ? { ...preset.shape, ...(isDark ? preset.dark : preset.light) } : {};
  const usual = Object.fromEntries(part.theme.tokens.map((token) => [token.name, brought[token.name] ?? token.fallback]));
  return isText(settings.accent) && settings.accent ? { ...usual, accent: settings.accent } : usual;
}

const inside = (token: SdkToken): `--${string}` => `--${token.variable.replace(/^--(?:wz-)?/, '')}`;

/** The same as variables, the way the formulas of the SDK speak of them, with what was changed. */
export function paintsOf(part: WidgetPart, settings: Settings, isDark: boolean): Paints {
  const usual = usualTokens(part, settings, isDark);
  const own = (settings[part.theme.option] ?? {}) as Record<string, string>;
  return Object.fromEntries(part.theme.tokens.map((token) => {
    const value = own[token.name] ?? usual[token.name];
    return [inside(token), splitModes(value)?.[isDark ? 1 : 0] ?? value];
  }));
}
