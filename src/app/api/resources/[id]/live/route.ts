import { apiAccess } from '@/services/auth/guard';
import { resourceLive } from '@/services/live/views';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'view', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const live = await resourceLive(id);
  return live ? Response.json(live) : new Response('not found', { status: 404 });
}
