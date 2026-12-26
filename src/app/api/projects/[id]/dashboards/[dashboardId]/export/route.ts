import type { DashboardRange } from '@/core/dashboards/model';
import { isDashboardRange } from '@/core/dashboards/model';
import { isTimeZone } from '@/core/flows/cron';
import { isReportFormat, requestedWindow } from '@/core/reports/model';
import { audit } from '@/services/audit/log';
import { apiFeature } from '@/services/auth/guard';
import { getLocale } from '@/services/panel/locale';
import { publicUrl } from '@/services/paths';
import { buildReport, reportDashboard } from '@/services/reports/build';
import { downloadResponse, renderReport } from '@/services/reports/render';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; dashboardId: string }> }) {
  const { id, dashboardId } = await params;
  const user = await apiFeature('dashboards.export', id);
  if (!user) return new Response('unauthorized', { status: 401 });
  const url = new URL(request.url);
  const format = url.searchParams.get('format');
  if (!isReportFormat(format)) return new Response('format must be pdf, xlsx or csv', { status: 400 });
  const zone = url.searchParams.get('tz') ?? '';
  const timeZone = zone && isTimeZone(zone) ? zone : 'UTC';
  const window = requestedWindow(url.searchParams, timeZone, Date.now());
  if (window && 'error' in window) return Response.json({ error: window.error }, { status: 400 });
  const dashboard = await reportDashboard(id, dashboardId);
  if (!dashboard) return new Response('not found', { status: 404 });
  const requested = url.searchParams.get('range');
  const range: DashboardRange = isDashboardRange(requested) ? requested : isDashboardRange(dashboard.range) ? dashboard.range : '6h';
  const snapshot = await buildReport({
    projectId: id,
    dashboard,
    range,
    window,
    locale: await getLocale(),
    timeZone,
    actor: user,
    link: publicUrl(`/p/${dashboard.project.slug}/dashboards/${dashboard.id}`) ?? null,
  });
  const period = window ? { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString() } : { range };
  await audit('dashboard.exported', { id: dashboard.id, name: dashboard.name, format, ...period }, { projectId: id, userId: user.id });
  return downloadResponse(renderReport(snapshot, format));
}
