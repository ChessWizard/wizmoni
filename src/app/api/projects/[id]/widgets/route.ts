import { readWidgetQuery } from '@/core/dashboards/model';
import { apiAccess } from '@/services/auth/guard';
import { widgetData } from '@/services/dashboards/widgets';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('dashboards', 'view', id))) return new Response('unauthorized', { status: 401 });
  const query = readWidgetQuery(new URL(request.url).searchParams);
  if (!query) return new Response('a valid widget query is required', { status: 400 });
  return Response.json(await widgetData(id, query));
}
