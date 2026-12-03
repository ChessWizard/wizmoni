import { readBrandImage } from '@/services/branding/branding';

/**
 * The installation's logo or favicon. Public, because the sign-in page shows it; the
 * version in the link lets it be cached for good and still change on the next upload. An
 * SVG is served with a policy that keeps any script inside it from running.
 */
export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (kind !== 'logo' && kind !== 'favicon') return new Response('not found', { status: 404 });
  const image = await readBrandImage(kind);
  if (!image) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(image.data), {
    headers: {
      'Content-Type': image.mime,
      'Content-Length': String(image.data.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
