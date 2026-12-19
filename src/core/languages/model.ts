export const LANGUAGES = ['tr', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ru', 'ar'] as const;
export type Language = (typeof LANGUAGES)[number];

export interface LanguageInfo {
  native: string;
  english: string;
  rtl: boolean;
  locale: string;
}

export const LANGUAGE_INFO: Record<Language, LanguageInfo> = {
  tr: { native: 'Türkçe', english: 'Turkish', rtl: false, locale: 'tr-TR' },
  en: { native: 'English', english: 'English', rtl: false, locale: 'en-US' },
  de: { native: 'Deutsch', english: 'German', rtl: false, locale: 'de-DE' },
  fr: { native: 'Français', english: 'French', rtl: false, locale: 'fr-FR' },
  es: { native: 'Español', english: 'Spanish', rtl: false, locale: 'es-ES' },
  it: { native: 'Italiano', english: 'Italian', rtl: false, locale: 'it-IT' },
  pt: { native: 'Português', english: 'Portuguese', rtl: false, locale: 'pt-BR' },
  nl: { native: 'Nederlands', english: 'Dutch', rtl: false, locale: 'nl-NL' },
  ru: { native: 'Русский', english: 'Russian', rtl: false, locale: 'ru-RU' },
  ar: { native: 'العربية', english: 'Arabic', rtl: true, locale: 'ar' },
};

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

export function orderedLanguages(values: Iterable<unknown>): Language[] {
  const wanted = new Set([...values].filter(isLanguage));
  return LANGUAGES.filter((code) => wanted.has(code));
}

export function languageName(code: Language): string {
  return LANGUAGE_INFO[code].english;
}
