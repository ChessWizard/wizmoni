export const LOCALES = ['en', 'tr'] as const;
export type Locale = (typeof LOCALES)[number];

/** English is the default, as the project's documentation is. */
export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'en' || value === 'tr';
}

export const LOCALE_LABEL: Record<Locale, string> = { en: 'EN', tr: 'TR' };

/** The BCP 47 tag number formatting uses. */
export const NUMBER_LOCALE: Record<Locale, string> = { en: 'en-US', tr: 'tr-TR' };
