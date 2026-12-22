import type { Metadata, Viewport } from 'next';
import { branding } from '@/services/branding/branding';
import { IBM_Plex_Sans, JetBrains_Mono } from 'next/font/google';
import Script from 'next/script';
import type { ReactNode } from 'react';
import { headers } from 'next/headers';
import { SURFACE_HEADER } from '@/core/appearance/looks';
import { shownAppearance } from '@/services/panel/appearance';
import { getLocale, getTheme } from '@/services/panel/locale';
import { withBasePath } from '@/shared/lib/base-path';
import './globals.css';

const plexSans = IBM_Plex_Sans({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-plex-sans',
  display: 'swap',
});

const jetbrains = JetBrains_Mono({
  subsets: ['latin', 'latin-ext'],
  weight: ['400', '500', '600'],
  variable: '--font-jetbrains',
  display: 'swap',
});

/** The installation's own name, description and favicon when it has them. */
export async function generateMetadata(): Promise<Metadata> {
  const brand = await branding().catch(() => null);
  return {
    title: brand?.name ?? 'wizmoni',
    description: brand?.description ?? 'See inside every resource, know when to act, act from the same screen.',
    icons: { icon: brand?.faviconUrl ?? withBasePath('/favicon.svg') },
  };
}

export const dynamic = 'force-dynamic';

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

const THEME_SCRIPT = `try{var e=document.documentElement;if(e.dataset.themeChoice==='system'){e.dataset.theme=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}}catch(_){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  const inConsole = (await headers()).get(SURFACE_HEADER) === 'console';
  const [locale, theme, shown] = await Promise.all([getLocale(), getTheme(), inConsole ? shownAppearance() : null]);
  return (
    <html lang={locale} className={`${plexSans.variable} ${jetbrains.variable}`} data-theme={theme === 'light' ? 'light' : 'dark'} data-theme-choice={theme} data-look={shown ? (shown.preview ?? shown.saved) : undefined} suppressHydrationWarning>
      <body className="wm">
        {children}
        <Script id="wizmoni-theme" strategy="beforeInteractive" dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </body>
    </html>
  );
}
