import { apiAccess } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'view', id))) return new Response('unauthorized', { status: 401 });
  return Response.json(await projectLive(id));
}
