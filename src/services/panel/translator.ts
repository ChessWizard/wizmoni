import type { Translator } from '@/shared/i18n/translate';
import { createTranslator } from '@/shared/i18n/translate';
import { getLocale } from './locale';

/** The translator for a server component, in the viewer's language. */
export async function serverTranslator(): Promise<Translator> {
  return createTranslator(await getLocale());
}
