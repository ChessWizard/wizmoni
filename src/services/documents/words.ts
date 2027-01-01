import type { DocumentWords } from '@/core/documents/model';
import type { Locale } from '@/shared/i18n/config';
import { createTranslator } from '@/shared/i18n/translate';

/** The few words a document carries of its own, in the person's language. */
export function documentWords(locale: Locale): DocumentWords {
  const t = createTranslator(locale);
  return {
    page: t('documents.page', { page: '{page}', pages: '{pages}' }),
    contents: t('documents.contents'),
    picture: t('rich.drawing'),
    chart: t('rich.chart'),
    other: t('rich.rest'),
    otherwise: t('rich.otherwise'),
    notes: { note: t('rich.note.note'), tip: t('rich.note.tip'), important: t('rich.note.important'), warning: t('rich.note.warning'), caution: t('rich.note.caution') },
  };
}
