import { WINDOW_POINTS, isDashboardRange, readDashboardWindow, readWidgets } from '@/core/dashboards/model';
import type { DashboardRange } from '@/core/dashboards/model';
import { retainedPlan } from '@/core/metrics/tiers';
import type { PeriodRead } from '@/services/dashboards/data';
import { widgetPayload } from '@/services/dashboards/data';
import { resolveShare, shareActor, viewerDenial } from '@/services/dashboards/share';
import { retentionSettings } from '@/services/settings/settings';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const KEY = /^[a-z]+(?:\.[A-Za-z0-9]+)+$/;

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: HEADERS });
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string; widgetId: string }> }) {
  const { token, widgetId } = await params;
  const resolved = await resolveShare(token);
  if (!resolved) return fail('dashboards.share.denied.off', 404);
  const { share, dashboard } = resolved;
  const denied = await viewerDenial(share, request.headers);
  if (denied) return fail(`dashboards.share.denied.${denied}`, denied === 'off' ? 404 : 403);
  const widget = readWidgets(dashboard.widgets).find((item) => item.id === widgetId);
  if (!widget) return fail('dashboards.share.error.widget', 404);
  const url = new URL(request.url);
  const requested = url.searchParams.get('range');
  const fallback: DashboardRange = isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const range: DashboardRange = share.allowRange && isDashboardRange(requested) ? requested : fallback;
  const now = Date.now();
  let period: PeriodRead | null = null;
  if (share.allowRange && (url.searchParams.has('from') || url.searchParams.has('to'))) {
    const window = readDashboardWindow(url.searchParams.get('from'), url.searchParams.get('to'), now);
    if (!window) return fail('dashboards.period.error', 400);
    period = { ...window, ...retainedPlan(window, WINDOW_POINTS, await retentionSettings(), now) };
  }
  const actor = widget.kind === 'query' ? await shareActor(share, dashboard.projectId) : null;
  const payload = await widgetPayload(dashboard.projectId, widget, range, actor, now, period);
  if (payload.kind === 'error') return fail(KEY.test(payload.error) ? payload.error : 'dashboards.share.error.widget', 502);
  if (payload.kind === 'query') return Response.json({ kind: 'query', run: { ...payload.run, ranOn: [], failures: [] } }, { headers: HEADERS });
  return Response.json(payload, { headers: HEADERS });
}
