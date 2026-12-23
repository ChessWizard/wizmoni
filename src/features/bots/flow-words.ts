import type { FlowWords } from '@/core/botflow/engine';
import { FLOW_WORDS } from '@/core/botflow/engine';
import type { Locale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';

export function flowWords(locale: Locale): FlowWords {
  return Object.fromEntries(FLOW_WORDS.map((word) => [word, translateDynamic(locale, `botflow.word.${word}`, { code: '{code}' }, word)])) as FlowWords;
}
