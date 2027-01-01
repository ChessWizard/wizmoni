import { isDashboardRange, readWidgetQuery, widgetAllowed } from '@/core/dashboards/model';
import { apiAccess } from '@/services/auth/guard';
import { askedPeriod } from '@/services/dashboards/period';
import { widgetData } from '@/services/dashboards/widgets';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await apiAccess('dashboards', 'view', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const asked = new URL(request.url).searchParams;
  const query = readWidgetQuery(asked);
  if (!query) return new Response('a valid widget query is required', { status: 400 });
  if (!widgetAllowed(user.access, query.kind)) return Response.json({ error: 'dashboards.widget.noAccess' }, { status: 403 });
  const now = Date.now();
  const period = await askedPeriod(asked, now);
  if (period === 'invalid') return new Response('from and to must be a past window of at most a year', { status: 400 });
  const range = asked.get('range');
  return Response.json(await widgetData(id, query, { range: isDashboardRange(range) ? range : '6h', period, now, access: user.access }));
}
