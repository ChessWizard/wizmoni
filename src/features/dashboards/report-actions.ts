'use server';

import { customWindow, reportScheduleSchema, sendReportSchema } from '@/core/reports/model';
import { audit } from '@/services/audit/log';
import { requireAccess } from '@/services/auth/guard';
import { dashboardOf } from '@/services/dashboards/manage';
import type { ReportOverview } from '@/services/reports/schedules';
import type { RunView } from '@/services/reports/schedules';
import { ReportError, deleteSchedule, reportOverview, reportRunsPage, saveSchedule, sendReport, setScheduleEnabled } from '@/services/reports/schedules';

type Outcome = { overview: ReportOverview } | { error: string };

async function attempt(projectId: string, dashboardId: string, work: () => Promise<void>): Promise<Outcome> {
  try {
    await work();
  } catch (error) {
    if (error instanceof ReportError) return { error: error.message };
    throw error;
  }
  return { overview: await reportOverview(projectId, dashboardId) };
}

export async function reportOverviewAction(projectId: string, dashboardId: string): Promise<Outcome> {
  await requireAccess('dashboards', 'operate', projectId);
  if (!(await dashboardOf(projectId, dashboardId))) return { error: 'dashboards.error.missing' };
  return { overview: await reportOverview(projectId, dashboardId) };
}

export async function reportRunsAction(projectId: string, dashboardId: string, cursor: string): Promise<{ items: RunView[]; next: string | null }> {
  await requireAccess('dashboards', 'operate', projectId);
  if (typeof cursor !== 'string' || !cursor || cursor.length > 512) return { items: [], next: null };
  if (!(await dashboardOf(projectId, dashboardId))) return { items: [], next: null };
  return reportRunsPage(dashboardId, cursor);
}

export async function sendReportAction(projectId: string, dashboardId: string, input: unknown): Promise<(Outcome & { sent?: boolean; failure?: string | null }) | { error: string }> {
  const user = await requireAccess('dashboards', 'operate', projectId);
  const parsed = sendReportSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'dashboards.report.error.invalid' };
  const { startDate, endDate, ...request } = parsed.data;
  const window = startDate || endDate ? customWindow({ startDate, endDate, timeZone: request.timeZone, now: Date.now() }) : null;
  if (window && 'error' in window) return { error: window.error };
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  try {
    const outcome = await sendReport({ ...request, window, projectId, dashboardId, trigger: 'manual', userId: user.id });
    const period = window ? { from: new Date(window.from).toISOString(), to: new Date(window.to).toISOString() } : { range: request.range };
    await audit('dashboard.reportSent', { id: dashboardId, name: dashboard.name, channelId: request.channelId, ...period, formats: request.formats, status: outcome.status }, { projectId, userId: user.id });
    return { overview: await reportOverview(projectId, dashboardId), sent: outcome.status === 'sent', failure: outcome.error };
  } catch (error) {
    if (error instanceof ReportError) return { error: error.message };
    throw error;
  }
}

export async function saveReportScheduleAction(projectId: string, dashboardId: string, id: string | null, input: unknown): Promise<Outcome> {
  const user = await requireAccess('dashboards', 'operate', projectId);
  const parsed = reportScheduleSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'dashboards.report.error.invalid' };
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  return attempt(projectId, dashboardId, async () => {
    await saveSchedule(projectId, dashboardId, id, parsed.data, user.id);
    await audit(id ? 'dashboard.reportScheduleUpdated' : 'dashboard.reportScheduled', { id: dashboardId, name: dashboard.name, cadence: parsed.data.cadence, channelId: parsed.data.channelId, enabled: parsed.data.enabled }, { projectId, userId: user.id });
  });
}

export async function toggleReportScheduleAction(projectId: string, dashboardId: string, id: string, enabled: boolean): Promise<Outcome> {
  await requireAccess('dashboards', 'operate', projectId);
  if (!(await dashboardOf(projectId, dashboardId))) return { error: 'dashboards.error.missing' };
  return attempt(projectId, dashboardId, () => setScheduleEnabled(dashboardId, id, enabled === true));
}

export async function deleteReportScheduleAction(projectId: string, dashboardId: string, id: string): Promise<Outcome> {
  const user = await requireAccess('dashboards', 'operate', projectId);
  const dashboard = await dashboardOf(projectId, dashboardId);
  if (!dashboard) return { error: 'dashboards.error.missing' };
  return attempt(projectId, dashboardId, async () => {
    await deleteSchedule(dashboardId, id);
    await audit('dashboard.reportUnscheduled', { id: dashboardId, name: dashboard.name, schedule: id }, { projectId, userId: user.id });
  });
}
