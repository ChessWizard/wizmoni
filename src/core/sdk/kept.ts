import type { ApiChatConfig } from '../api/contract';
import type { SdkOption, WidgetPart } from './manifest';
import type { Settings } from './settings';
import { cleanValue, withPresets } from './settings';

/** Where the console keeps an option of the chat with the bot. */
const OUTSIDE_LOOK = ['starters', 'privacyUrl'] as const;
const isOutside = (name: string): name is (typeof OUTSIDE_LOOK)[number] => OUTSIDE_LOOK.some((item) => item === name);

const keptOptions = (part: WidgetPart): SdkOption[] => part.options.filter((option) => option.kept);

/** What the bot keeps in the console, by the names the options of the SDK have. A page follows it without saying anything. */
export function keptOf(part: WidgetPart, config: ApiChatConfig): Settings {
  const look: Record<string, unknown> = config.appearance;
  const kept: Settings = {};
  for (const option of keptOptions(part)) {
    const value = cleanValue(withPresets(part, option), isOutside(option.name) ? config[option.name] : look[option.name]);
    if (value !== undefined) kept[option.name] = value;
  }
  return kept;
}

export interface KeptLook {
  appearance: Settings;
  starters?: string[];
  privacyUrl?: string;
}

/** What of the settings the console can keep with the bot, in the shape its web chat is saved in; null when there is nothing. */
export function lookToKeep(part: WidgetPart, settings: Settings): KeptLook | null {
  const appearance: Settings = {};
  const look: KeptLook = { appearance };
  for (const { name } of keptOptions(part)) {
    const value = settings[name];
    if (value === undefined) continue;
    if (name === 'starters') look.starters = value as string[];
    else if (name === 'privacyUrl') look.privacyUrl = String(value);
    else appearance[name] = value === false && name === 'teaser' ? '' : value;
  }
  return Object.keys(appearance).length || look.starters || look.privacyUrl ? look : null;
}

/** The settings that are left for the page once the bot keeps the rest. */
export function withoutKept(part: WidgetPart, settings: Settings): Settings {
  const kept = new Set(keptOptions(part).map((option) => option.name));
  return Object.fromEntries(Object.entries(settings).filter(([name]) => !kept.has(name)));
}
