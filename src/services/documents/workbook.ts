import { zoneOffsetMs } from '@/core/reports/model';
import { zip } from '@/services/reports/zip';
import { CORE_RELATION, CORE_TYPE, RELATIONS, XML_HEAD, coreXml, relationsXml, typesXml, xml } from './ooxml';

const CELL_MAX = 32_767;
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const DAY = 86_400_000;
const EPOCH = 25_569;

/** Cell styles, in the order the style sheet of the workbook lists them. */
export const CELL_STYLE = { normal: 0, header: 1, time: 2, title: 3, muted: 4, bold: 5, date: 6, percent: 7, whole: 8, decimal: 9, dollar: 10, euro: 11, pound: 12, lira: 13, wrap: 14, minute: 15 } as const;

const FORMATS: readonly (readonly [number, string])[] = [
  [164, 'yyyy-mm-dd hh:mm:ss'],
  [165, 'yyyy-mm-dd'],
  [166, '0.0##%'],
  [167, '#,##0'],
  [168, '#,##0.00####'],
  [169, '[$$-409]#,##0.00'],
  [170, '[$€-2] #,##0.00'],
  [171, '[$£-809]#,##0.00'],
  [172, '[$₺-41F]#,##0.00'],
  [173, 'yyyy-mm-dd hh:mm'],
];

export interface Cell {
  value: string | number | null;
  style?: number;
  time?: boolean;
  formula?: string;
  shown?: number;
}

export interface Sheet {
  name: string;
  rows: Cell[][];
  headerRow: number | null;
  filter: boolean;
}

export function columnName(index: number): string {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

export function sheetTitle(title: string, taken: Set<string>): string {
  const clean = title.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '') || 'Sheet';
  let name = clean.slice(0, 31).trim();
  for (let index = 2; taken.has(name.toLowerCase()); index += 1) {
    const suffix = ` (${index})`;
    name = `${clean.slice(0, 31 - suffix.length).trim()}${suffix}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

export const dayNumber = (at: number) => at / DAY + EPOCH;

function cellXml(cell: Cell, ref: string, timeZone: string): string {
  const style = cell.style ? ` s="${cell.style}"` : '';
  if (cell.formula) {
    const { value } = cell;
    if (value === null) return `<c r="${ref}"${style}><f>${xml(cell.formula)}</f></c>`;
    return `<c r="${ref}"${style}${typeof value === 'number' ? '' : ' t="str"'}><f>${xml(cell.formula)}</f><v>${xml(String(value))}</v></c>`;
  }
  if (cell.value === null || cell.value === '') return style ? `<c r="${ref}"${style}/>` : '';
  if (typeof cell.value === 'number') {
    if (!Number.isFinite(cell.value)) return '';
    if (cell.time) return `<c r="${ref}" s="${CELL_STYLE.time}"><v>${dayNumber(cell.value + zoneOffsetMs(cell.value, timeZone))}</v></c>`;
    return `<c r="${ref}"${style}><v>${cell.value}</v></c>`;
  }
  const text = cell.value.length > CELL_MAX ? `${cell.value.slice(0, CELL_MAX - 1)}…` : cell.value;
  return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
}

function widthsOf(sheet: Sheet): number[] {
  const widths: number[] = [];
  for (const row of sheet.rows) {
    row.forEach((cell, index) => {
      if (cell.style === CELL_STYLE.title || cell.style === CELL_STYLE.muted) return;
      const length = cell.shown ?? (cell.formula ? 12 : cell.time ? 19 : typeof cell.value === 'number' ? String(cell.value).length : (cell.value ?? '').split('\n')[0].length);
      widths[index] = Math.max(widths[index] ?? 8, Math.min(60, length + 2));
    });
  }
  return widths;
}

function lastRef(sheet: Sheet): string {
  const columns = Math.max(1, ...sheet.rows.map((row) => row.length));
  return `${columnName(columns - 1)}${Math.max(1, sheet.rows.length)}`;
}

function sheetXml(sheet: Sheet, timeZone: string): string {
  const rows = sheet.rows.map((cells, index) => `<row r="${index + 1}">${cells.map((cell, column) => cellXml(cell, `${columnName(column)}${index + 1}`, timeZone)).join('')}</row>`).join('');
  const pane = sheet.headerRow ? `<pane ySplit="${sheet.headerRow}" topLeftCell="A${sheet.headerRow + 1}" activePane="bottomLeft" state="frozen"/>` : '';
  const widths = widthsOf(sheet);
  const cols = widths.length ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width ?? 8}" customWidth="1"/>`).join('')}</cols>` : '';
  const filter = sheet.filter && sheet.headerRow ? `<autoFilter ref="A${sheet.headerRow}:${lastRef(sheet)}"/>` : '';
  return `${XML_HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${filter}</worksheet>`;
}

const look = (format: number, options: { font?: number; fill?: number; border?: number; wrap?: boolean } = {}) =>
  `<xf numFmtId="${format}" fontId="${options.font ?? 0}" fillId="${options.fill ?? 0}" borderId="${options.border ?? 0}" xfId="0"${format ? ' applyNumberFormat="1"' : ''}${options.font ? ' applyFont="1"' : ''}${options.fill ? ' applyFill="1"' : ''}${options.border ? ' applyBorder="1"' : ''}${options.wrap ? ' applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : '/>'}`;

const LOOKS = [look(0), look(0, { font: 1, fill: 2, border: 1 }), look(164), look(0, { font: 2 }), look(0, { font: 3 }), look(0, { font: 1 }), look(165), look(166), look(167), look(168), look(169), look(170), look(171), look(172), look(0, { wrap: true }), look(173)];

const STYLES = `${XML_HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="${FORMATS.length}">${FORMATS.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${xml(code)}"/>`).join('')}</numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="16"/><name val="Calibri"/><family val="2"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F3F5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD2D9"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${LOOKS.length}">${LOOKS.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** An Excel workbook from rows of cells: header rows stay in view, columns are as wide as what they hold. */
export function workbookFile(book: { title: string; author: string; at: number; timeZone: string; language?: string; sheets: readonly Sheet[] }): Buffer {
  const { sheets } = book;
  const defined = sheets
    .map((sheet, index) => (sheet.filter && sheet.headerRow ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(sheet.name.replace(/'/g, "''"))}'!$A$${sheet.headerRow}:$${lastRef(sheet).replace(/(\d+)$/, '$$$1')}</definedName>` : ''))
    .join('');
  const counted = sheets.some((sheet) => sheet.rows.some((row) => row.some((cell) => cell.formula)));
  const workbook = `${XML_HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ''}${counted ? '<calcPr calcId="191029" fullCalcOnLoad="1"/>' : ''}</workbook>`;
  const main = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip(
    [
      {
        name: '[Content_Types].xml',
        data: typesXml({}, { '/xl/workbook.xml': `${main}.sheet.main+xml`, ...Object.fromEntries(sheets.map((_, index) => [`/xl/worksheets/sheet${index + 1}.xml`, `${main}.worksheet+xml`])), '/xl/styles.xml': `${main}.styles+xml`, '/docProps/core.xml': CORE_TYPE }),
      },
      { name: '_rels/.rels', data: relationsXml([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }, { id: 'rId2', type: CORE_RELATION, target: 'docProps/core.xml' }]) },
      { name: 'docProps/core.xml', data: coreXml({ title: book.title, author: book.author, at: book.at, language: book.language ?? 'en' }) },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: relationsXml([...sheets.map((_, index) => ({ id: `rId${index + 1}`, type: 'worksheet', target: `worksheets/sheet${index + 1}.xml` })), { id: `rId${sheets.length + 1}`, type: 'styles', target: 'styles.xml' }]) },
      { name: 'xl/styles.xml', data: STYLES },
      ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheetXml(sheet, book.timeZone) })),
    ],
    new Date(book.at),
  );
}
