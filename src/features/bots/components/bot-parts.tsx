'use client';

import type { BotPart } from '@/core/bots/transfer';
import { useTranslator } from '@/shared/i18n/provider';
import type { IconName } from '@/shared/ui/icons';
import { Icon } from '@/shared/ui/icons';

export const PART_ICON: Record<BotPart, IconName> = { knowledge: 'book', sources: 'globe', flows: 'flows', channels: 'link', access: 'shield', people: 'users' };

export interface PartRow {
  part: BotPart;
  hint: string;
  count: number | null;
  blocked: string | null;
}

export function BotParts({ label, rows, chosen, disabled, onChange }: { label: string; rows: readonly PartRow[]; chosen: readonly BotPart[]; disabled: boolean; onChange: (parts: BotPart[]) => void }) {
  const t = useTranslator();
  return (
    <fieldset className="bot-parts">
      <legend>{label}</legend>
      <div className="bot-part is-fixed">
        <Icon name="check" size={16} />
        <span>
          <strong>{t('bots.transfer.always')}</strong>
          <small>{t('bots.transfer.alwaysHint')}</small>
        </span>
      </div>
      {rows.map((row) => (
        <label key={row.part} className={row.blocked ? 'bot-part is-blocked' : 'bot-part'}>
          <input
            type="checkbox"
            checked={!row.blocked && chosen.includes(row.part)}
            disabled={disabled || Boolean(row.blocked)}
            onChange={(event) => onChange(event.target.checked ? [...chosen, row.part] : chosen.filter((part) => part !== row.part))}
          />
          <span>
            <strong>
              <Icon name={PART_ICON[row.part]} size={14} />
              {t(`bots.transfer.part.${row.part}`)}
              {row.count === null ? null : <span className="bot-part-count">{row.count}</span>}
            </strong>
            <small>{row.blocked ?? row.hint}</small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
