import type { FormulaValue } from '@/core/documents/formula';
import { solved } from '@/core/documents/formula';
import type { BookText, CellValue } from '@/core/documents/sheets';
import { cellValue, decimalMark } from '@/core/documents/sheets';
import type { Cell, Sheet } from './workbook';
import { CELL_STYLE, dayNumber, sheetTitle, workbookFile } from './workbook';

const LOOKS = { plain: CELL_STYLE.normal, whole: CELL_STYLE.whole, decimal: CELL_STYLE.decimal, percent: CELL_STYLE.percent, dollar: CELL_STYLE.dollar, euro: CELL_STYLE.euro, pound: CELL_STYLE.pound, lira: CELL_STYLE.lira } as const;
const DAYS = { date: CELL_STYLE.date, minute: CELL_STYLE.minute, time: CELL_STYLE.time } as const;

function cellOf(value: CellValue, text: string): Cell {
  switch (value.kind) {
    case 'empty':
      return { value: null };
    case 'text':
      return { value: value.text, ...(value.text.includes('\n') || value.text.length > 70 ? { style: CELL_STYLE.wrap } : {}) };
    case 'number':
      return { value: value.value, style: LOOKS[value.look], shown: text.length };
    case 'date':
      return { value: dayNumber(value.at), style: DAYS[value.look], shown: text.length };
    case 'formula':
      return { value: null, formula: value.formula };
  }
}

const READS_MAX = 2_000_000;

/** Counts the formulas once, so that a viewer that does not count by itself still shows their values. */
function counted(sheets: readonly Sheet[]): void {
  const named = new Map(sheets.map((sheet) => [sheet.name.toLowerCase(), sheet]));
  const known = new Map<Cell, FormulaValue | null>();
  const open = new Set<Cell>();
  let reads = 0;
  const valueOf = (sheet: Sheet | undefined, row: number, column: number): FormulaValue | null | undefined => {
    reads += 1;
    if (!sheet || reads > READS_MAX) return undefined;
    const cell = sheet.rows[row]?.[column];
    if (!cell) return null;
    if (!cell.formula) return cell.value === '' ? null : cell.value;
    if (!known.has(cell)) {
      if (open.has(cell)) return undefined;
      open.add(cell);
      known.set(cell, solved(cell.formula, (name, at, index) => valueOf(name === null ? sheet : named.get(name.toLowerCase()), at, index)));
      open.delete(cell);
    }
    return known.get(cell) ?? undefined;
  };
  for (const sheet of sheets) {
    const looks: number[] = [];
    sheet.rows.forEach((row, at) =>
      row.forEach((cell, column) => {
        if (cell.formula) {
          const value = valueOf(sheet, at, column);
          cell.value = value === undefined ? null : typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value;
          if (typeof value === 'number' && looks[column]) cell.style = looks[column];
        } else if (typeof cell.value === 'number') looks[column] = cell.style ?? CELL_STYLE.normal;
      }),
    );
  }
}

export interface BookLook {
  author: string;
  at: number;
  locale: string;
  numbers: 'dot' | 'comma';
  notes: string;
  sheet: string;
}

/** An Excel file from tables written as text; numbers, amounts, dates and simple formulas become real cells. */
export function bookFile(book: BookText, look: BookLook): Buffer {
  const taken = new Set<string>();
  const sheets = book.sheets.map((sheet, index): Sheet => {
    const [head = [], ...rows] = sheet.rows;
    const columns = Math.max(head.length, ...rows.map((row) => row.length));
    const marks = Array.from({ length: columns }, (_, column) => decimalMark(rows.map((row) => row[column] ?? ''), look.numbers));
    return {
      name: sheetTitle(sheet.title || (book.sheets.length === 1 ? book.title : `${look.sheet} ${index + 1}`), taken),
      rows: [head.map((text) => ({ value: text, style: CELL_STYLE.header })), ...rows.map((row) => row.map((text, column) => cellOf(cellValue(text, marks[column]), text)))],
      headerRow: 1,
      filter: rows.length > 1,
    };
  });
  counted(sheets);
  if (book.notes.length) sheets.push({ name: sheetTitle(look.notes, taken), rows: book.notes.map((text) => [{ value: text, style: CELL_STYLE.wrap, shown: 90 }]), headerRow: null, filter: false });
  if (!sheets.length) sheets.push({ name: sheetTitle(book.title, taken), rows: [], headerRow: null, filter: false });
  return workbookFile({ title: book.title, author: look.author, at: look.at, timeZone: 'UTC', language: look.locale, sheets });
}
