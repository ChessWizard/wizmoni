import { HEAT_DAYS } from '@/core/dashboards/shapes';
import { apiAccess } from '@/services/auth/guard';
import { widgetSeries } from '@/services/dashboards/measures';
import { askedPeriod } from '@/services/dashboards/period';
import { isRange } from '@/services/metrics/store';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'view', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const asked = new URL(request.url).searchParams;
  const range = asked.get('range');
  const keys = [...new Set(asked.getAll('key'))].slice(0, 8);
  const now = Date.now();
  const period = await askedPeriod(asked, now);
  if (period === 'invalid') return new Response('from and to must be a past window of at most a year', { status: 400 });
  if (!keys.length || (!period && !isRange(range))) return new Response('key and range are required', { status: 400 });
  const days = HEAT_DAYS.find((item) => String(item) === asked.get('days')) ?? null;
  return Response.json(await widgetSeries({ resourceId: id, keys, compare: asked.get('compare') === '1', days }, isRange(range) ? range : '6h', period, now));
}
