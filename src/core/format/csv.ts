const BOM = '\uFEFF';

const NEGATIVE = /^-\d[\d.,]*%?$/;

/** A cell a spreadsheet reads as text: anything that could start a formula gets an apostrophe, a negative number does not. */
export function csvCell(value: string): string {
  const text = /^[=+\-@\t\r]/.test(value) && !NEGATIVE.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvOf(rows: readonly (readonly string[])[]): string {
  return `${BOM}${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
