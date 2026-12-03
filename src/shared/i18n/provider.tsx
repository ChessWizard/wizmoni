'use client';

import { createContext, useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import type { Locale } from './config';
import { NUMBER_LOCALE } from './config';
import type { Translator } from './translate';
import { createTranslator } from './translate';

const LocaleContext = createContext<Locale>('en');

/** When the server rendered the page: relative times hydrate against it, see useNow. */
export const RenderedAtContext = createContext<number>(0);

export function I18nProvider({ locale, renderedAt, children }: { locale: Locale; renderedAt: number; children: ReactNode }) {
  return (
    <LocaleContext.Provider value={locale}>
      <RenderedAtContext.Provider value={renderedAt}>{children}</RenderedAtContext.Provider>
    </LocaleContext.Provider>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

export function useNumberLocale(): string {
  return NUMBER_LOCALE[useLocale()];
}

export function useTranslator(): Translator {
  const locale = useLocale();
  return useMemo(() => createTranslator(locale), [locale]);
}
