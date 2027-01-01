import type { ReportBlock, ReportSnapshot, ReportTable } from '@/core/reports/model';
import type { Cell, Sheet } from '@/services/documents/workbook';
import { CELL_STYLE as STYLE, sheetTitle, workbookFile } from '@/services/documents/workbook';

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
  const sheets: Sheet[] = [{ name: sheetTitle(labels.summary, taken), rows: summaryRows, headerRow: null, filter: false }];
  const facts = snapshot.blocks.flatMap((block) => (block.facts ?? []).map((fact) => [text(block.title), text(fact.label), text(fact.value)]));
  if (facts.length) sheets.push({ name: sheetTitle(labels.details, taken), rows: [[labels.widget, labels.field, labels.value].map((label) => text(label, STYLE.header)), ...facts], headerRow: 1, filter: true });
  snapshot.blocks.forEach((block, index) => {
    const table = block.data ?? block.table;
    if (!table || !table.columns.length) return;
    sheets.push({ name: sheetTitle(`${index + 1}. ${block.title}`, taken), rows: tableRows(table), headerRow: 1, filter: table.rows.length > 0 });
  });
  return workbookFile({ title: snapshot.title, author: snapshot.brand, at: snapshot.generatedAt, timeZone: snapshot.timeZone, sheets });
}
