import { apiAccess } from '@/services/auth/guard';
import { activeIncidentSummary } from '@/services/incidents/read';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('incidents', 'view', id))) return new Response('unauthorized', { status: 401 });
  return Response.json(await activeIncidentSummary(id));
}
