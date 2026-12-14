import { STATUS_SLUG } from '@/core/status/model';
import { withBasePath } from '@/shared/lib/base-path';
import { getLocale } from '@/services/panel/locale';
import { publicStatus, statusFeed, statusPageUrl } from '@/services/status/page';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const status = STATUS_SLUG.test(slug) ? await publicStatus(slug) : null;
  if (!status) return new Response('not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const pageUrl = status.url ?? statusPageUrl(slug) ?? new URL(withBasePath(`/status/${slug}`), request.url).toString();
  return new Response(statusFeed(status, await getLocale(), pageUrl), {
    headers: { 'Content-Type': 'application/atom+xml; charset=utf-8', 'Cache-Control': 'public, max-age=60', ...(status.noindex ? { 'X-Robots-Tag': 'noindex' } : {}) },
  });
}
