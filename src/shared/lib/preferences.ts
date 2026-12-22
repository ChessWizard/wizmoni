'use client';

/**
 * Choices that belong to the person at this browser, not to the console: the theme and the
 * language. They live in a cookie this browser writes, so the server can render the right
 * one on the first paint and nothing is stored for anyone else.
 */
export type ThemeChoice = 'dark' | 'light' | 'system';

const YEAR = 31_536_000;

export function setPreferenceCookie(name: 'wizmoni_theme' | 'wizmoni_locale', value: string): void {
  document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${YEAR}; samesite=lax`;
}

export function showTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  root.dataset.themeChoice = choice;
  root.dataset.theme = choice === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : choice;
}

/** Apply a theme at once, without a reload; `system` follows the operating system. */
export function applyTheme(choice: ThemeChoice): void {
  showTheme(choice);
  setPreferenceCookie('wizmoni_theme', choice);
}

export function hasOwnTheme(): boolean {
  return /(?:^|;\s*)wizmoni_theme=(?:dark|light|system)(?:;|$)/.test(document.cookie);
}
