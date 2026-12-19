import type { HelpLanguage } from '@/core/help/model';
import { HELP_SITE_TEXT } from '@/core/help/site-text';
import { LANGUAGE_INFO } from '@/core/languages/model';
import type { Locale } from '@/shared/i18n/config';
import type { MessageKey, Params, Translator } from '@/shared/i18n/translate';
import { createTranslator } from '@/shared/i18n/translate';

export function appLocaleOf(language: HelpLanguage): Locale {
  return language === 'tr' ? 'tr' : 'en';
}

export function siteTranslator(language: HelpLanguage): Translator {
  if (language === 'en' || language === 'tr') return createTranslator(language);
  const english = createTranslator('en');
  const table: Partial<Record<string, string>> = HELP_SITE_TEXT[language];
  const numbers = new Intl.NumberFormat(LANGUAGE_INFO[language].locale);
  const translate = ((key: MessageKey, params?: Params) => {
    const text = table[key];
    if (text === undefined) return english(key, params);
    return text.replace(/\{(\w+)\}/g, (match: string, name: string) => {
      const value = params?.[name];
      if (value === undefined) return match;
      return typeof value === 'number' ? numbers.format(value) : value;
    });
  }) as Translator;
  translate.locale = 'en';
  return translate;
}

export function languageLabel(code: HelpLanguage, reader: HelpLanguage): string {
  try {
    return new Intl.DisplayNames([LANGUAGE_INFO[reader].locale], { type: 'language' }).of(code) ?? LANGUAGE_INFO[code].native;
  } catch {
    return LANGUAGE_INFO[code].native;
  }
}
