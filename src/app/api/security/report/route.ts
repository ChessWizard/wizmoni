import { allows } from '@/core/auth/claims';
import type { Feature } from '@/core/auth/features';
import { isTimeZone } from '@/core/flows/cron';
import type { ReportSubject } from '@/core/security/report/model';
import { isReportSubject } from '@/core/security/report/model';
import { isReportFormat, reportFormatsFor } from '@/core/security/report-settings';
import { apiFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { documentLook } from '@/services/documents/render';
import { fileResponse } from '@/services/files/respond';
import { getLocale } from '@/services/panel/locale';
import { makeReport, reportDataFor } from '@/services/security/report-files';

export const dynamic = 'force-dynamic';

const NEEDED: Record<ReportSubject, Feature> = { scan: 'security.scans', posture: 'security.scans', resource: 'resources.security', attack: 'security.attacks' };
const missing = () => new Response('not found', { status: 404 });

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const subject = query.get('of');
  const format = query.get('as');
  const zone = query.get('tz');
  const id = query.get('id') ?? '';
  const projectId = query.get('project') ?? '';
  if (!isReportSubject(subject) || !isReportFormat(format) || !reportFormatsFor(subject).includes(format) || !projectId || id.length > 64) return missing();
  const user = await apiFeature(NEEDED[subject], projectId);
  const project = user ? await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, slug: true, name: true } }) : null;
  if (!user || !project) return missing();
  const look = await documentLook(await getLocale(), zone && isTimeZone(zone) ? zone : undefined);
  const data = await reportDataFor({ subject, id, project, withAttacks: allows(user.access, 'security.attacks') }, look);
  return data ? fileResponse({ ...makeReport(data, format, look), download: true, keep: false }) : missing();
}
