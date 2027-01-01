import { decodeText, isZip } from '@/core/files/model';
import { headingAt } from '@/core/security/imports/code';
import { ImportRefused } from '@/core/security/imports/model';
import { officeKind, workbookRows } from '@/services/files/office';

const tableText = (rows: readonly (readonly string[])[]) => rows.map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\n');

function sheetSource(data: Buffer): string {
  if (officeKind(data) !== 'xlsx') throw new ImportRefused('security.import.error.unknown');
  const sheets = workbookRows(data);
  const sheet = sheets.find((item) => headingAt(item.rows) >= 0);
  if (!sheet) throw new ImportRefused(sheets.some((item) => item.rows.length) ? 'security.import.error.columns' : 'security.import.error.empty');
  return tableText(sheet.rows.slice(headingAt(sheet.rows)));
}

/** The text of a result file in whatever encoding it was saved; a workbook gives the first sheet that lists findings. */
export function importSource(data: Buffer): string {
  let source: string | null;
  try {
    source = isZip(data) ? sheetSource(data) : decodeText(data);
  } catch (error) {
    throw error instanceof ImportRefused ? error : new ImportRefused('security.import.error.unreadable');
  }
  if (source === null) throw new ImportRefused('security.import.error.unreadable');
  return source;
}
