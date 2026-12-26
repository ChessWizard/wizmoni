'use client';

import { useMemo } from 'react';
import { parseTable, tableSeparator } from '@/core/files/model';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { useFormat } from '@/shared/lib/format';

const ROWS_SHOWN = 300;
const COLUMNS_SHOWN = 60;
const numeric = (cell: string) => /^\s*[-+]?[\d.,\s]*\d\s*%?\s*$/.test(cell);

export function DataTable({ rows, tall = false }: { rows: string[][]; tall?: boolean }) {
  const t = useTranslator();
  const format = useFormat();
  const [head = [], ...body] = rows;
  const columns = Math.min(COLUMNS_SHOWN, Math.max(head.length, ...body.slice(0, ROWS_SHOWN).map((row) => row.length)));
  const shown = body.slice(0, ROWS_SHOWN);
  const right = Array.from({ length: columns }, (_, column) => shown.length > 0 && shown.every((row) => !row[column] || numeric(row[column])) && shown.some((row) => row[column]));
  return (
    <div className="stack-xs">
      <div className={cn('rich-table', tall && 'is-tall')} tabIndex={0}>
        <table>
          <thead>
            <tr>
              {right.map((end, column) => (
                <th key={column} style={end ? { textAlign: 'right' } : undefined}>
                  {head[column] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index}>
                {right.map((end, column) => (
                  <td key={column} className={end ? 'num' : undefined} style={end ? { textAlign: 'right' } : undefined}>
                    {row[column] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {body.length > shown.length ? <span className="xs muted">{t('rich.rows', { shown: format.number(shown.length), total: format.number(body.length) })}</span> : null}
    </div>
  );
}

export function CsvTable({ text, name = '', tall }: { text: string; name?: string; tall?: boolean }) {
  const rows = useMemo(() => parseTable(text, tableSeparator(text, name)), [text, name]);
  return <DataTable rows={rows} tall={tall} />;
}
