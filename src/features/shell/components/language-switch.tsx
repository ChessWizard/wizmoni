'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState, useTransition } from 'react';
import { LOCALE_LABEL, LOCALES } from '@/shared/i18n/config';
import type { Locale } from '@/shared/i18n/config';
import { useLocale, useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useDismiss } from '@/shared/lib/use-dismiss';
import { Icon } from '@/shared/ui/icons';
import { setPreferenceCookie } from '@/shared/lib/preferences';

const LOCALE_NAME: Record<Locale, string> = { en: 'English', tr: 'Türkçe' };

/** The language menu: this browser's own choice, kept in a cookie; the page re-renders in place. */
export function LanguageSwitch() {
  const current = useLocale();
  const t = useTranslator();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, root);

  return (
    <div className="menu" ref={root}>
      <button
        type="button"
        className="menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.language')}
        aria-busy={pending}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name="globe" size={16} />
        <span className="menu-value">{LOCALE_LABEL[current]}</span>
        <Icon name="down" size={13} className="menu-caret" />
      </button>
      {open ? (
        <div className="menu-pop" role="menu" aria-label={t('nav.language')}>
          {LOCALES.map((locale: Locale) => (
            <button
              key={locale}
              type="button"
              role="menuitemradio"
              aria-checked={current === locale}
              className={cn('menu-item', current === locale && 'is-on')}
              onClick={() => {
                setOpen(false);
                if (locale === current) return;
                setPreferenceCookie('wizmoni_locale', locale);
                start(() => router.refresh());
              }}
            >
              <span className="menu-code mono">{LOCALE_LABEL[locale]}</span>
              <span className="grow">{LOCALE_NAME[locale]}</span>
              {current === locale ? <Icon name="check" size={15} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
