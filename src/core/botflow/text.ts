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
const ANY_PLACE = /(\{\{[^{}]*\}\})/g;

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

export function fill(text: string, lookup: Lookup, format: TextFormat, write: (value: string, before: string, after: string) => string = (value) => value): string {
  return text.replace(SLOT, (whole: string, name: string, tail: string, at: number) => {
    if (name.startsWith('secret.')) return whole;
    let value = lookup(name) ?? '';
    let fallback = '';
    for (const part of tail.split('|').slice(1)) {
      const word = part.trim();
      if ((TEXT_FILTERS as readonly string[]).includes(word)) {
        if (value) value = filtered(value, word as TextFilter, format);
      } else fallback = word;
    }
    return write(value || fallback, text.slice(0, at), text.slice(at + whole.length));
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

export interface TemplatePlace {
  key: string;
  raw: string;
  name: string;
}

export interface TemplateText {
  parts: (string | TemplatePlace)[];
  places: TemplatePlace[];
  spots: string[];
}

export const PLACE_MARK = '\u0001';

const NUMBER_PLACE = /^\{\{\s*0*([1-9]\d{0,2})\s*\}\}$/;

function placeNumber(raw: string): string | null {
  return NUMBER_PLACE.exec(raw)?.[1] ?? null;
}

export function templateText(text: string, named: boolean): TemplateText {
  const pieces = text.split(ANY_PLACE);
  const taken = new Set(pieces.flatMap((piece) => placeNumber(piece) ?? []));
  let last = 0;
  const free = (): string => {
    do last += 1;
    while (taken.has(String(last)));
    return String(last);
  };
  const parts = pieces.filter(Boolean).map((piece): string | TemplatePlace => {
    const number = placeNumber(piece);
    if (number) return { key: number, raw: '', name: '' };
    const slot = piece.startsWith('{{') ? slotsOf(piece)[0] : undefined;
    if (!slot || slot.raw !== piece || slot.name.startsWith('secret.')) return piece;
    return { key: named ? slot.name : free(), raw: slot.raw, name: slot.name };
  });
  const found = parts.filter((part): part is TemplatePlace => typeof part !== 'string');
  const places = found.filter((place, index) => found.findIndex((other) => other.key === place.key) === index);
  if (!named) places.sort((left, right) => Number(left.key) - Number(right.key));
  return { parts, places, spots: found.map((place) => place.key) };
}

export function writeTemplate(parts: TemplateText['parts'], value: (place: TemplatePlace) => string): string {
  return parts.map((part) => (typeof part === 'string' ? part : value(part))).join('');
}

export function numberPlaces(text: string): string[] {
  return [...new Set((text.match(ANY_PLACE) ?? []).flatMap((raw) => placeNumber(raw) ?? []))];
}

export function strayPlaces(text: string): string[] {
  return [...new Set((text.match(ANY_PLACE) ?? []).filter((raw) => !placeNumber(raw) && slotsOf(raw)[0]?.raw !== raw))];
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

const ENCODED = /%[0-9a-f]{2}/i;
const URL_SAFE = /^(?:[\w\-.~!$&'()*+,;=:@/?#]|%[0-9a-f]{2})*$/i;

export function urlTail(value: string, before: string): string {
  const text = value.trim().replace(/[\ud800-\udfff]/gu, '');
  if (ENCODED.test(text) && URL_SAFE.test(text)) return text;
  const kept = !before.includes('?') ? /([/?=&#])/ : /[?&]$/.test(before) ? /([=&])/ : /(?!)/;
  return text
    .split(kept)
    .map((part) => (part.length === 1 && kept.test(part) ? part : encodeURIComponent(part)))
    .join('');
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
