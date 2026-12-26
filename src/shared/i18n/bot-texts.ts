import type { AdviceField, AdviceValue } from '@/core/bots/advice';
import type { MessageKey, Translator } from './translate';

export const ADVICE_FIELD_KEY: Record<AdviceField, MessageKey> = {
  name: 'bots.field.name',
  description: 'bots.field.description',
  persona: 'bots.field.persona',
  greeting: 'bots.field.greeting',
  tone: 'bots.field.tone',
  answerLength: 'bots.field.length',
  addressForm: 'bots.field.addressForm',
  emoji: 'bots.field.emoji',
  language: 'bots.field.language',
  languages: 'bots.field.languages',
  primaryLanguage: 'bots.field.primaryLanguage',
  unknownPolicy: 'bots.field.unknown',
  handoffMessage: 'bots.field.handoffMessage',
  avoid: 'bots.field.avoid',
  actions: 'bots.field.actions',
  outside: 'botflow.mode.title',
  flowIntro: 'botflow.mode.intro',
  timeZone: 'botflow.mode.timeZone',
  dailyMessages: 'bots.field.daily',
  contactDailyMessages: 'bots.field.contactDaily',
  files: 'bots.field.files',
};

export const LONG_FIELDS: ReadonlySet<AdviceField> = new Set(['description', 'persona', 'greeting', 'handoffMessage', 'avoid', 'flowIntro']);

const CHOICE: Partial<Record<AdviceField, string>> = {
  tone: 'bots.tone',
  answerLength: 'bots.length',
  addressForm: 'bots.address',
  emoji: 'bots.emoji',
  unknownPolicy: 'bots.unknown',
  actions: 'bots.actions',
  outside: 'botflow.mode',
};

export function settingText(field: AdviceField, value: AdviceValue, t: Translator): string {
  if (Array.isArray(value)) return value.length ? value.map((code) => t(`language.${code}` as MessageKey)).join(', ') : t('bots.design.anyLanguage');
  if (value === null || value === '') return t(field === 'timeZone' ? 'botflow.mode.timeZoneAuto' : 'bots.design.empty');
  if (typeof value === 'boolean') return t(value ? 'common.yes' : 'common.no');
  const choice = CHOICE[field];
  if (choice) return t(`${choice}.${String(value)}` as MessageKey);
  if (field === 'language') return value === 'auto' ? t('bots.language.auto') : t('bots.language.fixed', { language: t(`language.${String(value)}` as MessageKey) });
  if (field === 'primaryLanguage') return t(`language.${String(value)}` as MessageKey);
  return String(value);
}
