import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { withBasePath } from '@/shared/lib/base-path';
import { ServiceWorker } from '@/features/oncall/components/service-worker';

export const metadata: Metadata = {
  appleWebApp: { capable: true, statusBarStyle: 'black-translucent' },
  icons: { apple: withBasePath('/icons/apple-touch-icon.png') },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#060a13' };

export default function MobileLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <ServiceWorker />
    </>
  );
}
