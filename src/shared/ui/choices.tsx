import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import type { IconName } from './icons';
import { Icon } from './icons';

export interface Choice<T extends string> {
  value: T;
  title: ReactNode;
  about?: ReactNode;
  icon?: IconName;
  mark?: ReactNode;
  disabled?: boolean;
}

export function Choices<T extends string>({ name, label, value, options, onChange }: { name: string; label: ReactNode; value: T; options: readonly Choice<T>[]; onChange: (value: T) => void }) {
  return (
    <fieldset className="field full op-choices">
      <legend className="label">{label}</legend>
      <div className="env-options">
        {options.map((option) => (
          <label key={option.value} className={cn('env-option', value === option.value && 'is-on', option.disabled && 'is-disabled')}>
            <input type="radio" className="sr-only" name={name} checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
            <span className="row">
              {option.mark ?? (option.icon ? <Icon name={option.icon} size={15} /> : null)}
              <strong>{option.title}</strong>
            </span>
            {option.about ? <span className="xs muted">{option.about}</span> : null}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
