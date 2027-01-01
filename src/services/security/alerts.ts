import type { Finding } from '@prisma/client';
import { REPORT_LINK_DAYS } from '@/core/reports/model';
import { atLeast, severityRank } from '@/core/rules/types';
import { scanNameParam } from '@/core/security/scans';
import { prisma } from '@/services/db/client';
import type { FindingRoute } from '@/services/insights/findings';
import { setFindingRoute } from '@/services/insights/findings';
import { notify } from '@/services/notifications/notify';
import type { ScanReport } from './engine';
import { onScanFinished } from './engine';
import { reportLinks } from './report-files';
import { securitySettings } from './scan';

const LISTED = 8;

async function chosenChannels(projectId: string, channelIds: readonly string[]): Promise<string[] | undefined> {
  if (!channelIds.length) return undefined;
  const live = await prisma.notificationChannel.findMany({ where: { projectId, enabled: true, id: { in: [...channelIds] } }, select: { id: true } });
  return live.length ? live.map((channel) => channel.id) : undefined;
}

export async function attackRoute(finding: Pick<Finding, 'projectId' | 'source' | 'scopeKey' | 'severity'>): Promise<FindingRoute | null> {
  if (finding.source !== 'security' || !finding.scopeKey?.startsWith('attack:')) return null;
  const { watch } = await securitySettings(finding.projectId);
  return { silent: !atLeast(finding.severity, watch.minSeverity), channelIds: await chosenChannels(finding.projectId, watch.channelIds) };
}

export function newInScan(report: Pick<ScanReport, 'opened' | 'escalated'>, minSeverity: Finding['severity']): Finding[] {
  return [...new Map([...report.opened, ...report.escalated].map((finding) => [finding.id, finding])).values()]
    .filter((finding) => atLeast(finding.severity, minSeverity))
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
}

export async function announceScan(report: ScanReport): Promise<void> {
  const { run, notify: settings } = report;
  if (!settings || settings.off) return;
  const found = newInScan(report, settings.minSeverity);
  const broken = run.status === 'FAILED';
  if (!found.length && !broken && settings.onlyNew) return;
  const [project, channelIds] = await Promise.all([prisma.project.findUnique({ where: { id: run.projectId }, select: { slug: true, name: true } }), chosenChannels(run.projectId, settings.channelIds)]);
  if (!project) return;
  const files = await reportLinks(run);
  const names = new Map((await prisma.resource.findMany({ where: { id: { in: found.flatMap((finding) => finding.resourceId ?? []) } }, select: { id: true, name: true } })).map((resource) => [resource.id, resource.name]));
  await notify({
    projectId: run.projectId,
    kind: 'security.scan',
    severity: broken ? 'WARN' : (found[0]?.severity ?? 'INFO'),
    titleKey: broken ? 'notif.security.scan.failed.title' : found.length ? 'notif.security.scan.title' : 'notif.security.scan.clean.title',
    bodyKey: broken ? 'notif.security.scan.failed.body' : found.length ? 'notif.security.scan.body' : 'notif.security.scan.clean.body',
    params: { name: scanNameParam(run.name), found: found.length, crit: run.crit, warn: run.warn, info: run.info, passed: run.passed, unread: run.errors, resolved: run.resolved, resources: run.resources },
    link: `/p/${project.slug}/security/scans/${run.id}`,
    channelIds,
    direct: channelIds !== undefined,
    found: found.slice(0, LISTED).map((finding) => ({
      ruleKey: finding.ruleKey,
      severity: finding.severity,
      params: finding.params as Record<string, string | number>,
      resource: (finding.resourceId && names.get(finding.resourceId)) || project.name,
    })),
    files: files.length ? { titleKey: 'notif.security.scan.files', params: { days: REPORT_LINK_DAYS }, links: files } : undefined,
  });
}

setFindingRoute(attackRoute);
onScanFinished(announceScan, 'alerts');
