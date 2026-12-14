import { can } from '@/core/auth/roles';
import { apiUser } from '@/services/auth/guard';
import { viewsFor } from '@/services/views/manage';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiUser('view', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  return Response.json({ views: await viewsFor(id, user.id), canShare: can(user.role, 'operate'), canPinShared: can(user.role, 'configure') });
}
