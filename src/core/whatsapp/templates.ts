import type { TemplateButtonType, TemplateCategory, TemplateHeaderKind } from '../botflow/model';

export const TEMPLATE_LANGUAGES = [
  'af', 'sq', 'ar', 'ar_EG', 'ar_AE', 'ar_LB', 'ar_MA', 'ar_QA', 'az', 'be_BY', 'bn', 'bn_IN', 'bg', 'ca', 'zh_CN', 'zh_HK', 'zh_TW', 'hr', 'cs', 'da', 'prs_AF', 'nl', 'nl_BE',
  'en', 'en_GB', 'en_US', 'en_AE', 'en_AU', 'en_CA', 'en_GH', 'en_IE', 'en_IN', 'en_JM', 'en_MY', 'en_NZ', 'en_QA', 'en_SG', 'en_UG', 'en_ZA', 'et', 'fil', 'fi', 'fr', 'fr_BE', 'fr_CA', 'fr_CH', 'fr_CI', 'fr_MA',
  'ka', 'de', 'de_AT', 'de_CH', 'el', 'gu', 'ha', 'he', 'hi', 'hu', 'id', 'ga', 'it', 'ja', 'kn', 'kk', 'rw_RW', 'ko', 'ky_KG', 'lo', 'lv', 'lt', 'mk', 'ms', 'ml', 'mr', 'nb', 'ps_AF', 'fa', 'pl', 'pt_BR', 'pt_PT', 'pa', 'ro', 'ru', 'sr', 'si_LK', 'sk', 'sl',
  'es', 'es_AR', 'es_CL', 'es_CO', 'es_CR', 'es_DO', 'es_EC', 'es_HN', 'es_MX', 'es_PA', 'es_PE', 'es_ES', 'es_UY', 'sw', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'uz', 'vi', 'zu',
] as const;

export function knownLanguage(language: string): boolean {
  return (TEMPLATE_LANGUAGES as readonly string[]).includes(languageCode(language));
}

export const TEMPLATE_STATUSES = ['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'ARCHIVED', 'PENDING_DELETION', 'DELETED', 'LIMIT_EXCEEDED', 'UNKNOWN'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const TEMPLATE_QUALITIES = ['green', 'yellow', 'red', 'unknown'] as const;
export type TemplateQuality = (typeof TEMPLATE_QUALITIES)[number];

export type DefinedHeaderKind = Exclude<TemplateHeaderKind, 'none'> | 'other';

export interface DefinedPlace {
  key: string;
  example: string;
}

export interface DefinedText {
  text: string;
  places: DefinedPlace[];
}

export interface DefinedButton {
  type: TemplateButtonType | 'code';
  label: string;
  url: string;
  place: DefinedPlace | null;
  phone: string;
  formId: string;
  screen: string;
  example: string;
}

export interface DefinedCard {
  media: DefinedHeaderKind | null;
  body: DefinedText;
  buttons: DefinedButton[];
}

export interface TemplateDefinition {
  id: string;
  name: string;
  language: string;
  status: TemplateStatus;
  category: TemplateCategory;
  named: boolean;
  header: ({ kind: DefinedHeaderKind } & DefinedText) | null;
  body: DefinedText;
  footer: string;
  buttons: DefinedButton[];
  cards: DefinedCard[];
  offer: { text: string; expires: boolean } | null;
  quality: TemplateQuality;
  reason: string;
}

type Json = Record<string, unknown>;

const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const words = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const upper = (value: unknown): string => words(value).trim().toUpperCase();

const PLACE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export function spotsOf(text: string): string[] {
  return [...text.matchAll(PLACE)].map((match) => (/^\d+$/.test(match[1]) ? String(Number(match[1])) : match[1]));
}

export function placesOf(text: string): string[] {
  return [...new Set(spotsOf(text))];
}

export function fillPlaces(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(PLACE, (whole, key: string) => values.get(/^\d+$/.test(key) ? String(Number(key)) : key) ?? whole);
}

export function languageCode(value: string): string {
  const [language, region] = value.trim().replace(/-/g, '_').split('_');
  return region ? `${language.toLowerCase()}_${region.toUpperCase()}` : language.toLowerCase();
}

function definedText(text: string, positional: readonly unknown[], named: readonly unknown[]): DefinedText {
  const samples = new Map(named.map((item) => [words(record(item).param_name), words(record(item).example)] as const));
  const keys = placesOf(text);
  if (keys.every((key) => /^\d+$/.test(key))) keys.sort((left, right) => Number(left) - Number(right));
  return { text, places: keys.map((key) => ({ key, example: samples.get(key) ?? words(positional[Number(key) - 1]) })) };
}

function bodyOf(part: Json): DefinedText {
  const example = record(part.example);
  const rows = list(example.body_text);
  return definedText(words(part.text), Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows, list(example.body_text_named_params));
}

const HEADER_KIND: Record<string, DefinedHeaderKind> = { TEXT: 'text', IMAGE: 'image', VIDEO: 'video', DOCUMENT: 'document', LOCATION: 'location', PRODUCT: 'product' };

function headerOf(part: Json): TemplateDefinition['header'] {
  const kind = HEADER_KIND[upper(part.format) || (words(part.text) ? 'TEXT' : '')] ?? 'other';
  const example = record(part.example);
  return kind === 'text' ? { kind, ...definedText(words(part.text), list(example.header_text), list(example.header_text_named_params)) } : { kind, text: '', places: [] };
}

const BUTTON_TYPE: Record<string, DefinedButton['type']> = {
  QUICK_REPLY: 'reply',
  URL: 'link',
  PHONE_NUMBER: 'phone',
  COPY_CODE: 'copy',
  FLOW: 'form',
  REQUEST_CONTACT_INFO: 'contact',
  VOICE_CALL: 'call',
  CATALOG: 'catalog',
  MPM: 'products',
  OTP: 'code',
};

function buttonOf(value: unknown, login: boolean): DefinedButton {
  const raw = record(value);
  const type = BUTTON_TYPE[upper(raw.type)] ?? 'other';
  const url = words(raw.url);
  const example = Array.isArray(raw.example) ? words(raw.example[0]) : words(raw.example);
  const [key] = placesOf(url);
  const before = key === undefined ? url : url.slice(0, url.search(/\{\{/));
  return {
    type: login && type === 'link' ? 'code' : type,
    label: words(raw.text),
    url,
    place: key === undefined ? null : { key, example: example.startsWith(before) ? example.slice(before.length) : example },
    phone: words(raw.phone_number),
    formId: words(raw.flow_id),
    screen: words(raw.navigate_screen),
    example: type === 'copy' ? example : '',
  };
}

function componentsOf(value: unknown): Map<string, Json> {
  return new Map(
    list(value)
      .map(record)
      .map((part) => [upper(part.type), part] as const),
  );
}

function cardOf(value: unknown): DefinedCard {
  const parts = componentsOf(record(value).components);
  const header = parts.get('HEADER');
  return { media: header ? (headerOf(header)?.kind ?? null) : null, body: bodyOf(parts.get('BODY') ?? {}), buttons: list(parts.get('BUTTONS')?.buttons).map((button) => buttonOf(button, false)) };
}

function offerOf(part: Json | undefined): TemplateDefinition['offer'] {
  if (!part) return null;
  const inner = record(part.limited_time_offer);
  return { text: words(inner.text) || words(part.text), expires: inner.has_expiration !== false };
}

function categoryOf(value: unknown): TemplateCategory {
  const name = upper(value);
  return name === 'AUTHENTICATION' ? 'authentication' : name === 'MARKETING' ? 'marketing' : 'utility';
}

function qualityOf(value: unknown): TemplateQuality {
  const score = (words(record(value).score) || words(value)).toLowerCase();
  return (TEMPLATE_QUALITIES as readonly string[]).includes(score) ? (score as TemplateQuality) : 'unknown';
}

function statusOf(value: unknown): TemplateStatus {
  const status = upper(value);
  return (TEMPLATE_STATUSES as readonly string[]).includes(status) ? (status as TemplateStatus) : 'UNKNOWN';
}

export function readTemplate(value: unknown): TemplateDefinition | null {
  const raw = record(value);
  const parts = componentsOf(raw.components);
  const name = words(raw.name).trim();
  const language = words(raw.language) || words(record(raw.language).code);
  if (!name || !language || !parts.size) return null;
  const category = categoryOf(raw.category);
  const login = category === 'authentication';
  const header = parts.get('HEADER');
  const body = bodyOf(parts.get('BODY') ?? {});
  const head = header ? headerOf(header) : null;
  const buttons = list(parts.get('BUTTONS')?.buttons).map((button) => buttonOf(button, login));
  const keys = [...(head?.places ?? []), ...body.places].map((place) => place.key);
  const format = upper(raw.parameter_format);
  const reason = words(raw.rejected_reason);
  return {
    id: words(raw.id),
    name,
    language: languageCode(language),
    status: statusOf(raw.status),
    category,
    named: format ? format === 'NAMED' : keys.some((key) => !/^\d+$/.test(key)),
    header: head,
    body,
    footer: words(parts.get('FOOTER')?.text),
    buttons,
    cards: list(parts.get('CAROUSEL')?.cards).map(cardOf),
    offer: offerOf(parts.get('LIMITED_TIME_OFFER')),
    quality: qualityOf(raw.quality_score),
    reason: reason === 'NONE' ? '' : reason,
  };
}

export function readTemplates(value: unknown): TemplateDefinition[] {
  const items = Array.isArray(value) ? value : Array.isArray(record(value).data) ? (record(value).data as unknown[]) : [value];
  const seen = new Set<string>();
  return items.flatMap((item) => {
    const read = readTemplate(item);
    if (!read || seen.has(`${read.name}:${read.language}`)) return [];
    seen.add(`${read.name}:${read.language}`);
    return [read];
  });
}

export function pastedTemplates(text: string): TemplateDefinition[] {
  try {
    return readTemplates(JSON.parse(text));
  } catch {
    return [];
  }
}

export function sendable(definition: Pick<TemplateDefinition, 'status'>): boolean {
  return definition.status === 'APPROVED';
}
