import { apiUser } from '@/services/auth/guard';
import { resourceLive } from '@/services/live/views';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await apiUser('view'))) return new Response('unauthorized', { status: 401 });
  const { id } = await params;
  const live = await resourceLive(id);
  return live ? Response.json(live) : new Response('not found', { status: 404 });
}
