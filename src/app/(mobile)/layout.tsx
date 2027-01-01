import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { branding } from '@/services/branding/branding';
import { withBasePath } from '@/shared/lib/base-path';
import { ServiceWorker } from '@/features/oncall/components/service-worker';

export async function generateMetadata(): Promise<Metadata> {
  const brand = await branding().catch(() => null);
  return {
    appleWebApp: { capable: true, statusBarStyle: 'black-translucent' },
    icons: { icon: brand?.faviconUrl ?? withBasePath('/favicon.svg'), apple: withBasePath('/icons/apple-touch-icon.png') },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#060a13' };

export default function MobileLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <ServiceWorker />
    </>
  );
}
