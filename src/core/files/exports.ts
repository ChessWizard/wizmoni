import type { DocumentFormat } from '../documents/model';

export const EXPORT_SOURCES = ['answer', 'chat', 'analysis', 'adviceAnswer', 'advice', 'meeting', 'transcript', 'postmortem'] as const;
export type ExportSource = (typeof EXPORT_SOURCES)[number];

export const isExportSource = (value: unknown): value is ExportSource => typeof value === 'string' && (EXPORT_SOURCES as readonly string[]).includes(value);

export function exportPath(of: ExportSource, id: string, format: DocumentFormat, timeZone?: string): string {
  return `/api/claude/export?of=${of}&id=${encodeURIComponent(id)}&as=${format}${timeZone ? `&tz=${encodeURIComponent(timeZone)}` : ''}`;
}

/** A file name from a title: no characters a file system refuses, and short enough for all of them. */
export function documentName(title: string, extension: string): string {
  const clean = [...title.normalize('NFC')]
    .map((char) => (/[\\/:*?"<>|]/.test(char) || char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const short = clean.length > 90 ? clean.slice(0, 90).replace(/\s+\S*$/, '') : clean;
  return `${short.replace(/^[.\s]+|[.\s]+$/g, '') || 'document'}.${extension}`;
}
