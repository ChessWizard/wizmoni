import { QUERY_MAX } from '@/core/search/rank';
import { apiUser } from '@/services/auth/guard';
import { getLocale } from '@/services/panel/locale';
import { searchConsole } from '@/services/search/search';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await apiUser('view');
  if (!user) return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const query = (url.searchParams.get('q') ?? '').slice(0, QUERY_MAX);
  const project = url.searchParams.get('project');
  return Response.json({ hits: await searchConsole(user, query, { locale: await getLocale(), currentProjectId: project }) }, { headers: { 'Cache-Control': 'no-store' } });
}
