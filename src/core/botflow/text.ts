import { isTimeZone } from '../flows/cron';

export function foldText(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').normalize('NFC');
}

export function wordKey(value: string): string {
  return foldText(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function isWord(said: string, words: readonly string[]): boolean {
  const key = wordKey(said);
  return Boolean(key) && words.some((word) => wordKey(word) === key);
}

export function hasWord(said: string, words: readonly string[]): boolean {
  const key = ` ${wordKey(said)} `;
  return words.some((word) => {
    const wanted = wordKey(word);
    return Boolean(wanted) && key.includes(` ${wanted} `);
  });
}

export const TEXT_FILTERS = ['time', 'date', 'datetime', 'upper', 'lower', 'masked', 'number', 'list'] as const;
export type TextFilter = (typeof TEXT_FILTERS)[number];

export interface TextFormat {
  locale: string;
  timeZone: string;
}

export function formatFor(locale: 'en' | 'tr', timeZone: string): TextFormat {
  return { locale: locale === 'tr' ? 'tr-TR' : 'en-GB', timeZone: timeZone && isTimeZone(timeZone) ? timeZone : locale === 'tr' ? 'Europe/Istanbul' : 'UTC' };
}

const SLOT = /\{\{\s*([A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)?)\s*((?:\|[^{}|]*)*)\}\}/g;

function moment(value: string): Date | null {
  const at = /^\d{10,}$/.test(value) ? new Date(Number(value)) : new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

export function formatMoment(at: Date, kind: 'time' | 'date' | 'datetime', format: TextFormat): string {
  const options: Intl.DateTimeFormatOptions = { timeZone: format.timeZone, ...(kind === 'time' ? {} : { day: '2-digit', month: '2-digit', year: 'numeric' }), ...(kind === 'date' ? {} : { hour: '2-digit', minute: '2-digit' }) };
  try {
    return at.toLocaleString(format.locale, options);
  } catch {
    return at.toLocaleString('en', { ...options, timeZone: 'UTC' });
  }
}

export function masked(value: string): string {
  if (value.length <= 4) return '•'.repeat(value.length);
  return `${'•'.repeat(Math.min(8, value.length - 4))}${value.slice(-4)}`;
}

function filtered(value: string, filter: TextFilter, format: TextFormat): string {
  if (filter === 'upper') return value.toLocaleUpperCase(format.locale);
  if (filter === 'lower') return value.toLocaleLowerCase(format.locale);
  if (filter === 'masked') return masked(value);
  if (filter === 'list')
    return value
      .split(/,\s+|\n/)
      .filter((item) => item.trim())
      .map((item) => `• ${item.trim()}`)
      .join('\n');
  if (filter === 'number') {
    const number = Number(value);
    return value.trim() && Number.isFinite(number) ? number.toLocaleString(format.locale, { maximumFractionDigits: 2 }) : value;
  }
  const at = moment(value);
  return at ? formatMoment(at, filter, format) : value;
}

export type Lookup = (name: string) => string | undefined;

export function fill(text: string, lookup: Lookup, format: TextFormat, write: (value: string) => string = (value) => value): string {
  return text.replace(SLOT, (whole, name: string, tail: string) => {
    if (name.startsWith('secret.')) return whole;
    let value = lookup(name) ?? '';
    let fallback = '';
    for (const part of tail.split('|').slice(1)) {
      const word = part.trim();
      if ((TEXT_FILTERS as readonly string[]).includes(word)) {
        if (value) value = filtered(value, word as TextFilter, format);
      } else fallback = word;
    }
    return write(value || fallback);
  });
}

export interface Slot {
  raw: string;
  name: string;
}

export function slotsOf(text: string): Slot[] {
  return [...text.matchAll(SLOT)].map((match) => ({ raw: match[0], name: match[1] }));
}

export function namesIn(text: string): string[] {
  return [...new Set(slotsOf(text).map((slot) => slot.name))];
}

export function numbered(text: string): { text: string; slots: Slot[] } {
  const slots: Slot[] = [];
  const out = text.replace(SLOT, (raw, name: string) => `{{${slots.push({ raw, name })}}}`);
  return { text: out, slots };
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '0123456789';

export function codeFrom(pattern: string, random: () => number): string {
  const pick = (from: string) => from[Math.min(from.length - 1, Math.floor(random() * from.length))];
  return pattern.replace(/[#?*]/g, (mark) => pick(mark === '#' ? DIGITS : mark === '?' ? LETTERS : LETTERS + DIGITS));
}

export function clip(value: string, max: number): string {
  const glyphs = [...value];
  if (value.length <= max) return value;
  let out = '';
  for (const glyph of glyphs) {
    if (out.length + glyph.length > max - 1) break;
    out += glyph;
  }
  return `${out.trimEnd()}…`;
}

export function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function readPath(data: unknown, path: string): unknown {
  let at: unknown = data;
  for (const part of path
    .trim()
    .replace(/^\$\.?/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean)) {
    if (at === null || typeof at !== 'object') return undefined;
    at = Array.isArray(at) ? at[Number(part)] : (at as Record<string, unknown>)[part];
  }
  return at;
}

export function plainValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object')) return value.map((item) => plainValue(item)).join(', ');
  return JSON.stringify(value);
}
