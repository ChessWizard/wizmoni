import type { MetadataRoute } from 'next';
import { branding } from '@/services/branding/branding';
import { withBasePath } from '@/shared/lib/base-path';

export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const brand = await branding().catch(() => null);
  const name = brand?.name ?? 'wizmoni';
  return {
    id: withBasePath('/oncall'),
    name,
    short_name: name.length > 12 ? name.slice(0, 12) : name,
    description: brand?.description ?? 'On-call view: acknowledge, resolve and silence from your phone.',
    start_url: withBasePath('/oncall'),
    scope: withBasePath('/'),
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#060a13',
    theme_color: '#060a13',
    icons: [
      { src: withBasePath('/icons/icon-192.png'), sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: withBasePath('/icons/icon-512.png'), sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: withBasePath('/icons/maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'On call', url: withBasePath('/oncall'), icons: [{ src: withBasePath('/icons/icon-192.png'), sizes: '192x192', type: 'image/png' }] },
      { name: 'Console', url: withBasePath('/'), icons: [{ src: withBasePath('/icons/icon-192.png'), sizes: '192x192', type: 'image/png' }] },
    ],
  };
}
