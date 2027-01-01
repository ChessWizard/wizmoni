'use client';

import type { MessageKey } from '@/shared/i18n/translate';
import { useTranslator } from '@/shared/i18n/provider';
import { cn } from '@/shared/lib/cn';
import { FieldLabel } from '@/shared/ui/help-tip';
import { SelectBox } from '@/shared/ui/select-box';

interface Named {
  label: string;
  about: string;
}

function Label({ label, about, htmlFor }: Named & { htmlFor?: string }) {
  const t = useTranslator();
  return (
    <FieldLabel {...(htmlFor ? { htmlFor } : {})} help={t(`dashboards.help.${about}` as MessageKey)} helpLabel={t('dashboards.help.aria')}>
      {label}
    </FieldLabel>
  );
}

export function Choice<T extends string>({ id, label, about, value, options, onChange }: Named & { id: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className="field">
      <Label label={label} about={about} htmlFor={id} />
      <SelectBox id={id} className="select" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectBox>
    </div>
  );
}

function numberOrNull(text: string): number | null {
  if (!text.trim()) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

export function NumberField({ id, label, about, value, placeholder, onChange }: Named & { id: string; value: number | null; placeholder?: string; onChange: (value: number | null) => void }) {
  return (
    <div className="field">
      <Label label={label} about={about} htmlFor={id} />
      <input id={id} className="input" inputMode="decimal" placeholder={placeholder} defaultValue={value ?? ''} onChange={(event) => onChange(numberOrNull(event.target.value))} />
    </div>
  );
}

export function CountField({ id, label, about, value, min, max, onChange }: Named & { id: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="field">
      <Label label={label} about={about} htmlFor={id} />
      <input id={id} className="input" type="number" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
}

export function PickList({ label, about, hint, items, chosen, max, mono = false, onChange }: Named & { hint?: string; items: readonly { id: string; name: string; detail?: string }[]; chosen: readonly string[]; max?: number; mono?: boolean; onChange: (ids: string[]) => void }) {
  return (
    <div className="field">
      <Label label={label} about={about} />
      {hint ? <span className="hint">{hint}</span> : null}
      <div className="key-picker" role="group" aria-label={label}>
        {items.map((item) => {
          const on = chosen.includes(item.id);
          const blocked = max !== undefined && !on && chosen.length >= max;
          return (
            <label key={item.id} className={cn('check key-option', on && 'is-on', blocked && 'is-disabled')} title={item.name}>
              <input type="checkbox" checked={on} disabled={blocked} onChange={() => onChange(on ? chosen.filter((id) => id !== item.id) : [...chosen, item.id])} />
              <span className={cn('grow trunc', mono && 'mono')}>{item.name}</span>
              {item.detail ? <span className="xs faint">{item.detail}</span> : null}
            </label>
          );
        })}
      </div>
    </div>
  );
}

export interface Limits {
  warn: number | null;
  crit: number | null;
}

export type Direction = 'above' | 'below';

/** Where a value turns amber and red, and on which side of the thresholds it is bad. */
export function ThresholdFields({ value, onChange }: { value: Limits & { direction: Direction }; onChange: (patch: Partial<Limits> & { direction?: Direction }) => void }) {
  const t = useTranslator();
  return (
    <>
      <div className="form-grid">
        <Choice<Direction>
          id="widget-direction"
          label={t('dashboards.editor.direction')}
          about="direction"
          value={value.direction}
          options={[
            { value: 'above', label: t('dashboards.editor.direction.above') },
            { value: 'below', label: t('dashboards.editor.direction.below') },
          ]}
          onChange={(direction) => onChange({ direction })}
        />
        <NumberField id="widget-warn" label={t('dashboards.editor.warn')} about="warn" value={value.warn} onChange={(warn) => onChange({ warn })} />
        <NumberField id="widget-crit" label={t('dashboards.editor.crit')} about="crit" value={value.crit} onChange={(crit) => onChange({ crit })} />
      </div>
      <span className="hint">{t('dashboards.editor.thresholdHint')}</span>
    </>
  );
}

/** The ends of a dial; without a highest value it follows the data. */
export function ScaleFields({ min, max, onChange }: { min: number; max: number | null; onChange: (patch: { min?: number; max?: number | null }) => void }) {
  const t = useTranslator();
  return (
    <div className="form-grid">
      <NumberField id="widget-min" label={t('dashboards.editor.gaugeMin')} about="gaugeMin" value={min} placeholder="0" onChange={(value) => onChange({ min: value ?? 0 })} />
      <NumberField id="widget-max" label={t('dashboards.editor.gaugeMax')} about="gaugeMax" value={max} placeholder={t('dashboards.editor.gaugeAuto')} onChange={(value) => onChange({ max: value })} />
    </div>
  );
}
