'use client';

import { DOCUMENT_FORMATS } from '@/core/documents/model';
import type { ExportSource } from '@/core/files/exports';
import { documentName, exportPath } from '@/core/files/exports';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { withBasePath } from '@/shared/lib/base-path';
import { useTimeZone } from '@/shared/lib/clock';
import { downloadMade } from '@/shared/lib/download';
import { DownloadMenu } from '@/shared/ui/download-menu';

const LABEL: Record<ExportSource, MessageKey> = {
  answer: 'documents.exportAnswer',
  adviceAnswer: 'documents.exportAnswer',
  chat: 'documents.exportChat',
  advice: 'documents.exportChat',
  analysis: 'documents.exportAnalysis',
  meeting: 'documents.exportNotes',
  transcript: 'documents.exportTranscript',
  postmortem: 'documents.exportAnalysis',
};

/** Downloads one of Claude's texts as PDF, Word, a web page or Markdown. */
export function ExportMenu({ of, id, look = 'icon' }: { of: ExportSource; id: string; look?: 'icon' | 'button' }) {
  const t = useTranslator();
  const timeZone = useTimeZone();
  const choices = DOCUMENT_FORMATS.map((format) => ({
    key: format,
    label: t(`files.format.${format}`),
    get: () => downloadMade(withBasePath(exportPath(of, id, format, timeZone)), documentName('', format)),
  }));
  return <DownloadMenu choices={choices} title={t(LABEL[of])} look={look} />;
}
