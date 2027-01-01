'use client';

import type { Assertion, AssertOp, AssertTarget } from '@/core/checks/model';
import { ASSERT_OPS } from '@/core/checks/model';
import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { Icon } from '@/shared/ui/icons';
import { SelectBox } from '@/shared/ui/select-box';

const PATHED: AssertTarget[] = ['json', 'header'];
const NO_VALUE: AssertOp[] = ['exists', 'notExists'];

/** The conditions an answer has to meet, one per line. */
export function AssertionRows({ targets, op = 'equals', addLabel, rows, onChange }: { targets: readonly AssertTarget[]; op?: AssertOp; addLabel?: string; rows: Assertion[]; onChange: (rows: Assertion[]) => void }) {
  const t = useTranslator();
  const set = (index: number, patch: Partial<Assertion>) => onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  return (
    <div className="stack" style={{ gap: 6 }}>
      {rows.map((row, index) => (
        <div key={index} className="row wrap" style={{ gap: 6 }}>
          <SelectBox className="select" style={{ width: 130 }} value={row.target} onChange={(event) => set(index, { target: event.target.value as AssertTarget })} aria-label={t('check.assert.target')}>
            {targets.map((target) => (
              <option key={target} value={target}>
                {t(`check.target.${target}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {PATHED.includes(row.target) ? (
            <input className="input mono" style={{ width: 170 }} value={row.path} onChange={(event) => set(index, { path: event.target.value })} placeholder={row.target === 'json' ? 'data.items[0].id' : 'content-type'} aria-label={t('check.assert.path')} />
          ) : null}
          <SelectBox className="select" style={{ width: 130 }} value={row.op} onChange={(event) => set(index, { op: event.target.value as AssertOp })} aria-label={t('check.assert.op')}>
            {ASSERT_OPS.map((op) => (
              <option key={op} value={op}>
                {t(`check.op.${op}` as MessageKey)}
              </option>
            ))}
          </SelectBox>
          {!NO_VALUE.includes(row.op) ? <input className="input mono" style={{ flex: 1, minWidth: 120 }} value={row.value} onChange={(event) => set(index, { value: event.target.value })} aria-label={t('check.assert.value')} /> : null}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(rows.filter((_, at) => at !== index))} aria-label={t('common.remove')}>
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onChange([...rows, { target: targets[0], path: '', op, value: '' }])}>
        <Icon name="plus" size={13} />
        {addLabel ?? t('check.assert.add')}
      </button>
    </div>
  );
}
