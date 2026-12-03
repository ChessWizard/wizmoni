import { apiUser } from '@/services/auth/guard';
import { isRange, series } from '@/services/metrics/store';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await apiUser('view'))) return new Response('unauthorized', { status: 401 });
  const { id } = await params;
  const url = new URL(request.url);
  const range = url.searchParams.get('range');
  const keys = [...new Set(url.searchParams.getAll('key'))].slice(0, 8);
  if (!keys.length || !isRange(range)) return new Response('key and range are required', { status: 400 });
  return Response.json(await series(id, keys, range));
}
