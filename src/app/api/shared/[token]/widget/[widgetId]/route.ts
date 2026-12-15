import { isDashboardRange, readWidgets } from '@/core/dashboards/model';
import type { DashboardRange } from '@/core/dashboards/model';
import { clientIp, networksOf, shareDecision } from '@/core/dashboards/share';
import { currentUser } from '@/services/auth/session';
import { widgetPayload } from '@/services/dashboards/data';
import { resolveShare, shareActor } from '@/services/dashboards/share';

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
  const viewer = await currentUser().catch(() => null);
  const denied = shareDecision({ access: share.access, expiresAt: share.expiresAt, networks: networksOf(share.networks) }, { signedIn: Boolean(viewer), ip: clientIp(request.headers) });
  if (denied) return fail(`dashboards.share.denied.${denied}`, denied === 'off' ? 404 : 403);
  const widget = readWidgets(dashboard.widgets).find((item) => item.id === widgetId);
  if (!widget) return fail('dashboards.share.error.widget', 404);
  const requested = new URL(request.url).searchParams.get('range');
  const fallback: DashboardRange = isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const range: DashboardRange = share.allowRange && isDashboardRange(requested) ? requested : fallback;
  const actor = widget.kind === 'query' ? await shareActor(share, dashboard.projectId) : null;
  const payload = await widgetPayload(dashboard.projectId, widget, range, actor);
  if (payload.kind === 'error') return fail(KEY.test(payload.error) ? payload.error : 'dashboards.share.error.widget', 502);
  if (payload.kind === 'query') return Response.json({ kind: 'query', run: { ...payload.run, ranOn: [], failures: [] } }, { headers: HEADERS });
  return Response.json(payload, { headers: HEADERS });
}
