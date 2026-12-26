import { allows } from '@/core/auth/claims';
import { apiFeature } from '@/services/auth/guard';
import { viewsFor } from '@/services/views/manage';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiFeature('dashboards.views', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json({ views: await viewsFor(id, user.id), canShare: allows(user.access, 'dashboards.views.share'), canPinShared: allows(user.access, 'dashboards.views.manage') });
}
