import type { DashboardRange } from '@/core/dashboards/model';
import { isDashboardRange } from '@/core/dashboards/model';
import { clientIp, networksOf, shareDecision } from '@/core/dashboards/share';
import { isTimeZone } from '@/core/flows/cron';
import { isReportFormat, requestedWindow } from '@/core/reports/model';
import { currentUser } from '@/services/auth/session';
import { resolveShare, shareActor } from '@/services/dashboards/share';
import { getLocale } from '@/services/panel/locale';
import { publicUrl } from '@/services/paths';
import { buildReport, reportDashboard } from '@/services/reports/build';
import { downloadResponse, renderReport } from '@/services/reports/render';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

function fail(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: HEADERS });
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const resolved = await resolveShare(token);
  if (!resolved) return fail('dashboards.share.denied.off', 404);
  const { share, dashboard } = resolved;
  const viewer = await currentUser().catch(() => null);
  const denied = shareDecision({ access: share.access, expiresAt: share.expiresAt, networks: networksOf(share.networks) }, { signedIn: Boolean(viewer), ip: clientIp(request.headers) });
  if (denied) return fail(`dashboards.share.denied.${denied}`, denied === 'off' ? 404 : 403);
  if (!share.allowExport) return fail('dashboards.share.error.export', 403);
  const url = new URL(request.url);
  const format = url.searchParams.get('format');
  if (!isReportFormat(format)) return fail('dashboards.share.error.format', 400);
  const target = await reportDashboard(dashboard.projectId, dashboard.id);
  if (!target) return fail('dashboards.share.denied.off', 404);
  const requested = url.searchParams.get('range');
  const fallback: DashboardRange = isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const range: DashboardRange = share.allowRange && isDashboardRange(requested) ? requested : fallback;
  const zone = url.searchParams.get('tz') ?? '';
  const timeZone = zone && isTimeZone(zone) ? zone : 'UTC';
  const window = share.allowRange ? requestedWindow(url.searchParams, timeZone, Date.now()) : null;
  if (window && 'error' in window) return fail(window.error, 400);
  const snapshot = await buildReport({
    projectId: dashboard.projectId,
    dashboard: target,
    range,
    window,
    locale: await getLocale(),
    timeZone,
    actor: await shareActor(share, dashboard.projectId),
    link: publicUrl(`/d/${token}`) ?? null,
    safeErrors: true,
  });
  return downloadResponse(renderReport(snapshot, format));
}
