import { cookies, headers } from 'next/headers';
import type { ColorMode } from '@/core/appearance/looks';
import { SURFACE_HEADER, isColorMode } from '@/core/appearance/looks';
import { storedAppearance } from './appearance';
import type { Locale } from '@/shared/i18n/config';
import { isLocale, LOCALES } from '@/shared/i18n/config';

/**
 * The language and theme are the person's own, chosen in this browser and kept in a cookie
 * it writes; nothing about them is stored on the server. Without a choice, the language
 * follows the browser's preferred languages and the theme is the one the owner set for the
 * console, dark at first.
 */
export async function getLocale(): Promise<Locale> {
  const jar = await cookies();
  const cookie = jar.get('wizmoni_locale')?.value;
  if (isLocale(cookie)) return cookie;
  const accepted = (await headers()).get('accept-language') ?? '';
  for (const part of accepted.split(',')) {
    const code = part.split(';')[0].trim().slice(0, 2).toLowerCase();
    if ((LOCALES as readonly string[]).includes(code)) return code as Locale;
  }
  return 'en';
}

export async function getTheme(): Promise<ColorMode> {
  const cookie = (await cookies()).get('wizmoni_theme')?.value;
  if (isColorMode(cookie)) return cookie;
  return (await headers()).get(SURFACE_HEADER) === 'console' ? (await storedAppearance()).mode : 'dark';
}
