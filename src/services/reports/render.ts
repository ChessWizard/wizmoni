import { createHmac, timingSafeEqual } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { ReportFormat, ReportSnapshot } from '@/core/reports/model';
import { reportFileName } from '@/core/reports/model';
import { serverSecret } from '@/services/auth/secret';
import { publicUrl } from '@/services/paths';
import { csvReport } from './csv';
import { pdfReport } from './pdf';
import { xlsxReport } from './xlsx';

export interface ReportFile {
  body: Buffer;
  type: string;
  filename: string;
}

const TYPES: Record<ReportFormat, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'application/zip',
};
const EXTENSIONS: Record<ReportFormat, string> = { pdf: 'pdf', xlsx: 'xlsx', csv: 'zip' };

export function renderReport(snapshot: ReportSnapshot, format: ReportFormat): ReportFile {
  const body = format === 'pdf' ? pdfReport(snapshot) : format === 'xlsx' ? xlsxReport(snapshot) : csvReport(snapshot);
  return { body, type: TYPES[format], filename: reportFileName(snapshot, EXTENSIONS[format]) };
}

export function downloadResponse(file: ReportFile): Response {
  const ascii = file.filename.replace(/[^\x20-\x7e]|"/g, '_');
  return new Response(new Uint8Array(file.body), {
    headers: {
      'Content-Type': file.type,
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'Content-Length': String(file.body.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });
}

export function packSnapshot(snapshot: ReportSnapshot): Uint8Array<ArrayBuffer> {
  return new Uint8Array(gzipSync(Buffer.from(JSON.stringify(snapshot), 'utf8')));
}

export function unpackSnapshot(data: Uint8Array | null | undefined): ReportSnapshot | null {
  if (!data) return null;
  try {
    const parsed = JSON.parse(gunzipSync(data).toString('utf8')) as ReportSnapshot;
    return parsed?.version === 1 && Array.isArray(parsed.blocks) ? parsed : null;
  } catch {
    return null;
  }
}

function signature(runId: string, format: ReportFormat, expires: number): string {
  return createHmac('sha256', serverSecret()).update(`report:${runId}:${format}:${expires}`).digest('base64url');
}

export function reportKey(runId: string, format: ReportFormat, expires: number): string {
  return `${expires}.${signature(runId, format, expires)}`;
}

export function reportPath(runId: string, format: ReportFormat, expires: number): string {
  return `/api/reports/${encodeURIComponent(runId)}/${format}?key=${reportKey(runId, format, expires)}`;
}

export function reportLink(runId: string, format: ReportFormat, expires: number): string | undefined {
  const base = publicUrl();
  return base ? `${base}${reportPath(runId, format, expires)}` : undefined;
}

export function checkReportKey(runId: string, format: ReportFormat, key: string, now = Date.now()): boolean {
  const [expiresText, given] = key.split('.');
  const expires = Number(expiresText);
  if (!given || !Number.isSafeInteger(expires) || expires < now) return false;
  const expected = Buffer.from(signature(runId, format, expires));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
