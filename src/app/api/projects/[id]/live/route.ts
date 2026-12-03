import { apiUser } from '@/services/auth/guard';
import { projectLive } from '@/services/live/views';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await apiUser('view'))) return new Response('unauthorized', { status: 401 });
  const { id } = await params;
  return Response.json(await projectLive(id));
}
