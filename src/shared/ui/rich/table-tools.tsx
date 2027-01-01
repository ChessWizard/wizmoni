'use client';

import type { Inline } from '@/core/markdown/parse';
import { inlineText } from '@/core/markdown/parse';
import { useTranslator } from '@/shared/i18n/provider';
import { tableFile } from '@/shared/lib/figure-files';
import { DownloadMenu } from '../download-menu';

/** Downloads a table of an answer as a CSV file. */
export function TableTools({ head, rows }: { head: readonly Inline[][]; rows: readonly Inline[][][] }) {
  const t = useTranslator();
  const cells = (row: readonly Inline[][]) => row.map((cell) => inlineText(cell).trim());
  const all = () => [...(head.some((cell) => inlineText(cell).trim()) ? [cells(head)] : []), ...rows.map(cells)];
  return (
    <div className="md-table-tools">
      <DownloadMenu look="icon" title={t('rich.downloadTable')} choices={[tableFile(t('rich.table'), all, t)]} />
    </div>
  );
}
