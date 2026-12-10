'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { ExplorerColumn } from '@/core/explorer/catalog';
import { rawText, rowJson } from '@/core/explorer/detail';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { CopyButton, Modal } from '@/shared/ui/interactive';

function Field({ name, shown, raw }: { name: string; shown: string; raw: string }) {
  const t = useTranslator();
  const long = raw.length > 120 || raw.includes('\n');
  const [open, setOpen] = useState(raw.length <= 2000);
  const differs = raw !== '' && shown !== raw && shown !== '—';
  return (
    <div className="row-detail-field">
      <div className="row-detail-head">
        <span className="mono xs row-detail-name">{name}</span>
        <span className="row" style={{ gap: 4 }}>
          {raw ? <span className="faint xs">{t('explorer.detail.chars', { count: raw.length })}</span> : null}
          {long && raw.length > 2000 ? (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen((value) => !value)}>
              {open ? t('explorer.detail.collapse') : t('explorer.detail.expand')}
            </button>
          ) : null}
          {raw ? <CopyButton text={raw} label="" /> : null}
        </span>
      </div>
      {differs ? <div className="xs faint">{shown}</div> : null}
      {raw === '' ? (
        <div className="faint xs">—</div>
      ) : long ? (
        <pre className={`code row-detail-pre${open ? '' : ' clipped'}`}>{raw}</pre>
      ) : (
        <div className="mono xs row-detail-value">{raw}</div>
      )}
    </div>
  );
}

export function RowDetail({
  columns,
  rows,
  index,
  onIndex,
  onClose,
  shownOf,
  actions,
}: {
  columns: ExplorerColumn[];
  rows: Record<string, unknown>[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
  shownOf: (value: unknown, column: ExplorerColumn) => string;
  actions: (row: Record<string, unknown>) => ReactNode;
}) {
  const t = useTranslator();
  const row = index === null ? null : rows[index];
  useEffect(() => {
    if (index === null) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (event.key === 'ArrowDown' || event.key === 'j') onIndex(Math.min(rows.length - 1, index + 1));
      if (event.key === 'ArrowUp' || event.key === 'k') onIndex(Math.max(0, index - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, rows.length, onIndex]);
  if (index === null || !row) return null;
  const next = actions(row);
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={t('explorer.detail.title', { index: index + 1, count: rows.length })}
      footer={
        <div className="row wrap" style={{ justifyContent: 'space-between', width: '100%' }}>
          <span className="row wrap">{next}</span>
          <span className="row">
            <button type="button" className="btn btn-sm" disabled={index === 0} onClick={() => onIndex(index - 1)} title="↑">
              <Icon name="chevron" size={12} style={{ transform: 'rotate(180deg)' }} />
              {t('explorer.detail.previous')}
            </button>
            <button type="button" className="btn btn-sm" disabled={index >= rows.length - 1} onClick={() => onIndex(index + 1)} title="↓">
              {t('explorer.detail.next')}
              <Icon name="chevron" size={12} />
            </button>
          </span>
        </div>
      }
    >
      <div className="stack">
        <div className="row wrap" style={{ justifyContent: 'flex-end' }}>
          <CopyButton text={rowJson(columns, row)} label={t('explorer.detail.copyJson')} />
          <CopyButton text={columns.map((column) => `${column.key}\t${rawText(row[column.key]).replace(/\n/g, ' ')}`).join('\n')} label={t('explorer.detail.copyText')} />
        </div>
        <div className="row-detail">
          {columns.map((column) => (
            <Field key={column.key} name={column.key} shown={shownOf(row[column.key], column)} raw={rawText(row[column.key])} />
          ))}
        </div>
      </div>
    </Modal>
  );
}
