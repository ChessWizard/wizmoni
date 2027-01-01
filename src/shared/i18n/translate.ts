import { readCoded } from '@/core/format/coded';
import en from './messages/en.json';
import tr from './messages/tr.json';
import type { Locale } from './config';
import { DEFAULT_LOCALE, NUMBER_LOCALE } from './config';

export type MessageKey = keyof typeof en;
type Messages = Record<string, string>;
export type Params = Record<string, string | number>;

const CATALOGUES: Record<Locale, Messages> = { en, tr };

export interface Translator {
  (key: MessageKey, params?: Params): string;
  locale: Locale;
}

/**
 * Every user-visible string comes from a catalogue, and an entry is a whole sentence with
 * named holes — never a fragment joined in code, because Turkish inflects where English
 * does not.
 */
export function createTranslator(locale: Locale): Translator {
  const catalogue = CATALOGUES[locale] ?? CATALOGUES[DEFAULT_LOCALE];
  const fallback = CATALOGUES[DEFAULT_LOCALE];
  const translate = ((key: MessageKey, params?: Params) => fill(catalogue[key] ?? fallback[key] ?? String(key), locale, params)) as Translator;
  translate.locale = locale;
  return translate;
}

const numberFormats = new Map<Locale, Intl.NumberFormat>();

/** Numbers in a sentence follow the locale: 1,539.6 in English, 1.539,6 in Turkish. */
function show(value: string | number, locale: Locale): string {
  if (typeof value !== 'number') return value;
  let format = numberFormats.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(NUMBER_LOCALE[locale] ?? NUMBER_LOCALE[DEFAULT_LOCALE], { maximumFractionDigits: 2 });
    numberFormats.set(locale, format);
  }
  return format.format(value);
}

/** A parameter written as `msg:<key>` is itself a message, filled with the same parameters: a rule can name its reason in the reader's language. */
const NESTED = 'msg:';
const NESTED_DEPTH = 2;
const CODED = /^[a-z][\w-]*(?:\.[\w-]+)+ \{.*\}$/s;

function fill(template: string, locale: Locale, params?: Params, depth = 0): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in params)) return match;
    const value = params[name];
    if (typeof value === 'string' && value.startsWith(NESTED) && depth < NESTED_DEPTH) {
      const nested = catalogue(locale)[value.slice(NESTED.length)] ?? catalogue(DEFAULT_LOCALE)[value.slice(NESTED.length)];
      if (nested !== undefined) return fill(nested, locale, params, depth + 1);
    }
    if (typeof value === 'string' && CODED.test(value)) {
      const told = readCoded(value);
      const text = told ? (catalogue(locale)[told.key] ?? catalogue(DEFAULT_LOCALE)[told.key]) : undefined;
      if (told && text !== undefined) return fill(text, locale, told.params, depth + 1);
    }
    return show(value, locale);
  });
}

export function messageKeys(): string[] {
  return Object.keys(en);
}

export function catalogue(locale: Locale): Messages {
  return CATALOGUES[locale] ?? CATALOGUES[DEFAULT_LOCALE];
}

export function hasKey(key: string): boolean {
  return key in en;
}

/**
 * Translate a key chosen at runtime (a rule, a reason, a notification). Unknown keys
 * return the fallback rather than printing the key into the screen.
 */
export function ownText(error: string | null | undefined): string | null {
  return error ? translateDynamic(DEFAULT_LOCALE, error, undefined, error) : null;
}

export function translateDynamic(locale: Locale, key: string | null | undefined, params?: Params, fallbackText = ''): string {
  if (!key) return fallbackText;
  const template = catalogue(locale)[key] ?? catalogue(DEFAULT_LOCALE)[key];
  if (template !== undefined) return fill(template, locale, params);
  const told = key.includes('{') ? readCoded(key) : null;
  return told && hasKey(told.key) ? translateDynamic(locale, told.key, told.params, fallbackText) : fallbackText;
}

export function saidText(t: Translator, text: string): string {
  return translateDynamic(t.locale, text, undefined, text);
}
