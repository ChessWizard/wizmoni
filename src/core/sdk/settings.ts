import type { SdkField, SdkOperation, SdkOption, WidgetPart } from './manifest';
import { sampleOf } from './manifest';

export type Settings = Record<string, unknown>;

export const TEXT_MAX = 200_000;
const LIST_MAX = 100;
const PLACE = /^\s*(\d{1,3}(?:\.\d+)?)%\s+(\d{1,3}(?:\.\d+)?)%\s*$/;
const PICTURE = /^(?:https?:\/\/|data:(?:image|video)\/|picture:|\.{0,2}\/)?[^\s<>"]+$/i;

export function readPlace(value: unknown): { left: number; top: number } | null {
  const found = typeof value === 'string' ? PLACE.exec(value) : null;
  const [left, top] = [Number(found?.[1]), Number(found?.[2])];
  return found && left <= 100 && top <= 100 ? { left, top } : null;
}

const share = (value: number) => `${Math.round(Math.min(100, Math.max(0, value)) * 10) / 10}%`;
export const writePlace = ({ left, top }: { left: number; top: number }): string => `${share(left)} ${share(top)}`;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const cut = (value: string) => value.slice(0, TEXT_MAX);

/** The value of an option as the SDK takes it, or undefined when it says nothing. */
export function cleanValue(option: Pick<SdkOption, 'kind' | 'choices'>, value: unknown): unknown {
  switch (option.kind) {
    case 'flag':
      return typeof value === 'boolean' ? value : undefined;
    case 'number': {
      const number = typeof value === 'string' && value.trim() ? Number(value) : value;
      return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : undefined;
    }
    case 'choice':
      if (typeof value !== 'string' || !value) return undefined;
      return !option.choices || option.choices.some((choice) => choice.value === value) ? value : undefined;
    case 'list': {
      if (!Array.isArray(value)) return undefined;
      const rows = value.filter((row): row is string => typeof row === 'string' && row.trim() !== '').map(cut).slice(0, LIST_MAX);
      return rows.length ? rows : undefined;
    }
    case 'teaser':
      if (value === false) return false;
      return typeof value === 'string' && value.trim() ? cut(value) : undefined;
    case 'color':
      return typeof value === 'string' && value.trim() && value.length <= 200 ? value.trim() : undefined;
    case 'place': {
      const place = readPlace(value);
      return place ? writePlace(place) : undefined;
    }
    case 'picture':
      return typeof value === 'string' && PICTURE.test(value.trim()) ? cut(value.trim()) : undefined;
    case 'choices': {
      if (!Array.isArray(value)) return undefined;
      const known = option.choices?.map((choice) => choice.value);
      const rows = (value as unknown[]).filter((row): row is string => typeof row === 'string' && row !== '');
      const chosen = known ? known.filter((name) => rows.includes(name)) : [...new Set(rows)];
      return chosen.length || !value.length ? chosen : undefined;
    }
    default:
      return typeof value === 'string' && value.trim() ? cut(value) : undefined;
  }
}

function strings(value: unknown, known: ReadonlySet<string>): Record<string, string> | undefined {
  if (!isObject(value)) return undefined;
  const rows = Object.entries(value).filter((row): row is [string, string] => known.has(row[0]) && typeof row[1] === 'string' && row[1].trim() !== '').map(([name, text]) => [name, cut(text)] as const);
  return rows.length ? Object.fromEntries(rows) : undefined;
}

export const withPresets = (part: WidgetPart, option: SdkOption): SdkOption => (option.name === 'preset' && !option.choices ? { ...option, choices: part.theme.presets.map(({ value, label }) => ({ value, label })) } : option);

/** Only what this version of the part knows, each value in its own kind. The connection is never part of it. */
export function cleanSettings(part: WidgetPart, settings: unknown): Settings {
  if (!isObject(settings)) return {};
  const clean: Settings = {};
  for (const option of part.options) {
    if (part.connection.includes(option.name)) continue;
    const value = cleanValue(withPresets(part, option), settings[option.name]);
    if (value !== undefined) clean[option.name] = value;
  }
  const theme = strings(settings[part.theme.option], new Set(part.theme.tokens.map((token) => token.name)));
  const texts = strings(settings[part.texts.option], new Set(part.texts.languages.flatMap((language) => Object.keys(language.texts))));
  const slots = strings(settings.slots, new Set(part.slots.map((slot) => slot.name)));
  return { ...clean, ...(theme ? { [part.theme.option]: theme } : {}), ...(texts ? { [part.texts.option]: texts } : {}), ...(slots ? { slots } : {}) };
}

/** Whether an option counts beside the others. */
export function counts(part: WidgetPart, option: Pick<SdkOption, 'when'>, settings: Settings): boolean {
  const { when } = option;
  if (!when) return true;
  const other = part.options.find((item) => item.name === when.option);
  if (other && !counts(part, other, settings)) return false;
  const value = settings[when.option] ?? (when.option === 'launcher' ? launcherOf(part, settings) : other?.fallback);
  return when.is.includes(String(value));
}

/** The launcher a look brings with it when none is chosen. */
export function launcherOf(part: WidgetPart, settings: Settings): string | undefined {
  const preset = settings.preset ?? part.options.find((option) => option.name === 'preset')?.fallback;
  return part.theme.presets.find((item) => item.value === preset)?.launcher;
}

const isNone = (value: unknown): boolean => value === undefined || (Array.isArray(value) && !value.length);
const isSame = (left: unknown, right: unknown): boolean => left === right || (isNone(left) && isNone(right)) || JSON.stringify(left) === JSON.stringify(right);

/** What a page has to say: everything that is set, counts, and differs from what the chat does anyway. That is what the bot keeps in the console, and without it what the SDK does. */
export function spoken(part: WidgetPart, settings: Settings, base: Settings = {}): Settings {
  const kept: Settings = {};
  const all = { ...base, ...settings };
  for (const option of part.options) {
    const value = settings[option.name];
    if (value === undefined || isSame(value, base[option.name] ?? option.fallback) || !counts(part, option, all)) continue;
    kept[option.name] = value;
  }
  for (const name of [part.theme.option, part.texts.option, 'slots']) if (isObject(settings[name]) && Object.keys(settings[name]).length) kept[name] = settings[name];
  return kept;
}

/** The names of what differs between two sets of settings; parts of a theme and single texts as `theme.accent`. */
export function changedNames(before: Settings, after: Settings): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((name) => {
    const [left, right] = [before[name], after[name]];
    if (JSON.stringify(left) === JSON.stringify(right)) return [];
    if (!isObject(left) && !isObject(right)) return [name];
    const [from, to] = [isObject(left) ? left : {}, isObject(right) ? right : {}];
    return [...new Set([...Object.keys(from), ...Object.keys(to)])].filter((key) => from[key] !== to[key]).map((key) => `${name}.${key}`);
  });
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '' || (isObject(value) && !Object.keys(value).length);

/** What a call is given, in the order the method takes it. Fields nobody filled in are left out. */
export function argumentsOf({ args }: Pick<SdkOperation, 'args'>, values: Settings): unknown[] {
  const given = args.map((arg) => (typeof arg === 'string' ? values[arg] : Object.fromEntries(arg.filter((name) => !isEmpty(values[name])).map((name) => [name, values[name]]))));
  while (given.length && isEmpty(given.at(-1))) given.pop();
  return given;
}

/** The values a form opens with: what is needed, so that it can be sent at once. */
export const startValues = (fields: readonly SdkField[], locale = 'en'): Settings => Object.fromEntries(fields.filter((field) => field.sample !== undefined).map((field) => [field.name, sampleOf(field, locale)]));

export const missingFields = (fields: readonly SdkField[], values: Settings): SdkField[] => fields.filter((field) => field.required && isEmpty(values[field.name]));

/** Reads what was typed into a field that takes JSON; plain words count as words. */
export function readJson(text: string): { value: unknown } | { error: string } {
  if (!text.trim()) return { value: undefined };
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (error) {
    return /^\s*[[{"]/.test(text) ? { error: error instanceof Error ? error.message : String(error) } : { value: text };
  }
}
