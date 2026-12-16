import type { DashboardRange } from '@/core/dashboards/model';
import { isDashboardRange } from '@/core/dashboards/model';
import { describeError } from '@/core/format/errors';
import { readChannelConfig } from '@/core/notifications/channels';
import type { SlackMessageInput } from '@/core/notifications/types';
import type { ReportCadence, ReportFormat, ReportScheduleInput, ReportSnapshot, ReportWindow } from '@/core/reports/model';
import { MAX_SCHEDULES, REPORT_CADENCES, REPORT_FORMATS, REPORT_KEEP_DAYS, REPORT_LINK_DAYS, nextReportRun } from '@/core/reports/model';
import { decryptSecret } from '@/services/auth/crypto';
import { shareActor } from '@/services/dashboards/share';
import type { Page } from '@/services/db/cursor';
import { decodeCursor, pageOf, pageSize } from '@/services/db/cursor';
import { prisma } from '@/services/db/client';
import { deliverSlack } from '@/services/notifications/deliver';
import { publicUrl } from '@/services/paths';
import type { Locale } from '@/shared/i18n/config';
import { isLocale } from '@/shared/i18n/config';
import { translateDynamic } from '@/shared/i18n/translate';
import { buildReport, reportDashboard } from './build';
import { packSnapshot, reportLink, reportPath } from './render';

const DAY = 86_400_000;
const MANUAL_GAP_MS = 20_000;

export class ReportError extends Error {}

export interface ReportChannel {
  id: string;
  name: string;
  locale: string;
  enabled: boolean;
}

export interface ScheduleView {
  id: string;
  channelId: string;
  channelName: string;
  cadence: ReportCadence;
  hour: number;
  minute: number;
  weekday: number | null;
  monthday: number | null;
  timeZone: string;
  range: DashboardRange;
  formats: ReportFormat[];
  note: string;
  enabled: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
  lastStatus: string | null;
  lastError: string | null;
  owner: string | null;
}

export interface RunView {
  id: string;
  trigger: 'manual' | 'schedule';
  channelName: string | null;
  range: string;
  period: ReportWindow | null;
  formats: ReportFormat[];
  status: 'running' | 'sent' | 'failed';
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
  by: string | null;
  links: { format: ReportFormat; path: string }[];
}

export interface ReportOverview {
  channels: ReportChannel[];
  schedules: ScheduleView[];
  runs: RunView[];
  runsNext: string | null;
  linksReady: boolean;
}

export interface SendRequest {
  projectId: string;
  dashboardId: string;
  channelId: string;
  range: DashboardRange;
  window?: ReportWindow | null;
  formats: ReportFormat[];
  note: string;
  timeZone: string;
  trigger: 'manual' | 'schedule';
  scheduleId?: string | null;
  userId: string | null;
  now?: number;
}

function formatsOf(value: unknown): ReportFormat[] {
  const list = Array.isArray(value) ? REPORT_FORMATS.filter((format) => value.includes(format)) : [];
  return list.length ? list : ['pdf'];
}

function cadenceOf(value: string): ReportCadence {
  return (REPORT_CADENCES as readonly string[]).includes(value) ? (value as ReportCadence) : 'daily';
}

function statusOf(value: string): RunView['status'] {
  return value === 'sent' || value === 'failed' ? value : 'running';
}

export async function reportChannels(projectId: string): Promise<ReportChannel[]> {
  return prisma.notificationChannel.findMany({ where: { projectId, kind: 'slack' }, select: { id: true, name: true, locale: true, enabled: true }, orderBy: { name: 'asc' } });
}

export async function reportRunsPage(dashboardId: string, cursor: string | null, now = Date.now()): Promise<Page<RunView>> {
  const take = pageSize(undefined);
  const after = decodeCursor(cursor, ['number', 'string']);
  const createdAt = after ? new Date(after[0] as number) : null;
  const rows = await prisma.reportRun.findMany({
    where: { dashboardId, ...(after && createdAt ? { OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: after[1] as string } }] } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    select: { id: true, trigger: true, range: true, periodFrom: true, periodTo: true, formats: true, status: true, error: true, createdAt: true, finishedAt: true, createdById: true, channel: { select: { name: true } } },
  });
  const userIds = [...new Set(rows.map((run) => run.createdById).filter((id): id is string => Boolean(id)))];
  const users = new Map((userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : []).map((user) => [user.id, user.name]));
  return pageOf(rows, take, (run) => [run.createdAt.getTime(), run.id], (run) => {
    const status = statusOf(run.status);
    const expires = run.createdAt.getTime() + REPORT_LINK_DAYS * DAY;
    const formats = formatsOf(run.formats);
    return {
      id: run.id,
      trigger: run.trigger === 'schedule' ? 'schedule' : 'manual',
      channelName: run.channel?.name ?? null,
      range: run.range,
      period: run.periodFrom && run.periodTo ? { from: run.periodFrom.getTime(), to: run.periodTo.getTime() } : null,
      formats,
      status,
      error: run.error,
      createdAt: run.createdAt.getTime(),
      finishedAt: run.finishedAt?.getTime() ?? null,
      by: run.createdById ? (users.get(run.createdById) ?? null) : null,
      links: status === 'sent' && expires > now ? REPORT_FORMATS.map((format) => ({ format, path: reportPath(run.id, format, expires) })) : [],
    };
  });
}

export async function reportOverview(projectId: string, dashboardId: string, now = Date.now()): Promise<ReportOverview> {
  const [runs, channels, schedules] = await Promise.all([
    reportRunsPage(dashboardId, null, now),
    reportChannels(projectId),
    prisma.reportSchedule.findMany({
      where: { dashboardId },
      orderBy: { createdAt: 'asc' },
      include: { channel: { select: { name: true } }, runs: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, error: true } } },
    }),
  ]);
  const userIds = [...new Set(schedules.map((schedule) => schedule.createdById).filter((id): id is string => Boolean(id)))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
  return {
    channels,
    linksReady: Boolean(publicUrl()),
    schedules: schedules.map((schedule) => ({
      id: schedule.id,
      channelId: schedule.channelId,
      channelName: schedule.channel.name,
      cadence: cadenceOf(schedule.cadence),
      hour: schedule.hour,
      minute: schedule.minute,
      weekday: schedule.weekday,
      monthday: schedule.monthday,
      timeZone: schedule.timeZone,
      range: isDashboardRange(schedule.range) ? schedule.range : '24h',
      formats: formatsOf(schedule.formats),
      note: schedule.note,
      enabled: schedule.enabled,
      lastRunAt: schedule.lastRunAt?.getTime() ?? null,
      nextRunAt: schedule.nextRunAt?.getTime() ?? null,
      lastStatus: schedule.runs[0]?.status ?? null,
      lastError: schedule.runs[0]?.error ?? null,
      owner: schedule.createdById ? (users.get(schedule.createdById) ?? null) : null,
    })),
    runs: runs.items,
    runsNext: runs.next,
  };
}

export async function saveSchedule(projectId: string, dashboardId: string, id: string | null, input: ReportScheduleInput, userId: string, now = Date.now()): Promise<void> {
  const channel = await prisma.notificationChannel.findFirst({ where: { id: input.channelId, projectId, kind: 'slack' }, select: { id: true } });
  if (!channel) throw new ReportError('dashboards.report.error.channel');
  const next = input.enabled ? nextReportRun(input, now) : null;
  const data = {
    channelId: input.channelId,
    cadence: input.cadence,
    hour: input.hour,
    minute: input.minute,
    weekday: input.weekday,
    monthday: input.monthday,
    timeZone: input.timeZone,
    range: input.range,
    formats: input.formats,
    note: input.note,
    enabled: input.enabled,
    nextRunAt: next === null ? null : new Date(next),
    createdById: userId,
  };
  if (id) {
    const updated = await prisma.reportSchedule.updateMany({ where: { id, dashboardId }, data });
    if (!updated.count) throw new ReportError('dashboards.report.error.schedule');
    return;
  }
  if ((await prisma.reportSchedule.count({ where: { dashboardId } })) >= MAX_SCHEDULES) throw new ReportError('dashboards.report.error.tooMany');
  await prisma.reportSchedule.create({ data: { ...data, dashboardId } });
}

export async function setScheduleEnabled(dashboardId: string, id: string, enabled: boolean, now = Date.now()): Promise<void> {
  const schedule = await prisma.reportSchedule.findFirst({ where: { id, dashboardId } });
  if (!schedule) throw new ReportError('dashboards.report.error.schedule');
  const next = enabled ? nextReportRun({ ...schedule, cadence: cadenceOf(schedule.cadence) }, now) : null;
  await prisma.reportSchedule.update({ where: { id }, data: { enabled, nextRunAt: next === null ? null : new Date(next) } });
}

export async function deleteSchedule(dashboardId: string, id: string): Promise<void> {
  const removed = await prisma.reportSchedule.deleteMany({ where: { id, dashboardId } });
  if (!removed.count) throw new ReportError('dashboards.report.error.schedule');
}

function attention(snapshot: ReportSnapshot): string[] {
  const lines: string[] = [];
  for (const block of snapshot.blocks) {
    if (block.error) lines.push(`${block.title}: ${block.error}`);
    else if (block.value?.tone === 'crit' || block.value?.tone === 'warn') lines.push(`${block.title}: ${block.value.text}`);
    else {
      const fact = block.facts?.find((item) => item.tone === 'crit') ?? block.facts?.find((item) => item.tone === 'warn');
      if (fact) lines.push(`${block.title}: ${fact.label} ${fact.value}`);
    }
  }
  return lines.slice(0, 10);
}

export function slackReport(snapshot: ReportSnapshot, input: { formats: ReportFormat[]; note: string; runId: string; expires: number; locale: Locale }): SlackMessageInput {
  const t = (key: string, params?: Record<string, string | number>) => translateDynamic(input.locale, key, params, key);
  const links = input.formats.flatMap((format) => {
    const url = reportLink(input.runId, format, input.expires);
    return url ? [{ format, url, label: t(`dashboards.report.slack.download.${format}`) }] : [];
  });
  const highlights = snapshot.blocks.filter((block) => block.value && !block.error).slice(0, 8);
  const sections = [];
  const issues = attention(snapshot);
  if (issues.length) sections.push({ heading: t('dashboards.report.slack.attention'), lines: issues });
  const more = links.slice(2).map((link) => `${link.label}: ${link.url}`);
  if (snapshot.link) more.push(`${t('dashboards.report.slack.open')}: ${snapshot.link}`);
  if (!links.length) more.push(t('dashboards.report.slack.noLinks'));
  if (more.length) sections.push({ heading: t('dashboards.report.slack.links'), lines: more });
  return {
    severity: 'INFO',
    emoji: ':bar_chart:',
    severityLabel: t('dashboards.report.slack.label'),
    kindLabel: snapshot.rangeLabel,
    project: snapshot.project,
    title: snapshot.title,
    body: input.note || snapshot.description || undefined,
    facts: [{ label: t('dashboards.report.text.period'), value: snapshot.periodLabel }, ...highlights.map((block) => ({ label: block.title, value: `${block.value?.text ?? ''}${block.value?.tone === 'crit' ? ' ⛔' : block.value?.tone === 'warn' ? ' ⚠️' : ''}` }))].slice(0, 10),
    sections,
    link: links[0]?.url,
    linkLabel: links[0]?.label ?? '',
    extraLink: links[1] ? { url: links[1].url, label: links[1].label } : undefined,
    footer: t('dashboards.report.slack.footer', { brand: snapshot.brand, days: REPORT_LINK_DAYS, widgets: snapshot.blocks.length }),
  };
}

export async function sendReport(request: SendRequest): Promise<{ runId: string; status: 'sent' | 'failed'; error: string | null }> {
  const now = request.now ?? Date.now();
  const [dashboard, channel] = await Promise.all([
    reportDashboard(request.projectId, request.dashboardId),
    prisma.notificationChannel.findFirst({ where: { id: request.channelId, projectId: request.projectId }, select: { id: true, kind: true, secret: true, locale: true, enabled: true } }),
  ]);
  if (!dashboard) throw new ReportError('dashboards.error.missing');
  if (!channel || channel.kind !== 'slack') throw new ReportError('dashboards.report.error.channel');
  if (request.trigger === 'manual') {
    const recent = await prisma.reportRun.findFirst({ where: { dashboardId: dashboard.id, channelId: channel.id, trigger: 'manual', createdAt: { gt: new Date(now - MANUAL_GAP_MS) } }, select: { id: true } });
    if (recent) throw new ReportError('dashboards.report.error.tooSoon');
  }
  const run = await prisma.reportRun.create({
    data: {
      dashboardId: dashboard.id,
      scheduleId: request.scheduleId ?? null,
      channelId: channel.id,
      trigger: request.trigger,
      range: request.window ? 'custom' : request.range,
      periodFrom: request.window ? new Date(request.window.from) : null,
      periodTo: request.window ? new Date(request.window.to) : null,
      formats: request.formats,
      createdById: request.userId,
      createdAt: new Date(now),
    },
  });
  const finish = async (status: 'sent' | 'failed', error: string | null) => {
    await prisma.reportRun.update({ where: { id: run.id }, data: { status, error, finishedAt: new Date() } });
    return { runId: run.id, status, error };
  };
  try {
    if (!channel.enabled) return await finish('failed', 'dashboards.report.error.channelOff');
    const config = readChannelConfig(channel.kind, decryptSecret(channel.secret));
    if (!config || config.kind !== 'slack') return await finish('failed', 'dashboards.report.error.channel');
    const locale: Locale = isLocale(channel.locale) ? channel.locale : 'en';
    const actor = request.userId ? await shareActor({ createdById: request.userId }, request.projectId) : null;
    const snapshot = await buildReport({ projectId: request.projectId, dashboard, range: request.range, window: request.window ?? null, locale, timeZone: request.timeZone, actor, link: publicUrl(`/p/${dashboard.project.slug}/dashboards/${dashboard.id}`) ?? null, now });
    await prisma.reportRun.update({ where: { id: run.id }, data: { snapshot: packSnapshot(snapshot) } });
    await deliverSlack(config, slackReport(snapshot, { formats: request.formats, note: request.note, runId: run.id, expires: now + REPORT_LINK_DAYS * DAY, locale }));
    return await finish('sent', null);
  } catch (error) {
    return finish('failed', describeError(error));
  }
}

let lastCleanup = 0;

async function cleanup(now: number): Promise<void> {
  await prisma.reportRun.updateMany({ where: { createdAt: { lt: new Date(now - REPORT_LINK_DAYS * DAY) }, snapshot: { not: null } }, data: { snapshot: null } });
  await prisma.reportRun.deleteMany({ where: { createdAt: { lt: new Date(now - REPORT_KEEP_DAYS * DAY) } } });
  await prisma.reportRun.updateMany({ where: { status: 'running', createdAt: { lt: new Date(now - 3_600_000) } }, data: { status: 'failed', error: 'dashboards.report.error.interrupted', finishedAt: new Date(now) } });
}

export async function reportTick(now = Date.now()): Promise<void> {
  const due = await prisma.reportSchedule.findMany({
    where: { enabled: true, nextRunAt: { lte: new Date(now) } },
    orderBy: { nextRunAt: 'asc' },
    take: 5,
    include: { dashboard: { select: { projectId: true } } },
  });
  for (const schedule of due) {
    const next = nextReportRun({ ...schedule, cadence: cadenceOf(schedule.cadence) }, now);
    const claimed = await prisma.reportSchedule.updateMany({ where: { id: schedule.id, enabled: true, nextRunAt: schedule.nextRunAt }, data: { nextRunAt: next === null ? null : new Date(next), lastRunAt: new Date(now) } });
    if (claimed.count !== 1) continue;
    await sendReport({
      projectId: schedule.dashboard.projectId,
      dashboardId: schedule.dashboardId,
      channelId: schedule.channelId,
      range: isDashboardRange(schedule.range) ? schedule.range : '24h',
      formats: formatsOf(schedule.formats),
      note: schedule.note,
      timeZone: schedule.timeZone,
      trigger: 'schedule',
      scheduleId: schedule.id,
      userId: schedule.createdById,
      now,
    }).catch((error) => console.error('[wizmoni] scheduled report failed', describeError(error)));
  }
  if (now - lastCleanup >= 3_600_000) {
    lastCleanup = now;
    await cleanup(now);
  }
}
