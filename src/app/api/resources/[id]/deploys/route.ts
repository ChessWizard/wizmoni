import { apiAccess } from '@/services/auth/guard';
import { resourceDeploys } from '@/services/deploys/record';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'view', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const from = Number(url.searchParams.get('from'));
  const to = Number(url.searchParams.get('to'));
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return new Response('from and to are required', { status: 400 });
  return Response.json({ markers: await resourceDeploys(id, new Date(from), new Date(to)) });
}
