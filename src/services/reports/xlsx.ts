import type { ReportBlock, ReportSnapshot, ReportTable } from '@/core/reports/model';
import { zoneOffsetMs } from '@/core/reports/model';
import { zip } from './zip';

const STYLE = { normal: 0, header: 1, time: 2, title: 3, muted: 4, bold: 5 } as const;
const CELL_MAX = 32_767;
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

interface Cell {
  value: string | number | null;
  style?: number;
  time?: boolean;
}

interface Sheet {
  name: string;
  rows: Cell[][];
  headerRow: number | null;
  filter: boolean;
}

function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function columnName(index: number): string {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  return name;
}

function sheetName(title: string, taken: Set<string>): string {
  const clean = title.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '') || 'Sheet';
  let name = clean.slice(0, 31).trim();
  for (let index = 2; taken.has(name.toLowerCase()); index += 1) {
    const suffix = ` (${index})`;
    name = `${clean.slice(0, 31 - suffix.length).trim()}${suffix}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

function cellXml(cell: Cell, ref: string, timeZone: string): string {
  const style = cell.style ? ` s="${cell.style}"` : '';
  if (cell.value === null || cell.value === '') return style ? `<c r="${ref}"${style}/>` : '';
  if (typeof cell.value === 'number') {
    if (!Number.isFinite(cell.value)) return '';
    if (cell.time) return `<c r="${ref}" s="${STYLE.time}"><v>${(cell.value + zoneOffsetMs(cell.value, timeZone)) / 86_400_000 + 25_569}</v></c>`;
    return `<c r="${ref}"${style}><v>${cell.value}</v></c>`;
  }
  const text = cell.value.length > CELL_MAX ? `${cell.value.slice(0, CELL_MAX - 1)}…` : cell.value;
  return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
}

function widthsOf(sheet: Sheet): number[] {
  const widths: number[] = [];
  for (const row of sheet.rows) {
    row.forEach((cell, index) => {
      if (cell.style === STYLE.title || cell.style === STYLE.muted) return;
      const length = cell.time ? 19 : typeof cell.value === 'number' ? String(cell.value).length : (cell.value ?? '').split('\n')[0].length;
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
  const cols = widths.length ? `<cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('')}</cols>` : '';
  const filter = sheet.filter && sheet.headerRow ? `<autoFilter ref="A${sheet.headerRow}:${lastRef(sheet)}"/>` : '';
  return `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows}</sheetData>${filter}</worksheet>`;
}

const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="16"/><name val="Calibri"/><family val="2"/></font><font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F3F5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD2D9"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

function text(value: string | null | undefined, style?: number): Cell {
  return { value: value ?? null, style };
}

function tableRows(table: ReportTable): Cell[][] {
  const header = table.columns.map((column) => text(column.label, STYLE.header));
  const rows = table.rows.map((row) =>
    table.columns.map((column, index) => {
      const cell = row[index];
      if (!cell || cell.v === null) return text(null);
      if (column.type === 'time' && typeof cell.v === 'number') return { value: cell.v, time: true };
      if (column.type === 'number' && typeof cell.v === 'number') return { value: cell.v };
      return text(typeof cell.v === 'string' ? cell.v : cell.t);
    }),
  );
  return [header, ...rows];
}

function headline(block: ReportBlock): string {
  if (block.error) return '';
  if (block.value) return block.value.text;
  if (block.facts?.length) return block.facts[0].value;
  return '';
}

function detail(block: ReportBlock): string {
  return block.error ?? block.value?.caption ?? block.note ?? block.paragraphs?.join('\n') ?? '';
}

export function xlsxReport(snapshot: ReportSnapshot): Buffer {
  const { text: labels } = snapshot;
  const taken = new Set<string>();
  const summaryRows: Cell[][] = [[text(snapshot.title, STYLE.title)]];
  if (snapshot.description) summaryRows.push([text(snapshot.description, STYLE.muted)]);
  summaryRows.push([]);
  const meta: [string, string][] = [
    [labels.project, snapshot.project],
    [labels.range, snapshot.rangeLabel],
    [labels.period, snapshot.periodLabel],
    [labels.generated, snapshot.generatedLabel],
    [labels.timeZone, snapshot.timeZone],
  ];
  if (snapshot.link) meta.push([labels.link, snapshot.link]);
  for (const [label, value] of meta) summaryRows.push([text(label, STYLE.bold), text(value)]);
  summaryRows.push([]);
  summaryRows.push([labels.widget, labels.kind, labels.value, labels.note].map((label) => text(label, STYLE.header)));
  for (const block of snapshot.blocks) summaryRows.push([text(block.title), text(block.subtitle), text(headline(block)), text(detail(block))]);
  if (!snapshot.blocks.length) summaryRows.push([text(labels.empty, STYLE.muted)]);
  const sheets: Sheet[] = [{ name: sheetName(labels.summary, taken), rows: summaryRows, headerRow: null, filter: false }];
  const facts = snapshot.blocks.flatMap((block) => (block.facts ?? []).map((fact) => [text(block.title), text(fact.label), text(fact.value)]));
  if (facts.length) sheets.push({ name: sheetName(labels.details, taken), rows: [[labels.widget, labels.field, labels.value].map((label) => text(label, STYLE.header)), ...facts], headerRow: 1, filter: true });
  snapshot.blocks.forEach((block, index) => {
    const table = block.data ?? block.table;
    if (!table || !table.columns.length) return;
    sheets.push({ name: sheetName(`${index + 1}. ${block.title}`, taken), rows: tableRows(table), headerRow: 1, filter: table.rows.length > 0 });
  });
  const defined = sheets
    .map((sheet, index) => (sheet.filter && sheet.headerRow ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${index}" hidden="1">'${xml(sheet.name.replace(/'/g, "''"))}'!$A$${sheet.headerRow}:$${lastRef(sheet).replace(/(\d+)$/, '$$$1')}</definedName>` : ''))
    .join('');
  const workbook = `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map((sheet, index) => `<sheet name="${xml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ''}</workbook>`;
  const workbookRels = `${HEAD}<Relationships xmlns="${PACKAGE_REL}">${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rootRels = `${HEAD}<Relationships xmlns="${PACKAGE_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const created = new Date(snapshot.generatedAt).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const core = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(snapshot.title)}</dc:title><dc:creator>${xml(snapshot.brand)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${created}</dcterms:modified></cp:coreProperties>`;
  return zip(
    [
      { name: '[Content_Types].xml', data: types },
      { name: '_rels/.rels', data: rootRels },
      { name: 'docProps/core.xml', data: core },
      { name: 'xl/workbook.xml', data: workbook },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
      { name: 'xl/styles.xml', data: STYLES },
      ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheetXml(sheet, snapshot.timeZone) })),
    ],
    new Date(snapshot.generatedAt),
  );
}
