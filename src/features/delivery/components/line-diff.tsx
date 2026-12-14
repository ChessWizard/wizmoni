'use client';

import { useMemo } from 'react';
import { unifiedRows } from '@/core/delivery/merge';
import { useTranslator } from '@/shared/i18n/provider';

export function LineDiff({ before, after, context = 3 }: { before: string; after: string; context?: number }) {
  const t = useTranslator();
  const rows = useMemo(() => unifiedRows(before, after, context), [before, after, context]);
  const changed = rows.some((row) => row.kind === 'insert' || row.kind === 'delete');
  if (!changed) return <p className="small muted" style={{ margin: 0 }}>{t('delivery.diff.none')}</p>;
  return (
    <div className="pull-diff-wrap" style={{ borderTop: 0 }}>
      <table className="pull-diff">
        <tbody>
          {rows.map((row, index) =>
            row.kind === 'skip' ? (
              <tr key={index} className="pull-diff-hunk">
                <td className="pull-diff-num" />
                <td className="pull-diff-num" />
                <td>{t('delivery.diff.skipped', { count: row.count })}</td>
              </tr>
            ) : (
              <tr key={index} className={row.kind === 'insert' ? 'pull-diff-add' : row.kind === 'delete' ? 'pull-diff-del' : undefined}>
                <td className="pull-diff-num">{row.oldNo ?? ''}</td>
                <td className="pull-diff-num">{row.newNo ?? ''}</td>
                <td className="pull-diff-code">
                  <span className="pull-diff-sign">{row.kind === 'insert' ? '+' : row.kind === 'delete' ? '−' : ' '}</span>
                  {row.text}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
