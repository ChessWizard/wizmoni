'use client';

import { useState } from 'react';
import type { ColumnSetting, QueryTable } from '@/core/dashboards/query';
import { columnSettingsFor, moveColumn } from '@/core/dashboards/query';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import { Icon } from '@/shared/ui/icons';

export function ColumnSettings({
  table,
  settings,
  legacy,
  visibility,
  help,
  helpLabel,
  onChange,
}: {
  table: QueryTable;
  settings: ColumnSetting[];
  legacy: string[];
  visibility: boolean;
  help: string;
  helpLabel: string;
  onChange: (next: ColumnSetting[]) => void;
}) {
  const t = useTranslator();
  const [drag, setDrag] = useState<{ key: string; over: number } | null>(null);
  const list = columnSettingsFor(table, settings, legacy);
  const visible = list.filter((item) => !item.hidden).length;
  const set = (key: string, patch: Partial<ColumnSetting>) => onChange(list.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  const drop = (index: number) => {
    if (drag && drag.key) onChange(moveColumn(list, drag.key, index));
    setDrag(null);
  };
  return (
    <div className="field">
      <FieldLabel help={help} helpLabel={helpLabel}>
        {visibility ? t('dashboards.query.columns') : t('dashboards.query.columnNames')}
      </FieldLabel>
      <span className="hint">{visibility ? t('dashboards.query.columnsHint') : t('dashboards.query.columnNamesHint')}</span>
      <ol className="column-settings">
        {list.map((item, index) => (
          <li
            key={item.key}
            className={cn('column-setting', visibility && item.hidden && 'is-hidden', drag?.key === item.key && 'is-dragging', drag && drag.key !== item.key && drag.over === index && 'is-over')}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', item.key);
              setDrag({ key: item.key, over: index });
            }}
            onDragOver={(event) => {
              if (!drag) return;
              event.preventDefault();
              if (drag.over !== index) setDrag({ ...drag, over: index });
            }}
            onDrop={(event) => {
              event.preventDefault();
              drop(index);
            }}
            onDragEnd={() => setDrag(null)}
          >
            <span className="column-grip" aria-hidden="true">
              <Icon name="grip" size={14} />
            </span>
            {visibility ? (
              <input
                type="checkbox"
                className="column-check"
                checked={!item.hidden}
                disabled={!item.hidden && visible <= 1}
                onChange={() => set(item.key, { hidden: !item.hidden })}
                aria-label={t('dashboards.query.showColumn', { column: item.key })}
              />
            ) : null}
            <code className="column-key" title={item.key}>
              {item.key}
            </code>
            <input
              className="input column-alias"
              value={item.label}
              maxLength={80}
              placeholder={t('dashboards.query.aliasPlaceholder')}
              onChange={(event) => set(item.key, { label: event.target.value })}
              aria-label={t('dashboards.query.alias', { column: item.key })}
            />
            <span className="column-move">
              <button type="button" className="icon-btn" disabled={index === 0} onClick={() => onChange(moveColumn(list, item.key, index - 1))} aria-label={t('dashboards.query.moveUp', { column: item.key })} title={t('dashboards.query.moveUp', { column: item.key })}>
                <Icon name="chevron" size={13} style={{ transform: 'rotate(180deg)' }} />
              </button>
              <button type="button" className="icon-btn" disabled={index === list.length - 1} onClick={() => onChange(moveColumn(list, item.key, index + 1))} aria-label={t('dashboards.query.moveDown', { column: item.key })} title={t('dashboards.query.moveDown', { column: item.key })}>
                <Icon name="chevron" size={13} />
              </button>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
