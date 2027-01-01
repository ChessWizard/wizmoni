import { z } from 'zod';
import type { ReportSubject } from './report/model';

export const REPORT_FORMATS = ['pdf', 'docx', 'html', 'md', 'xlsx', 'csv', 'json', 'sarif'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export const isReportFormat = (value: unknown): value is ReportFormat => (REPORT_FORMATS as readonly unknown[]).includes(value);

/** SARIF names weak places of a system, so a report about an attack has nothing to put into it. */
export const reportFormatsFor = (subject: ReportSubject): readonly ReportFormat[] => (subject === 'attack' ? REPORT_FORMATS.filter((format) => format !== 'sarif') : REPORT_FORMATS);

/** Where the panel downloads a report that is written at that moment, in the reader's language. */
export function reportHref(input: { of: ReportSubject; id: string; projectId: string; format: ReportFormat; timeZone?: string }): string {
  const query = new URLSearchParams({ of: input.of, id: input.id, project: input.projectId, as: input.format, ...(input.timeZone ? { tz: input.timeZone } : {}) });
  return `/api/security/report?${query}`;
}

export const storedReportHref = (runId: string, format: ReportFormat) => `/api/security/report/${encodeURIComponent(runId)}/${format}`;

export const REPORT_MEDIA: Record<ReportFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  html: 'text/html; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
  sarif: 'application/sarif+json; charset=utf-8',
};

export const REPORT_LANGUAGES = ['en', 'tr'] as const;
export type ReportLanguage = (typeof REPORT_LANGUAGES)[number];

export const REPORT_CONTENTS = ['problems', 'all'] as const;

export const scanReportSchema = z.object({
  formats: z.array(z.enum(REPORT_FORMATS)).max(REPORT_FORMATS.length).default([]),
  language: z.enum(REPORT_LANGUAGES).default('en'),
  contents: z.enum(REPORT_CONTENTS).default('all'),
  attacks: z.boolean().default(true),
  links: z.boolean().default(false),
});
export type ScanReportSettings = z.output<typeof scanReportSchema>;
