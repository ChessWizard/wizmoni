import { STATUS_SLUG } from '@/core/status/model';
import { publicStatus } from '@/services/status/page';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const status = STATUS_SLUG.test(slug) ? await publicStatus(slug) : null;
  if (!status) return Response.json({ error: 'not found' }, { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
  const { noindex } = status;
  const body = {
    slug: status.slug,
    title: status.title,
    description: status.description,
    url: status.url,
    level: status.level,
    reason: status.reason,
    updatedAt: status.updatedAt,
    uptimeDays: status.uptimeDays,
    historyDays: status.historyDays,
    groups: status.groups,
    active: status.active,
    past: status.past,
    maintenance: status.maintenance,
  };
  return Response.json(body, {
    headers: { 'Cache-Control': 'public, max-age=30', 'Access-Control-Allow-Origin': '*', ...(noindex ? { 'X-Robots-Tag': 'noindex' } : {}) },
  });
}
