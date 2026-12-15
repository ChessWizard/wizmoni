import type { ReportSnapshot, ReportTable } from '@/core/reports/model';
import { asciiSlug, isoWallTime } from '@/core/reports/model';
import { zip } from './zip';

const BOM = '﻿';

function quote(value: string, guard = true): string {
  const text = guard && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csv(rows: string[][]): string {
  return `${BOM}${rows.map((row) => row.join(',')).join('\r\n')}\r\n`;
}

function textRow(values: (string | null | undefined)[]): string[] {
  return values.map((value) => quote(value ?? ''));
}

function tableCsv(table: ReportTable, timeZone: string): string {
  const rows = table.rows.map((row) =>
    table.columns.map((column, index) => {
      const cell = row[index];
      if (!cell || cell.v === null) return '';
      if (column.type === 'time' && typeof cell.v === 'number') return isoWallTime(cell.v, timeZone);
      if (column.type === 'number' && typeof cell.v === 'number') return quote(String(cell.v), false);
      return quote(typeof cell.v === 'string' ? cell.v : cell.t);
    }),
  );
  return csv([textRow(table.columns.map((column) => column.label)), ...rows]);
}

export function csvReport(snapshot: ReportSnapshot): Buffer {
  const { text: labels } = snapshot;
  const meta: [string, string][] = [
    [labels.title, snapshot.title],
    [labels.description, snapshot.description],
    [labels.project, snapshot.project],
    [labels.range, snapshot.rangeLabel],
    [labels.period, snapshot.periodLabel],
    [labels.generated, snapshot.generatedLabel],
    [labels.timeZone, snapshot.timeZone],
  ];
  if (snapshot.link) meta.push([labels.link, snapshot.link]);
  const entries = [
    { name: 'report.csv', data: csv([textRow([labels.field, labels.value]), ...meta.map((pair) => textRow(pair))]) },
    {
      name: 'widgets.csv',
      data: csv([
        textRow([labels.widget, labels.kind, labels.value, labels.note]),
        ...snapshot.blocks.map((block) => textRow([block.title, block.subtitle, block.error ? '' : (block.value?.text ?? block.facts?.[0]?.value ?? ''), block.error ?? block.value?.caption ?? block.note ?? block.paragraphs?.join(' ') ?? ''])),
      ]),
    },
  ];
  const facts = snapshot.blocks.flatMap((block) => (block.facts ?? []).map((fact) => textRow([block.title, fact.label, fact.value])));
  if (facts.length) entries.push({ name: 'details.csv', data: csv([textRow([labels.widget, labels.field, labels.value]), ...facts]) });
  snapshot.blocks.forEach((block, index) => {
    const table = block.data ?? block.table;
    if (!table || !table.columns.length) return;
    entries.push({ name: `${String(index + 1).padStart(2, '0')}-${asciiSlug(block.title, 48)}.csv`, data: tableCsv(table, snapshot.timeZone) });
  });
  return zip(entries, new Date(snapshot.generatedAt));
}
