import { WINDOW_POINTS, readDashboardWindow } from '@/core/dashboards/model';
import { retainedPlan } from '@/core/metrics/tiers';
import { apiAccess } from '@/services/auth/guard';
import { isRange, readWindow, series } from '@/services/metrics/store';
import { retentionSettings } from '@/services/settings/settings';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(await apiAccess('resources', 'view', { resource: id }))) return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const range = url.searchParams.get('range');
  const keys = [...new Set(url.searchParams.getAll('key'))].slice(0, 8);
  if (keys.length && (url.searchParams.has('from') || url.searchParams.has('to'))) {
    const now = Date.now();
    const window = readDashboardWindow(url.searchParams.get('from'), url.searchParams.get('to'), now);
    if (!window) return new Response('from and to must be a past window of at most a year', { status: 400 });
    return Response.json(await readWindow(id, keys, { ...window, ...retainedPlan(window, WINDOW_POINTS, await retentionSettings(), now) }));
  }
  if (!keys.length || !isRange(range)) return new Response('key and range are required', { status: 400 });
  return Response.json(await series(id, keys, range));
}
