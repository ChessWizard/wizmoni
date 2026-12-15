import { isReportFormat } from '@/core/reports/model';
import { prisma } from '@/services/db/client';
import { serverTranslator } from '@/services/panel/translator';
import { checkReportKey, downloadResponse, renderReport, unpackSnapshot } from '@/services/reports/render';

export const dynamic = 'force-dynamic';

const HEADERS = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };

export async function GET(request: Request, { params }: { params: Promise<{ runId: string; format: string }> }) {
  const { runId, format } = await params;
  const t = await serverTranslator();
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (!isReportFormat(format) || !checkReportKey(runId, format, key)) return new Response(t('dashboards.report.link.expired'), { status: 403, headers: HEADERS });
  const run = await prisma.reportRun.findUnique({ where: { id: runId }, select: { snapshot: true } });
  const snapshot = unpackSnapshot(run?.snapshot);
  if (!snapshot) return new Response(t('dashboards.report.link.gone'), { status: 410, headers: HEADERS });
  return downloadResponse(renderReport(snapshot, format));
}
