import { isReportFormat } from '@/core/security/report-settings';
import { apiFeature } from '@/services/auth/guard';
import { prisma } from '@/services/db/client';
import { fileResponse } from '@/services/files/respond';
import { serverTranslator } from '@/services/panel/translator';
import { reportKeyValid, storedReport } from '@/services/security/report-files';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export async function GET(request: Request, { params }: { params: Promise<{ runId: string; format: string }> }) {
  const { runId, format } = await params;
  const key = new URL(request.url).searchParams.get('key');
  const t = await serverTranslator();
  if (!isReportFormat(format) || (key !== null && !reportKeyValid(runId, format, key))) return new Response(t('security.report.link.expired'), { status: 403, headers: HEADERS });
  if (key === null) {
    const run = await prisma.securityScanRun.findUnique({ where: { id: runId }, select: { projectId: true } });
    if (!run || !(await apiFeature('security.scans', run.projectId))) return new Response('not found', { status: 404, headers: HEADERS });
  }
  const file = await storedReport(runId, format);
  if (!file) return new Response(t('security.report.link.gone'), { status: 410, headers: HEADERS });
  return fileResponse({ ...file, download: true, keep: false });
}
