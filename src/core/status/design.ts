export const STATUS_THEMES = ['classic', 'midnight', 'minimal', 'corporate', 'contrast', 'terminal'] as const;
export type StatusTheme = (typeof STATUS_THEMES)[number];

export const STATUS_LAYOUTS = ['standard', 'compact', 'cards'] as const;
export type StatusLayout = (typeof STATUS_LAYOUTS)[number];

export const ACCENT_COLOR = /^#[0-9a-f]{6}$/;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;

export function readTheme(value: unknown): StatusTheme {
  return (STATUS_THEMES as readonly unknown[]).includes(value) ? (value as StatusTheme) : 'classic';
}

export function readLayout(value: unknown): StatusLayout {
  return (STATUS_LAYOUTS as readonly unknown[]).includes(value) ? (value as StatusLayout) : 'standard';
}

export function readAccent(value: unknown): string | null {
  return typeof value === 'string' && ACCENT_COLOR.test(value) ? value : null;
}

export function normalizeDomain(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, '')
    .replace(/\.+$/, '');
}

export function isValidDomain(domain: string): boolean {
  if (!domain || domain.length > 253) return false;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  if (!TOP_LEVEL.test(labels[labels.length - 1])) return false;
  return !['localhost', 'local', 'internal', 'test', 'invalid', 'example'].includes(labels[labels.length - 1]);
}

export function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const first = value.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return null;
  if (first.startsWith('[')) return first.slice(0, first.indexOf(']') + 1) || null;
  return first.replace(/:\d+$/, '').replace(/\.+$/, '') || null;
}

export function sameHost(url: string | null | undefined, domain: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).hostname.toLowerCase() === domain;
  } catch {
    return false;
  }
}
